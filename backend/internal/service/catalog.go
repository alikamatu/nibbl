package service

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/media"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pdf"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type MenuPayload struct {
	Restaurant      model.Restaurant     `json:"restaurant"`
	Branch          model.Branch         `json:"branch"`
	Table           model.Table          `json:"table"`
	Categories      []model.Category     `json:"categories"`
	Items           []model.Item         `json:"items"`
	Cart            model.Cart           `json:"cart"`
	Orders          []model.Order        `json:"orders"`
	Guest           *GuestView           `json:"guest,omitempty"`
	ServingLabel    string               `json:"servingLabel,omitempty"`
	ActiveSchedules []model.MenuSchedule `json:"activeSchedules,omitempty"`
	NextSchedule    *NextScheduleInfo    `json:"nextSchedule,omitempty"`
}

func publicRestaurant(r model.Restaurant) model.Restaurant {
	r.MessageCredits = 0
	r.Onboarding = model.Onboarding{}
	r.PayoutCountry = ""
	r.PayoutType = ""
	r.PayoutBankCode = ""
	r.PayoutBankName = ""
	r.PayoutAccountName = ""
	r.PaystackSubaccountCode = ""
	r.PaystackSubaccountLive = false
	r.PayoutUpdatedAt = nil
	r.BillingStatus = ""
	r.BillingInterval = ""
	r.TrialEndsAt = nil
	r.CurrentPeriodEnd = nil
	r.ExtraBranches = 0
	r.PaystackCardBrand = ""
	r.PaystackCardLast4 = ""
	r.Normalize()
	return r
}

func (s *Service) menuCatalog(ctx context.Context, restID primitive.ObjectID) ([]model.Category, []model.Item, error) {
	if cached, ok := cache.GetJSON[cachedMenu](ctx, s.Cache, keyMenu(restID)); ok {
		return cached.Categories, cached.Items, nil
	}
	cats, err := listAll[model.Category](ctx, s.c("categories"), bson.M{"restaurantId": restID, "active": true})
	if err != nil {
		return nil, nil, err
	}
	for i := range cats {
		cats[i].Normalize()
	}
	// categories are sorted by createdAt in listAll; re-sort by Sort below
	for i := 1; i < len(cats); i++ {
		j := i
		for j > 0 && cats[j].Sort < cats[j-1].Sort {
			cats[j], cats[j-1] = cats[j-1], cats[j]
			j--
		}
	}
	items, err := listAll[model.Item](ctx, s.c("items"), bson.M{"restaurantId": restID, "active": true})
	if err != nil {
		return nil, nil, err
	}
	for i := range items {
		items[i].Normalize()
	}
	cache.SetJSON(ctx, s.Cache, keyMenu(restID), cachedMenu{Categories: cats, Items: items}, menuCacheTTL)
	return cats, items, nil
}

// visibleMenuResult is the menu a guest can order from right now.
type visibleMenuResult struct {
	all   []model.Item // every active item, for repricing older orders
	cats  []model.Category
	items []model.Item
	eval  MenuScheduleEval
}

// visibleMenu applies menu schedules, sold-out and stock rules. Shared by the
// table menu and the online ordering page.
func (s *Service) visibleMenu(ctx context.Context, rest *model.Restaurant) (visibleMenuResult, error) {
	s.MaybeResetDailyStock(ctx, rest)
	allCats, allItems, err := s.menuCatalog(ctx, rest.ID)
	if err != nil {
		return visibleMenuResult{}, err
	}
	eval := EvaluateMenuSchedules(*rest, s.now())
	catByID := make(map[primitive.ObjectID]*model.Category, len(allCats))
	for i := range allCats {
		allCats[i].Normalize()
		catByID[allCats[i].ID] = &allCats[i]
	}
	items := make([]model.Item, 0, len(allItems))
	catHasVisibleItem := map[primitive.ObjectID]bool{}
	for _, it := range allItems {
		it.Normalize()
		cat := catByID[it.CategoryID]
		if !ItemVisibleAt(it, cat, eval.ActiveIDs) {
			continue
		}
		if !rest.ShowSoldOut && (it.SoldOut || (it.TrackStock && it.StockRemaining <= 0)) {
			continue
		}
		items = append(items, it)
		catHasVisibleItem[it.CategoryID] = true
	}
	cats := make([]model.Category, 0, len(allCats))
	for _, c := range allCats {
		if !CategoryVisibleAt(c, eval.ActiveIDs) || !catHasVisibleItem[c.ID] {
			continue
		}
		cats = append(cats, c)
	}
	return visibleMenuResult{all: allItems, cats: cats, items: items, eval: eval}, nil
}

