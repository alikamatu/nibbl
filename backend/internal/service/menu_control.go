package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

type NextScheduleInfo struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	StartsAt string `json:"startsAt"` // human readable, e.g. "11:00 AM" or "Tomorrow at 7:00 AM"
}

type MenuScheduleEval struct {
	Active       []model.MenuSchedule `json:"active"`
	ActiveIDs    map[string]bool      `json:"-"`
	ServingLabel string               `json:"servingLabel"`
	Next         *NextScheduleInfo    `json:"next,omitempty"`
	Timezone     string               `json:"timezone"`
}

func formatClock12h(min int) string {
	m := ((min % (24 * 60)) + (24 * 60)) % (24 * 60)
	h := m / 60
	mm := m % 60
	ampm := "AM"
	if h >= 12 {
		ampm = "PM"
	}
	h12 := h % 12
	if h12 == 0 {
		h12 = 12
	}
	if mm == 0 {
		return fmt.Sprintf("%d %s", h12, ampm)
	}
	return fmt.Sprintf("%d:%02d %s", h12, mm, ampm)
}

func weekdayAllowed(days []int, wd int) bool {
	if len(days) == 0 {
		return true
	}
	for _, d := range days {
		if d == wd {
			return true
		}
	}
	return false
}

// ScheduleActiveAt checks whether sc is currently serving at now in loc.
// Supports both normal windows (StartMin < EndMin) and overnight windows (EndMin < StartMin).
func ScheduleActiveAt(sc model.MenuSchedule, loc *time.Location, now time.Time) bool {
	if !sc.Active {
		return false
	}
	lt := now.In(loc)
	curMin := lt.Hour()*60 + lt.Minute()
	curWD := int(lt.Weekday())

	if sc.StartMin == sc.EndMin {
		return weekdayAllowed(sc.Days, curWD)
	}
	if sc.StartMin < sc.EndMin {
		return weekdayAllowed(sc.Days, curWD) && curMin >= sc.StartMin && curMin < sc.EndMin
	}
	// Overnight wrap (e.g. 20:00 -> 02:00):
	// Evening segment belongs to today's weekday; post-midnight segment belongs to yesterday's weekday.
	if curMin >= sc.StartMin {
		return weekdayAllowed(sc.Days, curWD)
	}
	if curMin < sc.EndMin {
		prevWD := (curWD + 6) % 7
		return weekdayAllowed(sc.Days, prevWD)
	}
	return false
}

// EvaluateMenuSchedules computes which schedules are active right now in the restaurant's local
// timezone, a human-friendly "Serving Lunch · until 4 PM" label, and the next upcoming schedule.
func EvaluateMenuSchedules(rest model.Restaurant, now time.Time) MenuScheduleEval {
	loc := locOf(rest.Timezone)
	lt := now.In(loc)
	curMin := lt.Hour()*60 + lt.Minute()
	curWD := int(lt.Weekday())

	out := MenuScheduleEval{
		Active:    []model.MenuSchedule{},
		ActiveIDs: map[string]bool{},
		Timezone:  loc.String(),
	}

	var enabled []model.MenuSchedule
	for _, sc := range rest.MenuSchedules {
		if !sc.Active {
			continue
		}
		enabled = append(enabled, sc)
		if ScheduleActiveAt(sc, loc, now) {
			out.Active = append(out.Active, sc)
			out.ActiveIDs[sc.ID] = true
		}
	}

	if len(out.Active) == 1 {
		sc := out.Active[0]
		out.ServingLabel = fmt.Sprintf("Serving %s · until %s", sc.Name, formatClock12h(sc.EndMin))
	} else if len(out.Active) > 1 {
		names := make([]string, len(out.Active))
		for i, sc := range out.Active {
			names[i] = sc.Name
		}
		out.ServingLabel = "Serving " + strings.Join(names, " & ")
	}

	// Find the soonest upcoming non-active schedule across the next 7 days.
	bestDelta := 8 * 24 * 60
	var bestNext *NextScheduleInfo
	for _, sc := range enabled {
		if out.ActiveIDs[sc.ID] {
			continue
		}
		for dayOffset := 0; dayOffset <= 7; dayOffset++ {
			wd := (curWD + dayOffset) % 7
			if !weekdayAllowed(sc.Days, wd) {
				continue
			}
			delta := dayOffset*24*60 + sc.StartMin - curMin
			if delta <= 0 {
				continue
			}
			if delta < bestDelta {
				bestDelta = delta
				var label string
				switch dayOffset {
				case 0:
					label = formatClock12h(sc.StartMin)
				case 1:
					label = "tomorrow at " + formatClock12h(sc.StartMin)
				default:
					dayName := time.Weekday(wd).String()
					label = fmt.Sprintf("%s at %s", dayName, formatClock12h(sc.StartMin))
				}
				bestNext = &NextScheduleInfo{
					ID:       sc.ID,
					Name:     sc.Name,
					StartsAt: label,
				}
			}
			break
		}
	}
	out.Next = bestNext
	return out
}

