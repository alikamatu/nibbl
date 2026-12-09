package service

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/media"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pdf"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type MenuPayload struct {
	Restaurant model.Restaurant `json:"restaurant"`
	Branch     model.Branch     `json:"branch"`
	Table      model.Table      `json:"table"`
	Categories []model.Category `json:"categories"`
	Items      []model.Item     `json:"items"`
	Cart       model.Cart       `json:"cart"`
	Guest      *GuestView       `json:"guest,omitempty"`
}

func publicRestaurant(r model.Restaurant) model.Restaurant {
	r.MessageCredits = 0
	r.Onboarding = model.Onboarding{}
	r.Normalize()
	return r
}

func (s *Service) Menu(ctx context.Context, token string, guest *model.GuestProfile) (MenuPayload, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return MenuPayload{}, err
	}
	cats, err := listAll[model.Category](ctx, s.c("categories"), bson.M{"restaurantId": tc.Restaurant.ID, "active": true})
	if err != nil {
		return MenuPayload{}, err
	}
	// categories are sorted by createdAt in listAll; re-sort by Sort below
	for i := 1; i < len(cats); i++ {
		j := i
		for j > 0 && cats[j].Sort < cats[j-1].Sort {
			cats[j], cats[j-1] = cats[j-1], cats[j]
			j--
		}
	}
	items, err := listAll[model.Item](ctx, s.c("items"), bson.M{"restaurantId": tc.Restaurant.ID, "active": true})
	if err != nil {
		return MenuPayload{}, err
	}
	for i := range items {
		items[i].Normalize()
	}
	cart, err := s.cartFor(ctx, tc)
	if err != nil {
		return MenuPayload{}, err
	}
	payload := MenuPayload{
		Restaurant: publicRestaurant(tc.Restaurant),
		Branch:     tc.Branch,
		Table:      tc.Table,
		Categories: cats,
		Items:      items,
		Cart:       cart,
	}
	if guest != nil {
		view, err := s.guestView(ctx, tc.Restaurant, *guest, "")
		if err == nil {
			payload.Guest = view
		}
	}
	return payload, nil
}

type ItemInput struct {
	CategoryID  string           `json:"categoryId"`
	Name        string           `json:"name"`
	Description string           `json:"description"`
	Price       int64            `json:"price"`
	SoldOut     bool             `json:"soldOut"`
	Modifiers   []model.ModGroup `json:"modifiers"`
	Sort        int              `json:"sort"`
	Active      bool             `json:"active"`
	PhotoURL    string           `json:"photoUrl"`
}