func (s *Service) Menu(ctx context.Context, token string, guest *model.GuestProfile) (MenuPayload, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return MenuPayload{}, err
	}
	vm, err := s.visibleMenu(ctx, &tc.Restaurant)
	if err != nil {
		return MenuPayload{}, err
	}
	allItems, cats, items, eval := vm.all, vm.cats, vm.items, vm.eval
	cart, err := s.cartFor(ctx, tc)
	if err != nil {
		return MenuPayload{}, err
	}
	orders, err := s.tableOrders(ctx, tc, allItems)
	if err != nil {
		return MenuPayload{}, err
	}
	payload := MenuPayload{
		Restaurant:      publicRestaurant(tc.Restaurant),
		Branch:          tc.Branch,
		Table:           tc.Table,
		Categories:      cats,
		Items:           items,
		Cart:            cart,
		Orders:          orders,
		ServingLabel:    eval.ServingLabel,
		ActiveSchedules: eval.Active,
		NextSchedule:    eval.Next,
	}
	if guest != nil {
		view, err := s.guestView(ctx, tc.Restaurant, *guest, "")
		if err == nil {
			payload.Guest = view
		}
	}
	return payload, nil
}

// tableOrders returns active (in-progress or unpaid) orders at the table, plus
// any recently completed orders from the last 3 hours so guests can still view
// status, pay, or open their receipt after returning to the menu.
func (s *Service) tableOrders(ctx context.Context, tc TableContext, catalog []model.Item) ([]model.Order, error) {
	since := s.now().Add(-3 * time.Hour)
	filter := bson.M{
		"restaurantId": tc.Restaurant.ID,
		"tableId":      tc.Table.ID,
		"status":       bson.M{"$ne": model.OrderCancelled},
		"$or": []bson.M{
			{"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady}}},
			{"paymentStatus": bson.M{"$ne": model.PayPaid}},
			{"updatedAt": bson.M{"$gte": since}},
		},
	}
	cur, err := s.c("orders").Find(ctx, filter,
		options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(10))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	out := []model.Order{}
	for cur.Next(ctx) {
		var o model.Order
		if err := cur.Decode(&o); err != nil {
			return nil, err
		}
		o.Normalize()
		out = append(out, o)
	}
	if err := cur.Err(); err != nil {
		return nil, err
	}
	if len(out) > 0 && len(catalog) > 0 {
		byID := make(map[primitive.ObjectID]model.Item, len(catalog))
		for _, it := range catalog {
			byID[it.ID] = it
		}
		applyOrderLinePhotos(out, byID)
	}
	return out, nil
}

type ItemInput struct {
	CategoryID     string           `json:"categoryId"`
	Name           string           `json:"name"`
	Description    string           `json:"description"`
	Price          int64            `json:"price"`
	SoldOut        bool             `json:"soldOut"`
	Modifiers      []model.ModGroup `json:"modifiers"`
	Sort           int              `json:"sort"`
	Active         bool             `json:"active"`
	PhotoURL       string           `json:"photoUrl"`
	TrackStock     bool             `json:"trackStock"`
	DailyStock     int              `json:"dailyStock"`
	StockRemaining *int             `json:"stockRemaining,omitempty"`
	LowStockAt     int              `json:"lowStockAt"`
	ScheduleIDs    []string         `json:"scheduleIds"`
}

func (s *Service) SaveItem(ctx context.Context, actor Actor, id primitive.ObjectID, in ItemInput) (model.Item, error) {
	if err := actor.Need(createOr(id, rbac.MenuCreate, rbac.MenuUpdate)); err != nil {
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
	dailyStock := in.DailyStock
	if dailyStock < 0 {
		dailyStock = 0
	}
	if dailyStock > 10000 {
		dailyStock = 10000
	}
	lowStockAt := in.LowStockAt
	if lowStockAt < 0 {
		lowStockAt = 0
	}
	if id.IsZero() {
		rem := dailyStock
		if in.StockRemaining != nil {
			rem = *in.StockRemaining
			if rem < 0 {
				rem = 0
			}
			if rem > 10000 {
				rem = 10000
			}
		}
		soldOut := in.SoldOut
		if in.TrackStock {
			if lowStockAt == 0 {
				lowStockAt = 3
			}
			soldOut = rem <= 0
		}
		item := model.Item{
			ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, CategoryID: catID,
			Name: strings.TrimSpace(in.Name), Description: in.Description, Price: in.Price,
			PhotoURL: in.PhotoURL, Photos: []model.ItemPhoto{}, SoldOut: soldOut, Modifiers: mods, Sort: in.Sort, Active: true,
			TrackStock: in.TrackStock, DailyStock: dailyStock, StockRemaining: rem, LowStockAt: lowStockAt, ScheduleIDs: in.ScheduleIDs,
		}
		if !in.Active && in.Name != "" {
			item.Active = in.Active
		}
		item.Normalize()
		_, err = s.c("items").InsertOne(ctx, item)
		if err == nil {
			s.invalidateMenu(ctx, actor.RestaurantID)
			s.emit(actor.RestaurantID, primitive.NilObjectID, "menu.changed", bson.M{"itemId": item.ID.Hex()})
		}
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
	wasTracked := item.TrackStock
	item.TrackStock = in.TrackStock
	item.DailyStock = dailyStock
	if in.StockRemaining != nil {
		rem := *in.StockRemaining
		if rem < 0 {
			rem = 0
		}
		if rem > 10000 {
			rem = 10000
		}
		item.StockRemaining = rem
	} else if !wasTracked && in.TrackStock {
		item.StockRemaining = dailyStock
	}
	if in.TrackStock {
		if lowStockAt == 0 {
			lowStockAt = 3
		}
		item.LowStockAt = lowStockAt
		item.SoldOut = item.StockRemaining <= 0
	} else {
		item.LowStockAt = lowStockAt
	}
	item.ScheduleIDs = in.ScheduleIDs
	item.Normalize()
	_, err = s.c("items").ReplaceOne(ctx, bson.M{"_id": id}, item)
	if err == nil {
		s.invalidateMenu(ctx, actor.RestaurantID)
		s.emit(actor.RestaurantID, primitive.NilObjectID, "menu.changed", bson.M{"itemId": item.ID.Hex()})
		if s.Store != nil {
			for optID, prev := range oldOptPhotos {
				if !keptOptIDs[optID] && prev.key != "" {
					_ = s.Store.Delete(ctx, prev.key)
				}
			}
		}
	}
	return item, err
}

// MaxItemPhotos is the maximum number of gallery photos per menu item.
const MaxItemPhotos = 6

func (s *Service) SetItemPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, r io.Reader, _ string) (model.Item, error) {
	if err := actor.Need(rbac.MenuUpdate); err != nil {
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
	if err == nil {
		s.invalidateMenu(ctx, actor.RestaurantID)
		if oldKey != "" && oldKey != key {
			_ = s.Store.Delete(ctx, oldKey)
		}
	}
	return item, err
}

// AddItemPhoto appends an optimized image to a menu item's gallery (up to MaxItemPhotos).
func (s *Service) AddItemPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, r io.Reader) (model.Item, error) {
	if err := actor.Need(rbac.MenuUpdate); err != nil {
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
	if err == nil {
		s.invalidateMenu(ctx, actor.RestaurantID)
	}
	return item, err
}

// DeleteItemPhoto removes one photo from an item's gallery and deletes its stored object.
func (s *Service) DeleteItemPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, photoID string) (model.Item, error) {
	if err := actor.Need(rbac.MenuDelete); err != nil {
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
	if err == nil {
		s.invalidateMenu(ctx, actor.RestaurantID)
		if removedKey != "" {
			_ = s.Store.Delete(ctx, removedKey)
		}
	}
	return item, err
}

// SetPrimaryItemPhoto moves a gallery photo to index 0 so it becomes the dish cover thumbnail.
func (s *Service) SetPrimaryItemPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, photoID string) (model.Item, error) {
	if err := actor.Need(rbac.MenuUpdate); err != nil {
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
		if err == nil {
			s.invalidateMenu(ctx, actor.RestaurantID)
		}
	}
	return item, err
}

// SetOptionPhoto uploads and optimizes a flavor/modifier option photo.
func (s *Service) SetOptionPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, groupID, optionID string, r io.Reader) (model.Item, error) {
	if err := actor.Need(rbac.MenuUpdate); err != nil {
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
	if err == nil {
		s.invalidateMenu(ctx, actor.RestaurantID)
		if oldKey != "" && oldKey != key {
			_ = s.Store.Delete(ctx, oldKey)
		}
	}
	return item, err
}

// DeleteOptionPhoto removes a flavor/modifier option photo and deletes its stored object.
func (s *Service) DeleteOptionPhoto(ctx context.Context, actor Actor, id primitive.ObjectID, groupID, optionID string) (model.Item, error) {
	if err := actor.Need(rbac.MenuDelete); err != nil {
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
	if err == nil {
		s.invalidateMenu(ctx, actor.RestaurantID)
		if oldKey != "" {
			_ = s.Store.Delete(ctx, oldKey)
		}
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
	if err := actor.NeedAny(rbac.MenuView, rbac.MenuAvailability); err != nil {
		return nil, err
	}
	if rest, err := s.restaurant(ctx, actor.RestaurantID); err == nil {
		s.MaybeResetDailyStock(ctx, &rest)
	}
	items, err := listAll[model.Item](ctx, s.c("items"), bson.M{"restaurantId": actor.RestaurantID})
	for i := range items {
		items[i].Normalize()
	}
	return items, err
}

func (s *Service) SaveCategory(ctx context.Context, actor Actor, id primitive.ObjectID, name string, sort int, active bool) (model.Category, error) {
	return s.SaveCategoryWithSchedules(ctx, actor, id, name, sort, active, nil)
}

func (s *Service) SaveCategoryWithSchedules(ctx context.Context, actor Actor, id primitive.ObjectID, name string, sort int, active bool, scheduleIDs []string) (model.Category, error) {
	if err := actor.Need(createOr(id, rbac.MenuCreate, rbac.MenuUpdate)); err != nil {
		return model.Category{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return model.Category{}, E(400, "Give the category a name.")
	}
	if id.IsZero() {
		cat := model.Category{
			ID:           primitive.NewObjectID(),
			RestaurantID: actor.RestaurantID,
			Name:         name,
			Sort:         sort,
			Active:       true,
			ScheduleIDs:  scheduleIDs,
		}
		cat.Normalize()
		_, err := s.c("categories").InsertOne(ctx, cat)
		if err == nil {
			s.invalidateMenu(ctx, actor.RestaurantID)
			s.emit(actor.RestaurantID, primitive.NilObjectID, "menu.changed", bson.M{"categoryId": cat.ID.Hex()})
		}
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
	if scheduleIDs != nil {
		cat.ScheduleIDs = scheduleIDs
	}
	cat.Normalize()
	_, err = s.c("categories").ReplaceOne(ctx, bson.M{"_id": id}, cat)
	if err == nil {
		s.invalidateMenu(ctx, actor.RestaurantID)
		s.emit(actor.RestaurantID, primitive.NilObjectID, "menu.changed", bson.M{"categoryId": cat.ID.Hex()})
	}
	return cat, err
}

func (s *Service) DeleteCategory(ctx context.Context, actor Actor, id primitive.ObjectID) error {
	if err := actor.Need(rbac.MenuDelete); err != nil {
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
	s.invalidateMenu(ctx, actor.RestaurantID)
	return nil
}

func (s *Service) ListCategories(ctx context.Context, actor Actor) ([]model.Category, error) {
	if err := actor.NeedAny(rbac.MenuView, rbac.MenuAvailability); err != nil {
		return nil, err
	}
	cats, err := listAll[model.Category](ctx, s.c("categories"), bson.M{"restaurantId": actor.RestaurantID})
	for i := range cats {
		cats[i].Normalize()
	}
	return cats, err
}

func (s *Service) SaveTable(ctx context.Context, actor Actor, id primitive.ObjectID, branchID primitive.ObjectID, label string, seats int) (model.Table, error) {
	if err := actor.Need(createOr(id, rbac.TablesCreate, rbac.TablesUpdate)); err != nil {
		return model.Table{}, err
	}
	label = strings.TrimSpace(label)
	if label == "" {
		return model.Table{}, E(400, "Give the table a name.")
	}
	if len([]rune(label)) > 40 {
		return model.Table{}, E(400, "Keep the table name under 40 characters.")
	}
	if id.IsZero() {
		rest, err := s.restaurant(ctx, actor.RestaurantID)
		if err != nil {
			return model.Table{}, err
		}
		if err := s.checkTableAllowance(ctx, rest, 1); err != nil {
			return model.Table{}, err
		}
		if seats < 1 || seats > 30 {
			seats = 4
		}
		var branch model.Branch
		filter := bson.M{"restaurantId": actor.RestaurantID}
		if b := actor.Branch(branchID); !b.IsZero() {
			filter["_id"] = b // branch-bound staff add tables to their own branch only
		}
		err = s.c("branches").FindOne(ctx, filter, options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: 1}})).Decode(&branch)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return model.Table{}, E(404, "We couldn't find that branch.")
		}
		if err != nil {
			return model.Table{}, err
		}
		t := model.Table{
			ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, BranchID: branch.ID,
			Label: label, Token: auth.RandomHex(8), Seats: seats, Status: "free", CreatedAt: s.now(),
		}
		_, err = s.c("tables").InsertOne(ctx, t)
		return t, err
	}
	var t model.Table
	err := s.c("tables").FindOne(ctx, actor.scoped(bson.M{"_id": id})).Decode(&t)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return t, E(404, "We couldn't find that table.")
	}
	if err != nil {
		return t, err
	}
	if !branchID.IsZero() {
		var branch model.Branch
		err := s.c("branches").FindOne(ctx, bson.M{"_id": branchID, "restaurantId": actor.RestaurantID}).Decode(&branch)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return model.Table{}, E(404, "We couldn't find that branch.")
		}
		if err != nil {
			return model.Table{}, err
		}
		t.BranchID = branch.ID
	}
	t.Label = label
	if seats >= 1 && seats <= 30 {
		t.Seats = seats
	}
	_, err = s.c("tables").ReplaceOne(ctx, bson.M{"_id": id}, t)
	return t, err
}

func (s *Service) ListTables(ctx context.Context, actor Actor) ([]model.Table, error) {
	if err := actor.Need(rbac.TablesView); err != nil {
		return nil, err
	}
	filter := bson.M{"restaurantId": actor.RestaurantID}
	if b := actor.Branch(primitive.NilObjectID); !b.IsZero() {
		filter["branchId"] = b
	}
	return listAll[model.Table](ctx, s.c("tables"), filter)
}

func (s *Service) TableCard(ctx context.Context, actor Actor, id primitive.ObjectID) ([]byte, string, error) {
	if err := actor.Need(rbac.TablesView); err != nil {
		return nil, "", err
	}
	var t model.Table
	err := s.c("tables").FindOne(ctx, actor.scoped(bson.M{"_id": id})).Decode(&t)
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
	if err := actor.Need(rbac.TablesView); err != nil {
		return nil, err
	}
	var t model.Table
	err := s.c("tables").FindOne(ctx, actor.scoped(bson.M{"_id": id})).Decode(&t)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, E(404, "We couldn't find that table.")
	}
	if err != nil {
		return nil, err
	}
	return pdf.QRPng(s.Cfg.AppBaseURL + "/t/" + t.Token)
}