func matchesAnySchedule(ids []string, active map[string]bool) bool {
	if len(ids) == 0 {
		return true // All-day
	}
	for _, id := range ids {
		if active[id] {
			return true
		}
	}
	return false
}

// CategoryVisibleAt returns true when a category is active in the current schedule window.
func CategoryVisibleAt(cat model.Category, activeIDs map[string]bool) bool {
	if !cat.Active {
		return false
	}
	return matchesAnySchedule(cat.ScheduleIDs, activeIDs)
}

// ItemVisibleAt returns true when an item is active in the current schedule window.
// If the item specifies its own ScheduleIDs, those override the category's schedules;
// otherwise it inherits the category's schedules.
func ItemVisibleAt(item model.Item, cat *model.Category, activeIDs map[string]bool) bool {
	if !item.Active {
		return false
	}
	if len(item.ScheduleIDs) > 0 {
		return matchesAnySchedule(item.ScheduleIDs, activeIDs)
	}
	if cat != nil {
		return matchesAnySchedule(cat.ScheduleIDs, activeIDs)
	}
	return true
}

func scheduleNamesFor(rest model.Restaurant, ids []string) string {
	if len(ids) == 0 {
		return ""
	}
	byID := map[string]model.MenuSchedule{}
	for _, sc := range rest.MenuSchedules {
		byID[sc.ID] = sc
	}
	parts := make([]string, 0, len(ids))
	for _, id := range ids {
		if sc, ok := byID[id]; ok {
			parts = append(parts, fmt.Sprintf("%s (%s–%s)", sc.Name, formatClock12h(sc.StartMin), formatClock12h(sc.EndMin)))
		}
	}
	return strings.Join(parts, ", ")
}

// validateItemAvailableNow ensures an item is currently inside its scheduled menu window,
// not sold out, and has enough daily stock for qty.
func (s *Service) validateItemAvailableNow(ctx context.Context, rest model.Restaurant, item model.Item, qty int) error {
	if !item.Active {
		return E(409, item.Name+" is no longer on the menu.")
	}
	eval := EvaluateMenuSchedules(rest, s.now())
	var cat *model.Category
	if !item.CategoryID.IsZero() {
		var c model.Category
		if err := s.c("categories").FindOne(ctx, bson.M{"_id": item.CategoryID, "restaurantId": rest.ID}).Decode(&c); err == nil {
			c.Normalize()
			cat = &c
		}
	}
	if !ItemVisibleAt(item, cat, eval.ActiveIDs) {
		ids := item.ScheduleIDs
		if len(ids) == 0 && cat != nil {
			ids = cat.ScheduleIDs
		}
		when := scheduleNamesFor(rest, ids)
		if when != "" {
			return E(409, fmt.Sprintf("%s is only served during %s — remove it from your order to continue.", item.Name, when))
		}
		return E(409, item.Name+" isn't being served right now — remove it from your order to continue.")
	}
	if item.SoldOut || (item.TrackStock && item.StockRemaining <= 0) {
		return E(409, item.Name+" is sold out for today.")
	}
	if item.TrackStock && qty > item.StockRemaining {
		return E(409, fmt.Sprintf("Only %d left of %s today.", item.StockRemaining, item.Name))
	}
	return nil
}