func (s *Service) SaveItem(ctx context.Context, actor Actor, id primitive.ObjectID, in ItemInput) (model.Item, error) {
	if err := actor.Manage(); err != nil {
		return model.Item{}, err
	}
	if strings.TrimSpace(in.Name) == "" {
		return model.Item{}, E(400, "Give the item a name.")
	}
	if in.Price < 0 {
		return model.Item{}, E(400, "Price can't be negative.")
	}
	catID, err := primitive.ObjectIDFromHex(in.CategoryID)
	if err != nil {
		return model.Item{}, E(400, "Choose a category.")
	}
	var cat model.Category
	err = s.c("categories").FindOne(ctx, bson.M{"_id": catID, "restaurantId": actor.RestaurantID}).Decode(&cat)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return model.Item{}, E(404, "We couldn't find that category.")
	}
	if err != nil {
		return model.Item{}, err
	}
	mods := in.Modifiers
	if mods == nil {
		mods = []model.ModGroup{}
	}
	for i := range mods {
		if mods[i].ID == "" {
			mods[i].ID = primitive.NewObjectID().Hex()
		}
		if mods[i].Options == nil {
			mods[i].Options = []model.ModOption{}
		}
		for j := range mods[i].Options {
			if mods[i].Options[j].ID == "" {
				mods[i].Options[j].ID = primitive.NewObjectID().Hex()
			}
		}
	}
	if id.IsZero() {
		item := model.Item{
			ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, CategoryID: catID,
			Name: strings.TrimSpace(in.Name), Description: in.Description, Price: in.Price,
			PhotoURL: in.PhotoURL, Photos: []model.ItemPhoto{}, SoldOut: in.SoldOut, Modifiers: mods, Sort: in.Sort, Active: true,
		}
		if !in.Active && in.Name != "" {
			item.Active = in.Active
		}
		item.Normalize()
		_, err = s.c("items").InsertOne(ctx, item)
		return item, err
	}
	var item model.Item
	err = s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "We couldn't find that item.")
	}
	if err != nil {
		return item, err
	}
	item.Normalize()
	// Preserve existing option photos by option ID so editing labels, prices, or
	// sold-out toggles never wipes uploaded flavor photos.
	oldOptPhotos := map[string]struct{ url, key string }{}
	for _, g := range item.Modifiers {
		for _, o := range g.Options {
			if o.PhotoURL != "" || o.PhotoKey != "" {
				oldOptPhotos[o.ID] = struct{ url, key string }{url: o.PhotoURL, key: o.PhotoKey}
			}
		}
	}
	keptOptIDs := map[string]bool{}
	for gi := range mods {
		for oi := range mods[gi].Options {
			o := &mods[gi].Options[oi]
			keptOptIDs[o.ID] = true
			if prev, ok := oldOptPhotos[o.ID]; ok {
				if o.PhotoURL == "" {
					o.PhotoURL = prev.url
				}
				o.PhotoKey = prev.key
			}
		}
	}
	if in.PhotoURL != "" && len(item.Photos) == 0 {
		item.Photos = []model.ItemPhoto{{ID: "primary", URL: in.PhotoURL}}
	}
	item.CategoryID = catID
	item.Name = strings.TrimSpace(in.Name)
	item.Description = in.Description
	item.Price = in.Price
	item.SoldOut = in.SoldOut
	item.Modifiers = mods
	item.Sort = in.Sort
	item.Active = in.Active
	item.Normalize()
	_, err = s.c("items").ReplaceOne(ctx, bson.M{"_id": id}, item)
	if err == nil && s.Store != nil {
		for optID, prev := range oldOptPhotos {
			if !keptOptIDs[optID] && prev.key != "" {
				_ = s.Store.Delete(ctx, prev.key)
			}
		}
	}
	return item, err
}

// MaxItemPhotos is the maximum number of gallery photos per menu item.
const MaxItemPhotos = 6

func (s *Service) SetItemPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, r io.Reader, _ string) (model.Item, error) {
	if err := actor.Manage(); err != nil {
		return model.Item{}, err
	}
	var item model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "We couldn't find that item.")
	}
	if err != nil {
		return item, err
	}
	item.Normalize()
	raw, err := io.ReadAll(io.LimitReader(r, int64(media.Item.MaxBytes)+1))
	if err != nil {
		return item, E(400, "That photo didn't come through. Try again.")
	}
	opt, err := media.Optimize(raw, media.Item)
	if err != nil {
		return item, E(400, err.Error())
	}
	key := "items/" + item.RestaurantID.Hex() + "/" + id.Hex() + "-" + auth.RandomHex(6) + opt.Ext
	url, err := s.Store.Put(ctx, key, bytes.NewReader(opt.Data), opt.ContentType)
	if err != nil {
		return item, err
	}
	photo := model.ItemPhoto{ID: auth.RandomHex(6), URL: url, Key: key}
	oldKey := ""
	if len(item.Photos) == 0 {
		item.Photos = []model.ItemPhoto{photo}
	} else {
		oldKey = item.Photos[0].Key
		item.Photos[0] = photo
	}
	item.Normalize()
	_, err = s.c("items").UpdateByID(ctx, id, bson.M{"$set": bson.M{
		"photoUrl": item.PhotoURL,
		"photoKey": item.PhotoKey,
		"photos":   item.Photos,
	}})
	if err == nil && oldKey != "" && oldKey != key {
		_ = s.Store.Delete(ctx, oldKey)
	}
	return item, err
}