type StaffInput struct {
	Name  string `json:"name"`
	Email string `json:"email"`
	// Password is refused: people choose their own through an invitation or a reset link.
	Password string `json:"password"`
	// Role is a built-in role key, or "custom" with RoleID set.
	Role     string `json:"role"`
	RoleID   string `json:"roleId"`
	BranchID string `json:"branchId"`
	Active   *bool  `json:"active"`
}

// SaveStaff invites or edits a team member. New people get an emailed
// invitation and choose their own password. The rules that keep access safe:
// you can't give access you don't hold, edit someone with more access than
// you, change your own role, branch or status, or leave the restaurant
// without an active owner. Branch-bound staff manage only their branch.
func (s *Service) SaveStaff(ctx context.Context, actor Actor, id primitive.ObjectID, in StaffInput) (StaffSaved, error) {
	st, link, err := s.saveStaff(ctx, actor, id, in)
	return StaffSaved{Staff: st, DevLink: s.devLink(link)}, err
}

func (s *Service) saveStaff(ctx context.Context, actor Actor, id primitive.ObjectID, in StaffInput) (model.Staff, string, error) {
	if err := actor.Need(createOr(id, rbac.StaffCreate, rbac.StaffUpdate)); err != nil {
		return model.Staff{}, "", err
	}
	if in.Password != "" {
		return model.Staff{}, "", E(400, "Team members choose their own passwords. Invite them, or send them a reset link.")
	}
	in.Name = strings.Join(strings.Fields(in.Name), " ")
	email := NormEmail(in.Email)
	switch {
	case in.Name == "" || email == "":
		return model.Staff{}, "", E(400, "Add a name and an email.")
	case len([]rune(in.Name)) > 80:
		return model.Staff{}, "", E(400, "Keep the name under 80 characters.")
	case !strings.Contains(email, "@") || !strings.Contains(email[strings.Index(email, "@"):], "."):
		return model.Staff{}, "", E(400, "That email doesn't look right.")
	}
	roleKey, roleID, rolePerms, err := s.resolveRole(ctx, actor, in.Role, in.RoleID)
	if err != nil {
		return model.Staff{}, "", err
	}
	branch, err := s.staffBranch(ctx, actor, in.BranchID)
	if err != nil {
		return model.Staff{}, "", err
	}
	if roleKey == rbac.KeyOwner {
		branch = primitive.NilObjectID // owners see every branch
	}

	if id.IsZero() {
		rest, err := s.restaurant(ctx, actor.RestaurantID)
		if err != nil {
			return model.Staff{}, "", err
		}
		if err := s.checkStaffAllowance(ctx, rest, 1); err != nil {
			return model.Staff{}, "", err
		}
		if err := s.canAssign(actor, roleKey, rolePerms); err != nil {
			return model.Staff{}, "", err
		}
		now := s.now()
		st := model.Staff{
			ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, BranchID: branch,
			Name: in.Name, Email: email, Role: roleKey, RoleID: roleID, Active: true, CreatedAt: now,
			// No password until they accept: nobody can sign in as them meanwhile.
			InvitePending: true, InvitedAt: &now, InvitedBy: actor.StaffID,
		}
		_, err = s.c("staff").InsertOne(ctx, st)
		if mongo.IsDuplicateKeyError(err) {
			return st, "", E(409, "That email is already in use.")
		}
		if err != nil {
			return st, "", err
		}
		s.audit(ctx, actor, "staff.invited", "staff", st.ID.Hex(), st.Name, nil, staffSnapshot(st))
		by, _ := s.staffByID(ctx, actor.StaffID)
		link, err := s.issueInvite(ctx, st, by)
		return st, link, err
	}

	var st model.Staff
	err = s.c("staff").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&st)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return st, "", E(404, "We couldn't find that team member.")
	}
	if err != nil {
		return st, "", err
	}
	before := st
	if err := s.canManage(ctx, actor, st); err != nil {
		return st, "", err
	}

	active := st.Active
	if in.Active != nil {
		active = *in.Active
	}
	if !st.Active && active {
		rest, err := s.restaurant(ctx, actor.RestaurantID)
		if err != nil {
			return st, "", err
		}
		if err := s.checkStaffAllowance(ctx, rest, 1); err != nil {
			return st, "", err
		}
	}
	roleChanged := roleKey != st.Role || roleID != st.RoleID
	accessChanged := roleChanged || branch != st.BranchID || active != st.Active
	if accessChanged && st.ID == actor.StaffID {
		return st, "", E(403, "You can't change your own role, branch or status. Ask another owner.")
	}
	if roleChanged {
		if err := s.canAssign(actor, roleKey, rolePerms); err != nil {
			return st, "", err
		}
	}
	if st.Role == rbac.KeyOwner && st.Active && (roleKey != rbac.KeyOwner || !active) {
		n, err := s.activeOwners(ctx, actor.RestaurantID, st.ID)
		if err != nil {
			return st, "", err
		}
		if n == 0 {
			return st, "", E(409, "A restaurant needs at least one active owner. Make someone else an owner first.")
		}
	}

	set := bson.M{"name": in.Name, "email": email, "role": roleKey, "branchId": branch, "active": active}
	update := bson.M{"$set": set}
	if roleID.IsZero() {
		update["$unset"] = bson.M{"roleId": ""}
	} else {
		set["roleId"] = roleID
	}
	if branch.IsZero() {
		delete(set, "branchId")
		unset, _ := update["$unset"].(bson.M)
		if unset == nil {
			unset = bson.M{}
		}
		unset["branchId"] = ""
		update["$unset"] = unset
	}
	emailChanged := email != st.Email
	if emailChanged && !st.InvitePending {
		// A changed sign-in email belongs to someone new until they prove it.
		set["emailVerified"] = false
	}
	// Deactivating signs them out everywhere at once.
	if !active && st.Active {
		update["$inc"] = bson.M{"sessionVersion": 1}
	}
	err = s.c("staff").FindOneAndUpdate(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}, update, returnAfter()).Decode(&st)
	if mongo.IsDuplicateKeyError(err) {
		return before, "", E(409, "That email is already in use.")
	}
	if err != nil {
		return before, "", err
	}
	s.audit(ctx, actor, "staff.updated", "staff", st.ID.Hex(), st.Name, staffSnapshot(before), staffSnapshot(st))
	// An invitation goes to the address it was sent to, so a corrected email needs a new one.
	if st.InvitePending && emailChanged {
		by, _ := s.staffByID(ctx, actor.StaffID)
		link, err := s.issueInvite(ctx, st, by)
		return st, link, err
	}
	return st, "", nil
}