// deductOrderStock atomically decrements daily stock for all tracked items in lines.
// If any item lacks sufficient stock, earlier decrements in the same order are rolled back cleanly.
func (s *Service) deductOrderStock(ctx context.Context, restID primitive.ObjectID, lines []model.OrderLine) error {
	qtyByItem := map[primitive.ObjectID]int{}
	nameByItem := map[primitive.ObjectID]string{}
	for _, ln := range lines {
		if ln.ItemID.IsZero() || ln.Qty <= 0 {
			continue
		}
		qtyByItem[ln.ItemID] += ln.Qty
		nameByItem[ln.ItemID] = ln.Name
	}
	if len(qtyByItem) == 0 {
		return nil
	}

	// Deterministic order to avoid lock contention.
	ids := make([]primitive.ObjectID, 0, len(qtyByItem))
	for id := range qtyByItem {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i].Hex() < ids[j].Hex() })

	// Load tracked items only.
	tracked := map[primitive.ObjectID]model.Item{}
	cur, err := s.c("items").Find(ctx, bson.M{
		"_id":          bson.M{"$in": ids},
		"restaurantId": restID,
		"trackStock":   true,
	})
	if err != nil {
		return err
	}
	defer cur.Close(ctx)
	for cur.Next(ctx) {
		var it model.Item
		if cur.Decode(&it) == nil {
			tracked[it.ID] = it
		}
	}
	if len(tracked) == 0 {
		return nil
	}

	type deducted struct {
		id  primitive.ObjectID
		qty int
	}
	var done []deducted
	rollback := func() {
		for _, d := range done {
			_, _ = s.c("items").UpdateOne(ctx,
				bson.M{"_id": d.id, "restaurantId": restID, "trackStock": true},
				bson.M{"$inc": bson.M{"stockRemaining": d.qty}, "$set": bson.M{"soldOut": false}},
			)
		}
	}

	changed := false
	for _, id := range ids {
		it, ok := tracked[id]
		if !ok {
			continue
		}
		need := qtyByItem[id]
		res, err := s.c("items").UpdateOne(ctx,
			bson.M{
				"_id":            id,
				"restaurantId":   restID,
				"trackStock":     true,
				"soldOut":        bson.M{"$ne": true},
				"stockRemaining": bson.M{"$gte": need},
			},
			bson.M{"$inc": bson.M{"stockRemaining": -need}},
		)
		if err != nil {
			rollback()
			return err
		}
		if res.ModifiedCount == 0 {
			rollback()
			var fresh model.Item
			_ = s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": restID}).Decode(&fresh)
			name := it.Name
			if name == "" {
				name = nameByItem[id]
			}
			if fresh.StockRemaining <= 0 || fresh.SoldOut {
				return E(409, name+" just sold out for today.")
			}
			return E(409, fmt.Sprintf("Only %d left of %s today.", fresh.StockRemaining, name))
		}
		done = append(done, deducted{id: id, qty: need})
		changed = true

		// Auto-mark sold out the instant remaining stock hits 0.
		_, _ = s.c("items").UpdateOne(ctx,
			bson.M{"_id": id, "restaurantId": restID, "trackStock": true, "stockRemaining": bson.M{"$lte": 0}},
			bson.M{"$set": bson.M{"soldOut": true, "stockRemaining": 0}},
		)
	}

	if changed {
		s.invalidateMenu(ctx, restID)
		s.emit(restID, primitive.NilObjectID, "menu.changed", bson.M{"reason": "stock"})
	}
	return nil
}