// AddItemPhoto appends an optimized image to a menu item's gallery (up to MaxItemPhotos).
func (s *Service) AddItemPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, r io.Reader) (model.Item, error) {
	if err := actor.Manage(); err != nil {
		return model.Item{}, err
	}
	var item model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "We couldn't find that item.")
	}
	if err != nil {
		return item, err
	}
	item.Normalize()
	if len(item.Photos) >= MaxItemPhotos {
		return item, E(400, "You can add up to 6 photos per dish.")
	}
	raw, err := io.ReadAll(io.LimitReader(r, int64(media.Item.MaxBytes)+1))
	if err != nil {
		return item, E(400, "That photo didn't come through. Try again.")
	}
	opt, err := media.Optimize(raw, media.Item)
	if err != nil {
		return item, E(400, err.Error())
	}
	key := "items/" + item.RestaurantID.Hex() + "/" + id.Hex() + "-" + auth.RandomHex(6) + opt.Ext
	url, err := s.Store.Put(ctx, key, bytes.NewReader(opt.Data), opt.ContentType)
	if err != nil {
		return item, err
	}
	item.Photos = append(item.Photos, model.ItemPhoto{ID: auth.RandomHex(6), URL: url, Key: key})
	item.Normalize()
	_, err = s.c("items").UpdateByID(ctx, id, bson.M{"$set": bson.M{
		"photoUrl": item.PhotoURL,
		"photoKey": item.PhotoKey,
		"photos":   item.Photos,
	}})
	return item, err
}

// DeleteItemPhoto removes one photo from an item's gallery and deletes its stored object.
func (s *Service) DeleteItemPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, photoID string) (model.Item, error) {
	if err := actor.Manage(); err != nil {
		return model.Item{}, err
	}
	var item model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "We couldn't find that item.")
	}
	if err != nil {
		return item, err
	}
	item.Normalize()
	next := make([]model.ItemPhoto, 0, len(item.Photos))
	removedKey := ""
	found := false
	for _, p := range item.Photos {
		if p.ID == photoID {
			found = true
			removedKey = p.Key
			continue
		}
		next = append(next, p)
	}
	if !found {
		return item, E(404, "We couldn't find that photo.")
	}
	item.Photos = next
	item.Normalize()
	_, err = s.c("items").UpdateByID(ctx, id, bson.M{"$set": bson.M{
		"photoUrl": item.PhotoURL,
		"photoKey": item.PhotoKey,
		"photos":   item.Photos,
	}})
	if err == nil && removedKey != "" {
		_ = s.Store.Delete(ctx, removedKey)
	}
	return item, err
}

// SetPrimaryItemPhoto moves a gallery photo to index 0 so it becomes the dish cover thumbnail.
func (s *Service) SetPrimaryItemPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, photoID string) (model.Item, error) {
	if err := actor.Manage(); err != nil {
		return model.Item{}, err
	}
	var item model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "We couldn't find that item.")
	}
	if err != nil {
		return item, err
	}
	item.Normalize()
	idx := -1
	for i, p := range item.Photos {
		if p.ID == photoID {
			idx = i
			break
		}
	}
	if idx < 0 {
		return item, E(404, "We couldn't find that photo.")
	}
	if idx > 0 {
		picked := item.Photos[idx]
		reordered := make([]model.ItemPhoto, 0, len(item.Photos))
		reordered = append(reordered, picked)
		reordered = append(reordered, item.Photos[:idx]...)
		reordered = append(reordered, item.Photos[idx+1:]...)
		item.Photos = reordered
		item.Normalize()
		_, err = s.c("items").UpdateByID(ctx, id, bson.M{"$set": bson.M{
			"photoUrl": item.PhotoURL,
			"photoKey": item.PhotoKey,
			"photos":   item.Photos,
		}})
	}
	return item, err
}