// staffBranch checks the branch chosen for a team member.
func (s *Service) staffBranch(ctx context.Context, actor Actor, raw string) (primitive.ObjectID, error) {
	if raw == "" {
		if !actor.IsOwner() && !actor.BranchID.IsZero() {
			return actor.BranchID, nil // branch-bound staff add people to their own branch
		}
		return primitive.NilObjectID, nil
	}
	id, err := primitive.ObjectIDFromHex(raw)
	if err != nil {
		return id, E(400, "That branch doesn't look right.")
	}
	if !actor.IsOwner() && !actor.BranchID.IsZero() && id != actor.BranchID {
		return id, E(403, "You can only add people to your own branch.")
	}
	n, err := s.c("branches").CountDocuments(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID})
	if err != nil {
		return id, err
	}
	if n == 0 {
		return id, E(400, "That branch doesn't exist any more. Pick another.")
	}
	return id, nil
}

// roleName is the name of a staff member's role, for emails and the dashboard.
func (s *Service) roleName(ctx context.Context, st model.Staff) string {
	if r, ok := rbac.System(st.Role); ok {
		return r.Name
	}
	var role model.Role
	if err := s.c("roles").FindOne(ctx, bson.M{"_id": st.RoleID, "restaurantId": st.RestaurantID}).Decode(&role); err == nil {
		return role.Name
	}
	return "Team member"
}