// restoreOrderStock returns deducted stock when an unpaid order is cancelled, bringing dishes
// back online automatically if they had hit 0.
func (s *Service) restoreOrderStock(ctx context.Context, restID primitive.ObjectID, lines []model.OrderLine) {
	qtyByItem := map[primitive.ObjectID]int{}
	for _, ln := range lines {
		if ln.ItemID.IsZero() || ln.Qty <= 0 {
			continue
		}
		qtyByItem[ln.ItemID] += ln.Qty
	}
	if len(qtyByItem) == 0 {
		return
	}
	changed := false
	for id, qty := range qtyByItem {
		res, err := s.c("items").UpdateOne(ctx,
			bson.M{"_id": id, "restaurantId": restID, "trackStock": true},
			bson.M{"$inc": bson.M{"stockRemaining": qty}},
		)
		if err == nil && res.ModifiedCount > 0 {
			changed = true
			// Cap at dailyStock if configured and bring back online since stock > 0.
			var it model.Item
			if s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": restID}).Decode(&it) == nil {
				rem := it.StockRemaining
				if it.DailyStock > 0 && rem > it.DailyStock {
					rem = it.DailyStock
				}
				if rem > 0 {
					_, _ = s.c("items").UpdateByID(ctx, id, bson.M{
						"$set": bson.M{"stockRemaining": rem, "soldOut": false},
					})
				}
			}
		}
	}
	if changed {
		s.invalidateMenu(ctx, restID)
		s.emit(restID, primitive.NilObjectID, "menu.changed", bson.M{"reason": "stock_restored"})
	}
}

// MaybeResetDailyStock checks if a restaurant's daily stock reset is due in its local timezone.
// Uses an atomic conditional update on stockReset.lastResetDate so it runs exactly once per day
// even across restarts or multiple API instances, resetting ALL tracked items to dailyStock.
func (s *Service) MaybeResetDailyStock(ctx context.Context, rest *model.Restaurant) bool {
	if !rest.StockReset.Enabled {
		return false
	}
	loc := locOf(rest.Timezone)
	lt := s.now().In(loc)
	today := lt.Format("2006-01-02")
	if rest.StockReset.LastResetDate == today {
		return false
	}
	if !weekdayAllowed(rest.StockReset.Days, int(lt.Weekday())) {
		return false
	}
	curMin := lt.Hour()*60 + lt.Minute()
	if curMin < rest.StockReset.TimeMin {
		return false
	}
	// Atomically claim today's reset date so only one worker/request executes the reset.
	res, err := s.c("restaurants").UpdateOne(ctx,
		bson.M{
			"_id":                      rest.ID,
			"stockReset.lastResetDate": bson.M{"$ne": today},
		},
		bson.M{"$set": bson.M{"stockReset.lastResetDate": today}},
	)
	if err != nil || res.ModifiedCount == 0 {
		return false
	}
	rest.StockReset.LastResetDate = today
	s.invalidateRestaurant(ctx, rest.ID)
	_ = s.resetTrackedStockForRestaurant(ctx, rest.ID)
	return true
}

func (s *Service) resetTrackedStockForRestaurant(ctx context.Context, restID primitive.ObjectID) error {
	cur, err := s.c("items").Find(ctx, bson.M{"restaurantId": restID, "trackStock": true})
	if err != nil {
		return err
	}
	defer cur.Close(ctx)
	changed := false
	for cur.Next(ctx) {
		var it model.Item
		if cur.Decode(&it) != nil {
			continue
		}
		target := it.DailyStock
		if target < 0 {
			target = 0
		}
		_, err := s.c("items").UpdateByID(ctx, it.ID, bson.M{
			"$set": bson.M{
				"stockRemaining": target,
				"soldOut":        target <= 0,
			},
		})
		if err == nil {
			changed = true
		}
	}
	if changed {
		s.invalidateMenu(ctx, restID)
		s.emit(restID, primitive.NilObjectID, "menu.changed", bson.M{"reason": "daily_reset"})
	}
	return nil
}