// SetOptionPhoto uploads and optimizes a flavor/modifier option photo.
func (s *Service) SetOptionPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, groupID, optionID string, r io.Reader) (model.Item, error) {
	if err := actor.Manage(); err != nil {
		return model.Item{}, err
	}
	var item model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "We couldn't find that item.")
	}
	if err != nil {
		return item, err
	}
	item.Normalize()
	gi, oi := findOptionIndex(item.Modifiers, groupID, optionID)
	if gi < 0 || oi < 0 {
		return item, E(404, "We couldn't find that option.")
	}
	raw, err := io.ReadAll(io.LimitReader(r, int64(media.Item.MaxBytes)+1))
	if err != nil {
		return item, E(400, "That photo didn't come through. Try again.")
	}
	opt, err := media.Optimize(raw, media.Item)
	if err != nil {
		return item, E(400, err.Error())
	}
	oldKey := item.Modifiers[gi].Options[oi].PhotoKey
	key := "items/" + item.RestaurantID.Hex() + "/" + id.Hex() + "-opt-" + auth.RandomHex(6) + opt.Ext
	url, err := s.Store.Put(ctx, key, bytes.NewReader(opt.Data), opt.ContentType)
	if err != nil {
		return item, err
	}
	item.Modifiers[gi].Options[oi].PhotoURL = url
	item.Modifiers[gi].Options[oi].PhotoKey = key
	_, err = s.c("items").UpdateByID(ctx, id, bson.M{"$set": bson.M{"modifiers": item.Modifiers}})
	if err == nil && oldKey != "" && oldKey != key {
		_ = s.Store.Delete(ctx, oldKey)
	}
	return item, err
}

// DeleteOptionPhoto removes a flavor/modifier option photo and deletes its stored object.
func (s *Service) DeleteOptionPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, groupID, optionID string) (model.Item, error) {
	if err := actor.Manage(); err != nil {
		return model.Item{}, err
	}
	var item model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "We couldn't find that item.")
	}
	if err != nil {
		return item, err
	}
	item.Normalize()
	gi, oi := findOptionIndex(item.Modifiers, groupID, optionID)
	if gi < 0 || oi < 0 {
		return item, E(404, "We couldn't find that option.")
	}
	oldKey := item.Modifiers[gi].Options[oi].PhotoKey
	item.Modifiers[gi].Options[oi].PhotoURL = ""
	item.Modifiers[gi].Options[oi].PhotoKey = ""
	_, err = s.c("items").UpdateByID(ctx, id, bson.M{"$set": bson.M{"modifiers": item.Modifiers}})
	if err == nil && oldKey != "" {
		_ = s.Store.Delete(ctx, oldKey)
	}
	return item, err
}

func findOptionIndex(groups []model.ModGroup, groupID, optionID string) (int, int) {
	for gi, g := range groups {
		if g.ID != groupID {
			continue
		}
		for oi, o := range g.Options {
			if o.ID == optionID {
				return gi, oi
			}
		}
	}
	return -1, -1
}

func (s *Service) ListItems(ctx context.Context, actor Actor) ([]model.Item, error) {
	if err := actor.Manage(); err != nil {
		return nil, err
	}
	items, err := listAll[model.Item](ctx, s.c("items"), bson.M{"restaurantId": actor.RestaurantID})
	for i := range items {
		items[i].Normalize()
	}
	return items, err
}

func (s *Service) SaveCategory(ctx context.Context, actor Actor, id primitive.ObjectID, name string, sort int, active bool) (model.Category, error) {
	if err := actor.Manage(); err != nil {
		return model.Category{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return model.Category{}, E(400, "Give the category a name.")
	}
	if id.IsZero() {
		cat := model.Category{ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, Name: name, Sort: sort, Active: true}
		_, err := s.c("categories").InsertOne(ctx, cat)
		return cat, err
	}
	var cat model.Category
	err := s.c("categories").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&cat)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return cat, E(404, "We couldn't find that category.")
	}
	cat.Name = name
	cat.Sort = sort
	cat.Active = active
	_, err = s.c("categories").ReplaceOne(ctx, bson.M{"_id": id}, cat)
	return cat, err
}

