package service

import (
	"context"
	"errors"

	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type ModPick struct {
	GroupID  string `json:"groupId"`
	OptionID string `json:"optionId"`
}

func (s *Service) cartFor(ctx context.Context, tc TableContext) (model.Cart, error) {
	var c model.Cart
	err := s.c("carts").FindOne(ctx, bson.M{"tableId": tc.Table.ID}).Decode(&c)
	if errors.Is(err, mongo.ErrNoDocuments) {
		c = model.Cart{
			ID:           primitive.NewObjectID(),
			RestaurantID: tc.Restaurant.ID,
			BranchID:     tc.Branch.ID,
			TableID:      tc.Table.ID,
			Lines:        []model.OrderLine{},
			UpdatedAt:    s.now(),
		}
		if _, err = s.c("carts").InsertOne(ctx, c); err != nil {
			if mongo.IsDuplicateKeyError(err) {
				err = s.c("carts").FindOne(ctx, bson.M{"tableId": tc.Table.ID}).Decode(&c)
			}
		}
	}
	c.Normalize()
	return c, err
}

func (s *Service) saveCart(ctx context.Context, c model.Cart) error {
	c.UpdatedAt = s.now()
	c.Normalize()
	_, err := s.c("carts").UpdateByID(ctx, c.ID, bson.M{"$set": bson.M{"lines": c.Lines, "updatedAt": c.UpdatedAt}})
	if err != nil {
		return err
	}
	status := "free"
	if len(c.Lines) > 0 {
		status = "occupied"
	}
	_, _ = s.c("tables").UpdateByID(ctx, c.TableID, bson.M{"$set": bson.M{"status": status}})
	s.emit(c.RestaurantID, c.TableID, "cart.updated", c)
	return nil
}

func (s *Service) priceLine(item model.Item, qty int, picks []ModPick, notes string) (model.OrderLine, error) {
	if qty < 1 || qty > 20 {
		return model.OrderLine{}, E(400, "Choose a quantity between 1 and 20.")
	}
	if item.SoldOut || !item.Active {
		return model.OrderLine{}, E(409, item.Name+" is sold out for today.")
	}
	item.Normalize()
	chosen := map[string]ModPick{}
	for _, p := range picks {
		chosen[p.GroupID+"/"+p.OptionID] = p
	}
	var mods []model.Modifier
	modSum := int64(0)
	used := map[string]bool{}
	for _, g := range item.Modifiers {
		var picked []model.ModOption
		for _, opt := range g.Options {
			key := g.ID + "/" + opt.ID
			if _, ok := chosen[key]; ok {
				picked = append(picked, opt)
				used[key] = true
			}
		}
		if g.Required && len(picked) == 0 {
			return model.OrderLine{}, E(400, "Choose an option for "+g.Name+".")
		}
		max := g.Max
		if max <= 0 {
			max = 1
		}
		if len(picked) > max {
			return model.OrderLine{}, E(400, "Too many options for "+g.Name+".")
		}
		for _, opt := range picked {
			if opt.SoldOut {
				return model.OrderLine{}, E(409, opt.Name+" is sold out for today.")
			}
			mods = append(mods, model.Modifier{GroupID: g.ID, Group: g.Name, OptionID: opt.ID, Name: opt.Name, Price: opt.Price})
			modSum += opt.Price
		}
	}
	for key := range chosen {
		if !used[key] {
			return model.OrderLine{}, E(400, "One of those options isn't on this item.")
		}
	}
	if mods == nil {
		mods = []model.Modifier{}
	}
	// Prefer the selected flavor/option photo in the cart when set, else the dish cover photo.
	linePhoto := item.PhotoURL
	for _, g := range item.Modifiers {
		for _, opt := range g.Options {
			if _, ok := chosen[g.ID+"/"+opt.ID]; ok && opt.PhotoURL != "" {
				linePhoto = opt.PhotoURL
				break
			}
		}
		if linePhoto != item.PhotoURL {
			break
		}
	}
	return model.OrderLine{
		ID:        primitive.NewObjectID().Hex(),
		ItemID:    item.ID,
		Name:      item.Name,
		PhotoURL:  linePhoto,
		Qty:       qty,
		UnitPrice: item.Price,
		Modifiers: mods,
		LineTotal: (item.Price + modSum) * int64(qty),
		Notes:     notes,
	}, nil
}

func (s *Service) loadItem(ctx context.Context, restID, itemID primitive.ObjectID) (model.Item, error) {
	var item model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": itemID, "restaurantId": restID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "That item isn't on the menu.")
	}
	item.Normalize()
	return item, err
}