// ProcessDueStockResets scans restaurants with automatic daily stock reset enabled.
func (s *Service) ProcessDueStockResets(ctx context.Context) {
	cur, err := s.c("restaurants").Find(ctx, bson.M{"stockReset.enabled": true})
	if err != nil {
		return
	}
	defer cur.Close(ctx)
	for cur.Next(ctx) {
		var rest model.Restaurant
		if cur.Decode(&rest) == nil {
			rest.Normalize()
			s.MaybeResetDailyStock(ctx, &rest)
		}
	}
}

type MenuControlResponse struct {
	Schedules   []model.MenuSchedule     `json:"schedules"`
	StockReset  model.StockResetSchedule `json:"stockReset"`
	ShowSoldOut bool                     `json:"showSoldOut"`
	Timezone    string                   `json:"timezone"`
	Eval        MenuScheduleEval         `json:"eval"`
}

func (s *Service) GetMenuControl(ctx context.Context, actor Actor) (MenuControlResponse, error) {
	if err := actor.NeedAny(rbac.MenuView, rbac.MenuAvailability); err != nil {
		return MenuControlResponse{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return MenuControlResponse{}, err
	}
	s.MaybeResetDailyStock(ctx, &rest)
	return MenuControlResponse{
		Schedules:   rest.MenuSchedules,
		StockReset:  rest.StockReset,
		ShowSoldOut: rest.ShowSoldOut,
		Timezone:    rest.Timezone,
		Eval:        EvaluateMenuSchedules(rest, s.now()),
	}, nil
}

type MenuControlInput struct {
	Schedules   []model.MenuSchedule     `json:"schedules"`
	StockReset  model.StockResetSchedule `json:"stockReset"`
	ShowSoldOut bool                     `json:"showSoldOut"`
}

func (s *Service) UpdateMenuControl(ctx context.Context, actor Actor, in MenuControlInput) (MenuControlResponse, error) {
	if err := actor.Need(rbac.MenuUpdate); err != nil {
		return MenuControlResponse{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return MenuControlResponse{}, err
	}

	cleaned := make([]model.MenuSchedule, 0, len(in.Schedules))
	seen := map[string]bool{}
	for _, sc := range in.Schedules {
		name := strings.TrimSpace(sc.Name)
		if name == "" {
			return MenuControlResponse{}, E(400, "Give each menu schedule a name.")
		}
		if len([]rune(name)) > 40 {
			return MenuControlResponse{}, E(400, "Keep schedule names under 40 characters.")
		}
		if sc.StartMin < 0 || sc.StartMin >= 24*60 || sc.EndMin < 0 || sc.EndMin > 24*60 {
			return MenuControlResponse{}, E(400, "Choose valid start and end times.")
		}
		id := strings.TrimSpace(sc.ID)
		if id == "" || seen[id] {
			id = primitive.NewObjectID().Hex()
		}
		seen[id] = true
		days := cleanWeekdays(sc.Days)
		cleaned = append(cleaned, model.MenuSchedule{
			ID:       id,
			Name:     name,
			StartMin: sc.StartMin,
			EndMin:   sc.EndMin,
			Days:     days,
			Active:   sc.Active,
		})
	}

	reset := in.StockReset
	if reset.TimeMin < 0 || reset.TimeMin >= 24*60 {
		return MenuControlResponse{}, E(400, "Choose a valid daily stock reset time.")
	}
	reset.Days = cleanWeekdays(reset.Days)
	// Preserve LastResetDate so editing settings doesn't accidentally re-trigger a reset mid-day.
	reset.LastResetDate = rest.StockReset.LastResetDate

	if _, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{
		"$set": bson.M{
			"menuSchedules": cleaned,
			"stockReset":    reset,
			"showSoldOut":   in.ShowSoldOut,
		},
	}); err != nil {
		return MenuControlResponse{}, err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	s.invalidateMenu(ctx, rest.ID)
	s.emit(rest.ID, primitive.NilObjectID, "menu.changed", bson.M{"reason": "schedules"})

	updated, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return MenuControlResponse{}, err
	}
	return MenuControlResponse{
		Schedules:   updated.MenuSchedules,
		StockReset:  updated.StockReset,
		ShowSoldOut: updated.ShowSoldOut,
		Timezone:    updated.Timezone,
		Eval:        EvaluateMenuSchedules(updated, s.now()),
	}, nil
}

func cleanWeekdays(days []int) []int {
	out := make([]int, 0, len(days))
	seen := map[int]bool{}
	for _, d := range days {
		if d >= 0 && d <= 6 && !seen[d] {
			seen[d] = true
			out = append(out, d)
		}
	}
	sort.Ints(out)
	return out
}

type StockPatchInput struct {
	TrackStock     *bool `json:"trackStock,omitempty"`
	DailyStock     *int  `json:"dailyStock,omitempty"`
	StockRemaining *int  `json:"stockRemaining,omitempty"`
	Delta          *int  `json:"delta,omitempty"`
	LowStockAt     *int  `json:"lowStockAt,omitempty"`
}

// AdjustItemStock updates an item's daily stock count or remaining count and auto-syncs soldOut.
func (s *Service) AdjustItemStock(ctx context.Context, actor Actor, itemID primitive.ObjectID, in StockPatchInput) (model.Item, error) {
	if err := actor.NeedAny(rbac.MenuAvailability, rbac.MenuUpdate); err != nil {
		return model.Item{}, err
	}
	var item model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": itemID, "restaurantId": actor.RestaurantID}).Decode(&item)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return item, E(404, "We couldn't find that dish.")
	}
	if err != nil {
		return item, err
	}
	item.Normalize()

	if in.TrackStock != nil {
		item.TrackStock = *in.TrackStock
	}
	if in.DailyStock != nil {
		v := *in.DailyStock
		if v < 0 {
			v = 0
		}
		if v > 10000 {
			v = 10000
		}
		item.DailyStock = v
	}
	if in.StockRemaining != nil {
		v := *in.StockRemaining
		if v < 0 {
			v = 0
		}
		if v > 10000 {
			v = 10000
		}
		item.StockRemaining = v
	} else if in.Delta != nil {
		v := item.StockRemaining + *in.Delta
		if v < 0 {
			v = 0
		}
		if v > 10000 {
			v = 10000
		}
		item.StockRemaining = v
	}
	if in.LowStockAt != nil {
		v := *in.LowStockAt
		if v < 0 {
			v = 0
		}
		item.LowStockAt = v
	}
	if item.TrackStock {
		if item.LowStockAt <= 0 {
			item.LowStockAt = 3
		}
		item.SoldOut = item.StockRemaining <= 0
	}

	if _, err := s.c("items").UpdateByID(ctx, item.ID, bson.M{
		"$set": bson.M{
			"trackStock":     item.TrackStock,
			"dailyStock":     item.DailyStock,
			"stockRemaining": item.StockRemaining,
			"lowStockAt":     item.LowStockAt,
			"soldOut":        item.SoldOut,
		},
	}); err != nil {
		return item, err
	}
	s.invalidateMenu(ctx, actor.RestaurantID)
	s.emit(actor.RestaurantID, primitive.NilObjectID, "menu.changed", bson.M{"itemId": item.ID.Hex(), "stock": item.StockRemaining})
	return item, nil
}

// ResetAllStockNow lets staff immediately reset all tracked dishes to their daily stock count.
func (s *Service) ResetAllStockNow(ctx context.Context, actor Actor) (int, error) {
	if err := actor.NeedAny(rbac.MenuAvailability, rbac.MenuUpdate); err != nil {
		return 0, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return 0, err
	}
	n, _ := s.c("items").CountDocuments(ctx, bson.M{"restaurantId": rest.ID, "trackStock": true})
	if err := s.resetTrackedStockForRestaurant(ctx, rest.ID); err != nil {
		return 0, err
	}
	return int(n), nil
}