func (s *Service) DeleteCategory(ctx context.Context, actor Actor, id primitive.ObjectID) error {
	if err := actor.Manage(); err != nil {
		return err
	}
	n, err := s.c("items").CountDocuments(ctx, bson.M{"restaurantId": actor.RestaurantID, "categoryId": id, "active": true})
	if err != nil {
		return err
	}
	if n > 0 {
		return E(409, "Move the items out of this category first.")
	}
	res, err := s.c("categories").DeleteOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID})
	if err != nil {
		return err
	}
	if res.DeletedCount == 0 {
		return E(404, "We couldn't find that category.")
	}
	return nil
}

func (s *Service) ListCategories(ctx context.Context, actor Actor) ([]model.Category, error) {
	if err := actor.Allows(model.RoleOwner, model.RoleManager, model.RoleWaiter, model.RoleKitchen); err != nil {
		return nil, err
	}
	return listAll[model.Category](ctx, s.c("categories"), bson.M{"restaurantId": actor.RestaurantID})
}

func (s *Service) SaveTable(ctx context.Context, actor Actor, id primitive.ObjectID, branchID primitive.ObjectID, label string, seats int) (model.Table, error) {
	if err := actor.Manage(); err != nil {
		return model.Table{}, err
	}
	label = strings.TrimSpace(label)
	if label == "" {
		return model.Table{}, E(400, "Give the table a name.")
	}
	if branchID.IsZero() {
		return model.Table{}, E(400, "Choose a branch.")
	}
	var branch model.Branch
	err := s.c("branches").FindOne(ctx, bson.M{"_id": branchID, "restaurantId": actor.RestaurantID}).Decode(&branch)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return model.Table{}, E(404, "We couldn't find that branch.")
	}
	if err != nil {
		return model.Table{}, err
	}
	if id.IsZero() {
		t := model.Table{
			ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, BranchID: branchID,
			Label: label, Token: auth.RandomHex(8), Seats: seats, Status: "free", CreatedAt: s.now(),
		}
		_, err = s.c("tables").InsertOne(ctx, t)
		return t, err
	}
	var t model.Table
	err = s.c("tables").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&t)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return t, E(404, "We couldn't find that table.")
	}
	t.Label = label
	t.BranchID = branchID
	t.Seats = seats
	_, err = s.c("tables").ReplaceOne(ctx, bson.M{"_id": id}, t)
	return t, err
}

func (s *Service) ListTables(ctx context.Context, actor Actor) ([]model.Table, error) {
	if err := actor.Allows(model.RoleOwner, model.RoleManager, model.RoleWaiter); err != nil {
		return nil, err
	}
	filter := bson.M{"restaurantId": actor.RestaurantID}
	if !actor.BranchID.IsZero() && actor.Role == model.RoleWaiter {
		filter["branchId"] = actor.BranchID
	}
	return listAll[model.Table](ctx, s.c("tables"), filter)
}

func (s *Service) TableCard(ctx context.Context, actor Actor, id primitive.ObjectID) ([]byte, string, error) {
	if err := actor.Manage(); err != nil {
		return nil, "", err
	}
	var t model.Table
	err := s.c("tables").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&t)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, "", E(404, "We couldn't find that table.")
	}
	if err != nil {
		return nil, "", err
	}
	url := s.Cfg.AppBaseURL + "/t/" + t.Token
	b, err := pdf.RenderTableCard(s.Cfg.FontDir, s.Cfg.BrandDir, t.Label, url)
	return b, url, err
}