func (s *Service) ListStaff(ctx context.Context, actor Actor) ([]model.Staff, error) {
	if err := actor.Need(rbac.StaffView); err != nil {
		return nil, err
	}
	filter := bson.M{"restaurantId": actor.RestaurantID}
	if b := actor.Branch(primitive.NilObjectID); !b.IsZero() {
		filter["branchId"] = b
	}
	return listAll[model.Staff](ctx, s.c("staff"), filter)
}

type BranchInput struct {
	Name            string           `json:"name"`
	Address         string           `json:"address"`
	City            string           `json:"city"`
	Landmark        string           `json:"landmark"`
	Phone           string           `json:"phone"`
	WhatsApp        string           `json:"whatsapp"`
	Email           string           `json:"email"`
	ManagerName     string           `json:"managerName"`
	MapsURL         string           `json:"mapsUrl"`
	GoogleReviewURL string           `json:"googleReviewUrl"`
	Timezone        string           `json:"timezone"`
	Hours           []model.DayHours `json:"hours"`
	Paused          *bool            `json:"paused,omitempty"`
	IsPrimary       *bool            `json:"isPrimary,omitempty"`
}

func (s *Service) SaveBranch(ctx context.Context, actor Actor, id primitive.ObjectID, name, address string) (model.Branch, error) {
	return s.SaveBranchDetails(ctx, actor, id, BranchInput{Name: name, Address: address})
}

