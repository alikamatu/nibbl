package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

const (
	maxBands       = 8
	maxDeliveryKm  = 50.0
	minRoadFactor  = 1.0
	maxRoadFactor  = 2.0
	maxMinOrder    = 100_000_00 // minor units
	maxDeliveryFee = 10_000_00
)

// OnlineBranch is a branch on the Online ordering page: its delivery setup
// and whether it's taking orders now.
type OnlineBranch struct {
	ID       string               `json:"id"`
	Name     string               `json:"name"`
	Address  string               `json:"address"`
	Location *model.GeoPoint      `json:"location,omitempty"`
	Delivery model.BranchDelivery `json:"delivery"`
	Status   StoreBranch          `json:"status"`
}

// OnlineSettingsView is the Online ordering page in the dashboard.
type OnlineSettingsView struct {
	Settings model.OnlineOrdering `json:"settings"`
	Link     string               `json:"link"`
	// DeliveryAllowed is whether the plan includes delivery (Growth and Pro).
	DeliveryAllowed bool   `json:"deliveryAllowed"`
	Plan            string `json:"plan"`
	Currency        string `json:"currency"`
	// HasPayouts is whether card and mobile money payments settle to the restaurant.
	HasPayouts    bool           `json:"hasPayouts"`
	HasHours      bool           `json:"hasHours"`
	AddressSearch bool           `json:"addressSearch"`
	Branches      []OnlineBranch `json:"branches"`
}