func (s *Service) TableQR(ctx context.Context, actor Actor, id primitive.ObjectID) ([]byte, error) {
	if err := actor.Allows(model.RoleOwner, model.RoleManager, model.RoleWaiter); err != nil {
		return nil, err
	}
	var t model.Table
	err := s.c("tables").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&t)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, E(404, "We couldn't find that table.")
	}
	if err != nil {
		return nil, err
	}
	return pdf.QRPng(s.Cfg.AppBaseURL + "/t/" + t.Token)
}

type StaffInput struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
	Role     string `json:"role"`
	BranchID string `json:"branchId"`
	Active   *bool  `json:"active"`
}

func (s *Service) SaveStaff(ctx context.Context, actor Actor, id primitive.ObjectID, in StaffInput) (model.Staff, error) {
	if err := actor.Allows(model.RoleOwner); err != nil {
		return model.Staff{}, err
	}
	email := NormEmail(in.Email)
	if email == "" || in.Name == "" {
		return model.Staff{}, E(400, "Add a name and an email.")
	}
	switch in.Role {
	case model.RoleOwner, model.RoleManager, model.RoleWaiter, model.RoleKitchen:
	default:
		return model.Staff{}, E(400, "Choose a role: owner, manager, waiter or kitchen.")
	}
	var branch primitive.ObjectID
	if in.BranchID != "" {
		var err error
		branch, err = primitive.ObjectIDFromHex(in.BranchID)
		if err != nil {
			return model.Staff{}, E(400, "That branch doesn't look right.")
		}
	}
	if id.IsZero() {
		if len(in.Password) < 8 {
			return model.Staff{}, E(400, "Use a password of at least 8 characters.")
		}
		hash, err := auth.HashPassword(in.Password)
		if err != nil {
			return model.Staff{}, err
		}
		st := model.Staff{
			ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, BranchID: branch,
			Name: in.Name, Email: email, PasswordHash: hash, Role: in.Role, Active: true, CreatedAt: s.now(),
		}
		_, err = s.c("staff").InsertOne(ctx, st)
		if mongo.IsDuplicateKeyError(err) {
			return st, E(409, "That email is already in use.")
		}
		return st, err
	}
	var st model.Staff
	err := s.c("staff").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return st, E(404, "We couldn't find that staff member.")
	}
	st.Name = in.Name
	st.Email = email
	st.Role = in.Role
	st.BranchID = branch
	if in.Active != nil {
		st.Active = *in.Active
	}
	if in.Password != "" {
		if len(in.Password) < 8 {
			return st, E(400, "Use a password of at least 8 characters.")
		}
		hash, err := auth.HashPassword(in.Password)
		if err != nil {
			return st, err
		}
		st.PasswordHash = hash
	}
	_, err = s.c("staff").ReplaceOne(ctx, bson.M{"_id": id}, st)
	if mongo.IsDuplicateKeyError(err) {
		return st, E(409, "That email is already in use.")
	}
	return st, err
}

func (s *Service) ListStaff(ctx context.Context, actor Actor) ([]model.Staff, error) {
	if err := actor.Allows(model.RoleOwner); err != nil {
		return nil, err
	}
	return listAll[model.Staff](ctx, s.c("staff"), bson.M{"restaurantId": actor.RestaurantID})
}

func (s *Service) SaveBranch(ctx context.Context, actor Actor, id primitive.ObjectID, name, address string) (model.Branch, error) {
	if err := actor.Allows(model.RoleOwner); err != nil {
		return model.Branch{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Branch{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return model.Branch{}, E(400, "Give the branch a name.")
	}
	if id.IsZero() {
		n, err := s.c("branches").CountDocuments(ctx, bson.M{"restaurantId": actor.RestaurantID})
		if err != nil {
			return model.Branch{}, err
		}
		if n >= 1 {
			if err := s.requirePlan(rest, model.PlanPro); err != nil {
				return model.Branch{}, E(403, "Multi-branch is part of Pro.")
			}
		}
		b := model.Branch{ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, Name: name, Address: address, CreatedAt: s.now()}
		_, err = s.c("branches").InsertOne(ctx, b)
		return b, err
	}
	var b model.Branch
	err = s.c("branches").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&b)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return b, E(404, "We couldn't find that branch.")
	}
	b.Name = name
	b.Address = address
	_, err = s.c("branches").ReplaceOne(ctx, bson.M{"_id": id}, b)
	return b, err
}