func (s *Service) SaveBranchDetails(ctx context.Context, actor Actor, id primitive.ObjectID, in BranchInput) (model.Branch, error) {
	if err := actor.Need(createOr(id, rbac.BranchesCreate, rbac.BranchesUpdate)); err != nil {
		return model.Branch{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Branch{}, err
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return model.Branch{}, E(400, "Give the branch a name.")
	}
	if len([]rune(name)) > 60 {
		return model.Branch{}, E(400, "Keep the branch name under 60 characters.")
	}
	phone, err := cleanPhone(in.Phone, "Branch phone")
	if err != nil {
		return model.Branch{}, err
	}
	wa, err := cleanPhone(in.WhatsApp, "Branch WhatsApp")
	if err != nil {
		return model.Branch{}, err
	}
	email := NormEmail(in.Email)
	if email != "" && (!strings.Contains(email, "@") || !strings.Contains(email[strings.Index(email, "@"):], ".")) {
		return model.Branch{}, E(400, "That branch email doesn't look right.")
	}
	mapsURL, err := webURL(in.MapsURL, "Google Maps link")
	if err != nil {
		return model.Branch{}, err
	}
	reviewURL, err := webURL(in.GoogleReviewURL, "Google review link")
	if err != nil {
		return model.Branch{}, err
	}
	tz := strings.TrimSpace(in.Timezone)
	if tz != "" {
		if _, err := time.LoadLocation(tz); err != nil {
			return model.Branch{}, E(400, "Choose a valid timezone.")
		}
	}
	var hours []model.DayHours
	if len(in.Hours) > 0 {
		hours, err = checkHours(in.Hours)
		if err != nil {
			return model.Branch{}, err
		}
	} else {
		hours = []model.DayHours{}
	}

	if id.IsZero() {
		if err := s.checkBranchAllowance(ctx, rest, 1); err != nil {
			return model.Branch{}, err
		}
		existingCount, _ := s.c("branches").CountDocuments(ctx, bson.M{"restaurantId": actor.RestaurantID})
		isPrimary := existingCount == 0
		if in.IsPrimary != nil && *in.IsPrimary {
			isPrimary = true
		}
		b := model.Branch{
			ID:              primitive.NewObjectID(),
			RestaurantID:    actor.RestaurantID,
			Name:            name,
			Address:         strings.TrimSpace(in.Address),
			City:            strings.TrimSpace(in.City),
			Landmark:        strings.TrimSpace(in.Landmark),
			Phone:           phone,
			WhatsApp:        wa,
			Email:           email,
			ManagerName:     strings.TrimSpace(in.ManagerName),
			MapsURL:         mapsURL,
			GoogleReviewURL: reviewURL,
			Timezone:        tz,
			Hours:           hours,
			Paused:          in.Paused != nil && *in.Paused,
			IsPrimary:       isPrimary,
			CreatedAt:       s.now(),
		}
		if isPrimary {
			_, _ = s.c("branches").UpdateMany(ctx, bson.M{"restaurantId": actor.RestaurantID}, bson.M{"$set": bson.M{"isPrimary": false}})
		}
		_, err = s.c("branches").InsertOne(ctx, b)
		b.Normalize()
		return b, err
	}

	var b model.Branch
	err = s.c("branches").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&b)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return b, E(404, "We couldn't find that branch.")
	}
	if err != nil {
		return b, err
	}
	b.Name = name
	b.Address = strings.TrimSpace(in.Address)
	b.City = strings.TrimSpace(in.City)
	b.Landmark = strings.TrimSpace(in.Landmark)
	b.Phone = phone
	b.WhatsApp = wa
	b.Email = email
	b.ManagerName = strings.TrimSpace(in.ManagerName)
	b.MapsURL = mapsURL
	b.GoogleReviewURL = reviewURL
	b.Timezone = tz
	b.Hours = hours
	if in.Paused != nil {
		b.Paused = *in.Paused
	}
	if in.IsPrimary != nil && *in.IsPrimary {
		_, _ = s.c("branches").UpdateMany(ctx, bson.M{"restaurantId": actor.RestaurantID, "_id": bson.M{"$ne": id}}, bson.M{"$set": bson.M{"isPrimary": false}})
		b.IsPrimary = true
	}
	_, err = s.c("branches").ReplaceOne(ctx, bson.M{"_id": id}, b)
	if err == nil {
		s.invalidateBranch(ctx, id)
	}
	b.Normalize()
	return b, err
}