func (s *Service) AddLine(ctx context.Context, token string, itemID primitive.ObjectID, qty int, picks []ModPick, notes string) (model.Cart, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return model.Cart{}, err
	}
	if tc.Branch.Paused {
		return model.Cart{}, E(409, tc.Branch.Name+" isn't taking table orders right now.")
	}
	s.MaybeResetDailyStock(ctx, &tc.Restaurant)
	item, err := s.loadItem(ctx, tc.Restaurant.ID, itemID)
	if err != nil {
		return model.Cart{}, err
	}
	cart, err := s.cartFor(ctx, tc)
	if err != nil {
		return model.Cart{}, err
	}
	existingQty := 0
	for _, ln := range cart.Lines {
		if ln.ItemID == itemID {
			existingQty += ln.Qty
		}
	}
	if err := s.validateItemAvailableNow(ctx, tc.Restaurant, item, existingQty+qty); err != nil {
		return model.Cart{}, err
	}
	line, err := s.priceLine(item, qty, picks, notes)
	if err != nil {
		return model.Cart{}, err
	}
	cart.Lines = append(cart.Lines, line)
	return cart, s.saveCart(ctx, cart)
}

func (s *Service) UpdateLine(ctx context.Context, token, lineID string, qty int) (model.Cart, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return model.Cart{}, err
	}
	s.MaybeResetDailyStock(ctx, &tc.Restaurant)
	cart, err := s.cartFor(ctx, tc)
	if err != nil {
		return model.Cart{}, err
	}
	next := make([]model.OrderLine, 0, len(cart.Lines))
	found := false
	for _, ln := range cart.Lines {
		if ln.ID != lineID {
			next = append(next, ln)
			continue
		}
		found = true
		if qty <= 0 {
			continue
		}
		item, err := s.loadItem(ctx, tc.Restaurant.ID, ln.ItemID)
		if err != nil {
			return model.Cart{}, err
		}
		otherQty := 0
		for _, other := range cart.Lines {
			if other.ID != lineID && other.ItemID == ln.ItemID {
				otherQty += other.Qty
			}
		}
		if err := s.validateItemAvailableNow(ctx, tc.Restaurant, item, otherQty+qty); err != nil {
			return model.Cart{}, err
		}
		picks := make([]ModPick, 0, len(ln.Modifiers))
		for _, m := range ln.Modifiers {
			picks = append(picks, ModPick{GroupID: m.GroupID, OptionID: m.OptionID})
		}
		re, err := s.priceLine(item, qty, picks, ln.Notes)
		if err != nil {
			return model.Cart{}, err
		}
		re.ID = ln.ID
		next = append(next, re)
	}
	if !found {
		return model.Cart{}, E(404, "That line isn't in the order.")
	}
	cart.Lines = next
	return cart, s.saveCart(ctx, cart)
}

func (s *Service) RemoveLine(ctx context.Context, token, lineID string) (model.Cart, error) {
	return s.UpdateLine(ctx, token, lineID, 0)
}

func (s *Service) AddUsual(ctx context.Context, token string, guestID primitive.ObjectID) (model.Cart, []string, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return model.Cart{}, nil, err
	}
	if err := s.requirePlan(tc.Restaurant, model.PlanGrowth); err != nil {
		return model.Cart{}, nil, err
	}
	var last model.Order
	err = s.c("orders").FindOne(ctx, bson.M{
		"restaurantId":   tc.Restaurant.ID,
		"guestProfileId": guestID,
		"paymentStatus":  model.PayPaid,
	}, options.FindOne().SetSort(bson.D{{Key: "paidAt", Value: -1}})).Decode(&last)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return model.Cart{}, nil, E(404, "There's no usual order yet.")
	}
	if err != nil {
		return model.Cart{}, nil, err
	}
	cart, err := s.cartFor(ctx, tc)
	if err != nil {
		return model.Cart{}, nil, err
	}
	s.MaybeResetDailyStock(ctx, &tc.Restaurant)
	var skipped []string
	for _, ln := range last.Lines {
		item, err := s.loadItem(ctx, tc.Restaurant.ID, ln.ItemID)
		if err != nil || s.validateItemAvailableNow(ctx, tc.Restaurant, item, ln.Qty) != nil {
			skipped = append(skipped, ln.Name)
			continue
		}
		picks := make([]ModPick, 0, len(ln.Modifiers))
		for _, m := range ln.Modifiers {
			picks = append(picks, ModPick{GroupID: m.GroupID, OptionID: m.OptionID})
		}
		re, err := s.priceLine(item, ln.Qty, picks, "")
		if err != nil {
			skipped = append(skipped, ln.Name)
			continue
		}
		cart.Lines = append(cart.Lines, re)
	}
	if skipped == nil {
		skipped = []string{}
	}
	return cart, skipped, s.saveCart(ctx, cart)
}