func (s *Service) ListBranches(ctx context.Context, actor Actor) ([]model.Branch, error) {
	if err := actor.Allows(model.RoleOwner, model.RoleManager, model.RoleWaiter, model.RoleKitchen); err != nil {
		return nil, err
	}
	cur, err := s.c("branches").Find(ctx, bson.M{"restaurantId": actor.RestaurantID}, options.Find().SetSort(bson.D{{Key: "name", Value: 1}}))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	out := []model.Branch{}
	for cur.Next(ctx) {
		var b model.Branch
		if err := cur.Decode(&b); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, cur.Err()
}

func (s *Service) UpdateSettings(ctx context.Context, actor Actor, in model.Restaurant) (model.Restaurant, error) {
	if err := actor.Allows(model.RoleOwner); err != nil {
		return model.Restaurant{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Restaurant{}, err
	}
	if in.Name != "" {
		rest.Name = in.Name
	}
	rest.Address = in.Address
	rest.Phone = in.Phone
	if in.Timezone != "" {
		rest.Timezone = in.Timezone
	}
	if code := strings.ToUpper(strings.TrimSpace(in.Currency)); len(code) == 3 {
		rest.Currency = code
	}
	if in.ServiceChargeBps >= 0 {
		rest.ServiceChargeBps = in.ServiceChargeBps
	}
	if in.TaxBps >= 0 {
		rest.TaxBps = in.TaxBps
	}
	if in.TaxLabel != "" {
		rest.TaxLabel = in.TaxLabel
	}
	rest.GoogleReviewURL = in.GoogleReviewURL
	rest.ReceiptQR = in.ReceiptQR
	rest.WelcomeQuiet = in.WelcomeQuiet
	if in.WelcomePercent > 0 {
		rest.WelcomePercent = in.WelcomePercent
	}
	rest.WelcomeMinSpend = in.WelcomeMinSpend
	if in.WelcomeDays > 0 {
		rest.WelcomeDays = in.WelcomeDays
	}
	if in.StreakPercent > 0 {
		rest.StreakPercent = in.StreakPercent
	}
	if in.StreakVisits > 0 {
		rest.StreakVisits = in.StreakVisits
	}
	if in.OnlineFeeBps >= 0 {
		rest.OnlineFeeBps = in.OnlineFeeBps
	}
	_, err = s.c("restaurants").ReplaceOne(ctx, bson.M{"_id": rest.ID}, rest)
	rest.Normalize()
	return rest, err
}

type LoginResult struct {
	Token      string           `json:"token"`
	Staff      model.Staff      `json:"staff"`
	Restaurant model.Restaurant `json:"restaurant"`
	Branches   []model.Branch   `json:"branches"`
}

func (s *Service) Login(ctx context.Context, email, password string) (LoginResult, error) {
	email = NormEmail(email)
	var st model.Staff
	err := s.c("staff").FindOne(ctx, bson.M{"email": email}).Decode(&st)
	if err != nil || !st.Active || !auth.CheckPassword(st.PasswordHash, password) {
		return LoginResult{}, E(401, "That email and password don't match.")
	}
	rest, err := s.restaurant(ctx, st.RestaurantID)
	if err != nil {
		return LoginResult{}, err
	}
	tok, err := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.SignStaff(st, 7*24*time.Hour)
	if err != nil {
		return LoginResult{}, err
	}
	branches, _ := s.ListBranches(ctx, Actor{RestaurantID: st.RestaurantID, Role: model.RoleOwner})
	rest.Normalize()
	return LoginResult{Token: tok, Staff: st, Restaurant: rest, Branches: branches}, nil
}