func (s *Service) DeleteBranch(ctx context.Context, actor Actor, id primitive.ObjectID) error {
	if err := actor.Need(rbac.BranchesUpdate); err != nil {
		return err
	}
	total, err := s.c("branches").CountDocuments(ctx, bson.M{"restaurantId": actor.RestaurantID})
	if err != nil {
		return err
	}
	if total <= 1 {
		return E(409, "A restaurant needs at least one branch.")
	}
	tablesCount, err := s.c("tables").CountDocuments(ctx, bson.M{"restaurantId": actor.RestaurantID, "branchId": id})
	if err != nil {
		return err
	}
	if tablesCount > 0 {
		return E(409, "Move or remove this branch's tables before deleting it.")
	}
	activeOrders, err := s.c("orders").CountDocuments(ctx, bson.M{
		"restaurantId": actor.RestaurantID,
		"branchId":     id,
		"$or": []bson.M{
			{"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady, model.OrderAwaitingPayment}}},
			{"paymentStatus": bson.M{"$ne": model.PayPaid}},
		},
	})
	if err != nil {
		return err
	}
	if activeOrders > 0 {
		return E(409, "Finish or cancel active orders at this branch before deleting it.")
	}
	res, err := s.c("branches").DeleteOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID})
	if err != nil {
		return err
	}
	if res.DeletedCount == 0 {
		return E(404, "We couldn't find that branch.")
	}
	s.invalidateBranch(ctx, id)
	return nil
}