// OnlineSettings returns the restaurant's online ordering settings.
func (s *Service) OnlineSettings(ctx context.Context, actor Actor) (OnlineSettingsView, error) {
	if err := actor.Need(rbac.OnlineView); err != nil {
		return OnlineSettingsView{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return OnlineSettingsView{}, err
	}
	rest.Normalize()
	out := OnlineSettingsView{
		Settings: rest.Online, Link: s.Cfg.AppBaseURL + "/order/" + rest.Slug,
		DeliveryAllowed: model.PlanAtLeast(rest.Plan, model.PlanGrowth), Plan: rest.Plan, Currency: rest.Currency,
		HasPayouts: rest.PaystackSubaccountCode != "", HasHours: len(rest.Hours) > 0,
		AddressSearch: s.Geo != nil, Branches: []OnlineBranch{},
	}
	if out.Settings.PrepMinutes == 0 {
		out.Settings.PrepMinutes = defaultPrepMinutes
	}
	out.Settings.RoadFactor = roadFactor(rest)
	branches, _ := listAll[model.Branch](ctx, s.c("branches"), bson.M{"restaurantId": rest.ID})
	for _, br := range branches {
		if b := actor.Branch(primitive.NilObjectID); !b.IsZero() && br.ID != b {
			continue
		}
		br.Normalize()
		status := s.branchAcceptance(ctx, rest, br)
		status.Slots = nil
		out.HasHours = out.HasHours || len(br.Hours) > 0
		out.Branches = append(out.Branches, OnlineBranch{
			ID: br.ID.Hex(), Name: br.Name, Address: br.Address, Location: br.Location, Delivery: br.Delivery, Status: status,
		})
	}
	return out, nil
}

// SaveOnlineSettings changes how online ordering works. Pausing is separate
// (see PauseOnline) so whoever runs service can pause without settings access.
func (s *Service) SaveOnlineSettings(ctx context.Context, actor Actor, in model.OnlineOrdering) (OnlineSettingsView, error) {
	if err := actor.Need(rbac.OnlineUpdate); err != nil {
		return OnlineSettingsView{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return OnlineSettingsView{}, err
	}
	if in.RoadFactor == 0 {
		in.RoadFactor = roadFactor(rest)
	}
	switch {
	case in.PrepMinutes < 5 || in.PrepMinutes > 180:
		return OnlineSettingsView{}, E(400, "Set a prep time between 5 and 180 minutes.")
	case in.MinOrder < 0 || in.MinOrder > maxMinOrder:
		return OnlineSettingsView{}, E(400, "That minimum order doesn't look right.")
	case in.MaxActiveOrders < 0 || in.MaxActiveOrders > 500:
		return OnlineSettingsView{}, E(400, "Set the kitchen limit between 0 (no limit) and 500 orders.")
	case in.RoadFactor < minRoadFactor || in.RoadFactor > maxRoadFactor:
		return OnlineSettingsView{}, E(400, "Set the road factor between 1.0 and 2.0. 1.3 suits most towns.")
	case in.Enabled && !in.Pickup && !in.Delivery:
		return OnlineSettingsView{}, E(400, "Turn on pickup, delivery or both, or switch online ordering off.")
	}
	instructions, ok := clip(in.Instructions, 300)
	if !ok {
		return OnlineSettingsView{}, E(400, "Keep the instructions under 300 characters.")
	}
	if in.Delivery && !model.PlanAtLeast(rest.Plan, model.PlanGrowth) {
		return OnlineSettingsView{}, planLimitErr("Delivery is included on Growth and Pro. Upgrade in Settings → Billing, or offer pickup.")
	}
	if in.Delivery {
		branches, err := listAll[model.Branch](ctx, s.c("branches"), bson.M{"restaurantId": rest.ID})
		if err != nil {
			return OnlineSettingsView{}, err
		}
		if !deliveryOn(model.Restaurant{Plan: rest.Plan, Online: model.OnlineOrdering{Delivery: true}}, branches) {
			return OnlineSettingsView{}, E(400, "Set a location and delivery fees for at least one branch below before turning delivery on.")
		}
	}
	now := s.now()
	before := rest.Online
	next := model.OnlineOrdering{
		Enabled: in.Enabled, Pickup: in.Pickup, Delivery: in.Delivery, PrepMinutes: in.PrepMinutes,
		MinOrder: in.MinOrder, MaxActiveOrders: in.MaxActiveOrders, AllowLater: in.AllowLater,
		Instructions: instructions, RoadFactor: math.Round(in.RoadFactor*100) / 100, UpdatedAt: &now,
		// Pausing is kept as it is.
		Paused: before.Paused, PausedUntil: before.PausedUntil,
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": bson.M{"online": next}}); err != nil {
		return OnlineSettingsView{}, err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	s.audit(ctx, actor, "online.updated", "restaurant", rest.ID.Hex(), rest.Name,
		bson.M{"enabled": before.Enabled, "pickup": before.Pickup, "delivery": before.Delivery},
		bson.M{"enabled": next.Enabled, "pickup": next.Pickup, "delivery": next.Delivery})
	return s.OnlineSettings(ctx, actor)
}

// BranchDeliveryInput is a branch's pin and delivery fees.
type BranchDeliveryInput struct {
	Location *model.GeoPoint      `json:"location"`
	Delivery model.BranchDelivery `json:"delivery"`
}

// SaveBranchDelivery sets where a branch is and how far it delivers.
// Fee bands must grow in distance; the last one is the delivery limit.
func (s *Service) SaveBranchDelivery(ctx context.Context, actor Actor, branchID primitive.ObjectID, in BranchDeliveryInput) (OnlineSettingsView, error) {
	if err := actor.Need(rbac.OnlineUpdate); err != nil {
		return OnlineSettingsView{}, err
	}
	var br model.Branch
	err := s.c("branches").FindOne(ctx, actor.scopedBranch(branchID)).Decode(&br)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return OnlineSettingsView{}, E(404, "We couldn't find that branch.")
	}
	if err != nil {
		return OnlineSettingsView{}, err
	}
	if in.Location != nil && !in.Location.Valid() {
		return OnlineSettingsView{}, E(400, "That location doesn't look right. Search for the branch again, or move the pin.")
	}
	if in.Location != nil {
		in.Location.Lat = math.Round(in.Location.Lat*1e6) / 1e6
		in.Location.Lng = math.Round(in.Location.Lng*1e6) / 1e6
	}
	bands := in.Delivery.Bands
	if len(bands) > maxBands {
		return OnlineSettingsView{}, E(400, fmt.Sprintf("Use up to %d fee steps.", maxBands))
	}
	prev := 0.0
	for i := range bands {
		b := &bands[i]
		b.UpToKm = math.Round(b.UpToKm*10) / 10
		switch {
		case b.UpToKm <= prev:
			return OnlineSettingsView{}, E(400, fmt.Sprintf("Fee step %d must reach further than the one before it.", i+1))
		case b.UpToKm > maxDeliveryKm:
			return OnlineSettingsView{}, E(400, fmt.Sprintf("Deliveries can go up to %.0f km.", maxDeliveryKm))
		case b.Fee < 0 || b.Fee > maxDeliveryFee:
			return OnlineSettingsView{}, E(400, fmt.Sprintf("The fee for fee step %d doesn't look right.", i+1))
		case b.MinOrder < 0 || b.MinOrder > maxMinOrder:
			return OnlineSettingsView{}, E(400, fmt.Sprintf("The minimum order for fee step %d doesn't look right.", i+1))
		case b.EtaMinutes != 0 && (b.EtaMinutes < 5 || b.EtaMinutes > 240):
			return OnlineSettingsView{}, E(400, fmt.Sprintf("Set the ride time for fee step %d between 5 and 240 minutes, or leave it empty to estimate.", i+1))
		}
		prev = b.UpToKm
	}
	if in.Delivery.Enabled && (in.Location == nil || len(bands) == 0) {
		return OnlineSettingsView{}, E(400, "Set the branch location and at least one fee step to deliver from it.")
	}
	if in.Delivery.Enabled && !model.PlanAtLeast(s.planOf(ctx, actor.RestaurantID), model.PlanGrowth) {
		return OnlineSettingsView{}, planLimitErr("Delivery is included on Growth and Pro. Upgrade in Settings → Billing.")
	}
	set := bson.M{"delivery": model.BranchDelivery{Enabled: in.Delivery.Enabled, Bands: bands}}
	update := bson.M{"$set": set}
	if in.Location != nil {
		set["location"] = in.Location
	} else {
		update["$unset"] = bson.M{"location": ""}
	}
	if _, err := s.c("branches").UpdateByID(ctx, br.ID, update); err != nil {
		return OnlineSettingsView{}, err
	}
	s.invalidateBranch(ctx, br.ID)
	s.audit(ctx, actor, "branch.delivery_updated", "branch", br.ID.Hex(), br.Name,
		bson.M{"enabled": br.Delivery.Enabled, "bands": len(br.Delivery.Bands), "located": br.Location.Valid()},
		bson.M{"enabled": in.Delivery.Enabled, "bands": len(bands), "located": in.Location != nil})
	return s.OnlineSettings(ctx, actor)
}

func (s *Service) planOf(ctx context.Context, restID primitive.ObjectID) string {
	rest, err := s.restaurant(ctx, restID)
	if err != nil {
		return model.PlanStarter
	}
	return rest.Plan
}

// scopedBranch finds a branch in the actor's restaurant; branch-bound staff
// can only reach their own.
func (a Actor) scopedBranch(id primitive.ObjectID) bson.M {
	filter := bson.M{"_id": id, "restaurantId": a.RestaurantID}
	if b := a.Branch(primitive.NilObjectID); !b.IsZero() && b != id {
		filter["_id"] = primitive.NilObjectID // matches nothing
	}
	return filter
}

// PauseOnline stops or restarts new online orders. minutes > 0 restarts
// them by itself after that long; 0 pauses until someone resumes.
func (s *Service) PauseOnline(ctx context.Context, actor Actor, paused bool, minutes int) (OnlineSettingsView, error) {
	if err := actor.Need(rbac.OnlinePause); err != nil {
		return OnlineSettingsView{}, err
	}
	if minutes < 0 || minutes > 24*60 {
		return OnlineSettingsView{}, E(400, "Pause for up to 24 hours, or until you resume.")
	}
	set := bson.M{"online.paused": paused}
	update := bson.M{"$set": set}
	if paused && minutes > 0 {
		set["online.pausedUntil"] = s.now().Add(time.Duration(minutes) * time.Minute)
	} else {
		update["$unset"] = bson.M{"online.pausedUntil": ""}
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, actor.RestaurantID, update); err != nil {
		return OnlineSettingsView{}, err
	}
	s.invalidateRestaurant(ctx, actor.RestaurantID)
	action := "online.resumed"
	if paused {
		action = "online.paused"
	}
	s.audit(ctx, actor, action, "restaurant", actor.RestaurantID.Hex(), "Online ordering", nil, bson.M{"minutes": minutes})
	if actor.Can(rbac.OnlineView) {
		return s.OnlineSettings(ctx, actor)
	}
	return OnlineSettingsView{}, nil
}