// ListBranches is open to the whole team: branch names fill pickers everywhere.
func (s *Service) ListBranches(ctx context.Context, actor Actor) ([]model.Branch, error) {
	cur, err := s.c("branches").Find(ctx, bson.M{"restaurantId": actor.RestaurantID}, options.Find().SetSort(bson.D{{Key: "isPrimary", Value: -1}, {Key: "name", Value: 1}}))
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
		b.Normalize()
		out = append(out, b)
	}
	return out, cur.Err()
}

func (s *Service) UpdateSettings(ctx context.Context, actor Actor, in model.Restaurant) (model.Restaurant, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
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
	rest.OnlineFeeBps = model.PlanSpecFor(rest.Plan).OnlineFeeBps
	_, err = s.c("restaurants").ReplaceOne(ctx, bson.M{"_id": rest.ID}, rest)
	if err == nil {
		s.invalidateRestaurant(ctx, rest.ID)
	}
	rest.Normalize()
	return rest, err
}

type LoginResult struct {
	Token      string           `json:"token"`
	Staff      model.Staff      `json:"staff"`
	Restaurant model.Restaurant `json:"restaurant"`
	Branches   []model.Branch   `json:"branches"`
	// Permissions and RoleName say what the person can do, for the dashboard.
	// The API checks permissions itself on every request.
	Permissions []string `json:"permissions"`
	RoleName    string   `json:"roleName"`
	// DevLink is the verification link, returned only in development.
	DevLink string `json:"devLink,omitempty"`
}

// Login checks the password and signs the person in. After MaxFailedLogins
// wrong passwords in a row the account is locked for LockoutPeriod. Unknown
// emails take as long to reject as wrong passwords, so the answer never
// reveals whether an account exists.
func (s *Service) Login(ctx context.Context, email, password string) (LoginResult, error) {
	email = NormEmail(email)
	wrong := E(401, "That email and password don't match.")
	var st model.Staff
	err := s.c("staff").FindOne(ctx, bson.M{"email": email}).Decode(&st)
	if err != nil || !st.Active {
		auth.SpendPasswordTime(password)
		return LoginResult{}, wrong
	}
	now := s.now()
	if st.LockedUntil != nil && st.LockedUntil.After(now) {
		auth.SpendPasswordTime(password)
		return LoginResult{}, lockedError(st.LockedUntil.Sub(now))
	}
	if !auth.CheckPassword(st.PasswordHash, password) {
		s.recordFailedLogin(ctx, st, now)
		return LoginResult{}, wrong
	}
	set := bson.M{"failedLogins": 0}
	if auth.NeedsRehash(st.PasswordHash) {
		if hash, err := auth.HashPassword(password); err == nil {
			set["passwordHash"] = hash
		}
	}
	_, _ = s.c("staff").UpdateByID(ctx, st.ID, bson.M{"$set": set, "$unset": bson.M{"lockedUntil": ""}})
	return s.sessionFor(ctx, st)
}

// sessionFor signs a token for st and gathers what the dashboard needs.
func (s *Service) sessionFor(ctx context.Context, st model.Staff) (LoginResult, error) {
	rest, err := s.restaurant(ctx, st.RestaurantID)
	if err != nil {
		return LoginResult{}, err
	}
	tok, err := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.SignStaff(st, sessionTTL)
	if err != nil {
		return LoginResult{}, err
	}
	branches, _ := s.ListBranches(ctx, Actor{RestaurantID: st.RestaurantID, Role: model.RoleOwner})
	rest.Normalize()
	return LoginResult{Token: tok, Staff: st, Restaurant: rest, Branches: branches}, nil
}
