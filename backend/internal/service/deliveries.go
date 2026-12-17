package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Deliveries are carried by the restaurant's own riders. A dispatcher
// (deliveries.dispatch) assigns them; a rider (deliveries.deliver) sees what
// is theirs, or ready and unassigned, picks it up and marks it delivered.

// Rider is a team member who can take deliveries.
type Rider struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	BranchID string `json:"branchId,omitempty"`
	// Active is how many deliveries they have out or assigned now.
	Active int `json:"active"`
}

// ListDeliveries returns delivery orders still on their way, plus the last
// twelve hours of finished ones. Riders without dispatch see only theirs
// and the ones ready for anyone to take.
func (s *Service) ListDeliveries(ctx context.Context, actor Actor) ([]model.Order, error) {
	if err := actor.Need(rbac.DeliveriesView); err != nil {
		return nil, err
	}
	filter := bson.M{
		"restaurantId": actor.RestaurantID, "type": model.OrderTypeDelivery,
		"$or": []bson.M{
			{"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady, model.OrderOutForDelivery}}},
			{"status": model.OrderServed, "updatedAt": bson.M{"$gte": s.now().Add(-12 * time.Hour)}},
		},
	}
	if b := actor.Branch(primitive.NilObjectID); !b.IsZero() {
		filter["branchId"] = b
	}
	if !actor.Can(rbac.DeliveriesDispatch) {
		filter["$and"] = []bson.M{{"$or": []bson.M{
			{"fulfilment.riderId": actor.StaffID},
			{"status": model.OrderReady, "fulfilment.riderId": bson.M{"$exists": false}},
		}}}
	}
	orders, err := listAll[model.Order](ctx, s.c("orders"), filter,
		options.Find().SetSort(bson.D{{Key: "fulfilment.readyBy", Value: 1}}).SetLimit(200))
	for i := range orders {
		orders[i].Normalize()
	}
	return orders, err
}

// ListRiders returns active team members who can take deliveries.
func (s *Service) ListRiders(ctx context.Context, actor Actor) ([]Rider, error) {
	if err := actor.Need(rbac.DeliveriesDispatch); err != nil {
		return nil, err
	}
	filter := bson.M{"restaurantId": actor.RestaurantID, "active": true, "invitePending": bson.M{"$ne": true}}
	if b := actor.Branch(primitive.NilObjectID); !b.IsZero() {
		filter["$or"] = []bson.M{{"branchId": b}, {"branchId": bson.M{"$exists": false}}}
	}
	staff, err := listAll[model.Staff](ctx, s.c("staff"), filter, options.Find().SetSort(bson.D{{Key: "name", Value: 1}}))
	if err != nil {
		return nil, err
	}
	busy := map[primitive.ObjectID]int{}
	cur, err := s.c("orders").Aggregate(ctx, mongo.Pipeline{
		{{Key: "$match", Value: bson.M{"restaurantId": actor.RestaurantID, "type": model.OrderTypeDelivery,
			"status":             bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady, model.OrderOutForDelivery}},
			"fulfilment.riderId": bson.M{"$exists": true}}}},
		{{Key: "$group", Value: bson.M{"_id": "$fulfilment.riderId", "n": bson.M{"$sum": 1}}}},
	})
	if err == nil {
		for cur.Next(ctx) {
			var row struct {
				ID primitive.ObjectID `bson:"_id"`
				N  int                `bson:"n"`
			}
			if cur.Decode(&row) == nil {
				busy[row.ID] = row.N
			}
		}
		cur.Close(ctx)
	}
	out := []Rider{}
	for _, st := range staff {
		perms, err := s.PermissionsFor(ctx, st)
		if err != nil || !perms.Has(rbac.DeliveriesDeliver) || st.Role == rbac.KeyOwner {
			continue
		}
		r := Rider{ID: st.ID.Hex(), Name: st.Name, Active: busy[st.ID]}
		if !st.BranchID.IsZero() {
			r.BranchID = st.BranchID.Hex()
		}
		out = append(out, r)
	}
	return out, nil
}

// deliveryOrder loads a delivery order in the actor's restaurant and branch.
func (s *Service) deliveryOrder(ctx context.Context, actor Actor, id primitive.ObjectID) (model.Order, error) {
	var o model.Order
	err := s.c("orders").FindOne(ctx, actor.scoped(bson.M{"_id": id})).Decode(&o)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return o, E(404, "We couldn't find that delivery.")
	}
	if err != nil {
		return o, err
	}
	if o.OrderType() != model.OrderTypeDelivery || o.Fulfilment == nil {
		return o, E(409, "That order isn't a delivery.")
	}
	o.Normalize()
	return o, nil
}

// AssignRider gives a delivery to a rider, or takes it back with an empty riderID.
func (s *Service) AssignRider(ctx context.Context, actor Actor, orderID primitive.ObjectID, riderID string) (model.Order, error) {
	if err := actor.Need(rbac.DeliveriesDispatch); err != nil {
		return model.Order{}, err
	}
	o, err := s.deliveryOrder(ctx, actor, orderID)
	if err != nil {
		return o, err
	}
	switch o.Status {
	case model.OrderNew, model.OrderPreparing, model.OrderReady:
	case model.OrderOutForDelivery:
		return o, E(409, "This delivery is already on its way.")
	default:
		return o, E(409, "This delivery is finished.")
	}
	now := s.now()
	filter := bson.M{"_id": o.ID, "status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady}}}
	var update bson.M
	if strings.TrimSpace(riderID) == "" {
		update = bson.M{"$unset": bson.M{"fulfilment.riderId": "", "fulfilment.riderName": "", "fulfilment.assignedAt": ""}, "$set": bson.M{"updatedAt": now}}
	} else {
		rid, err := primitive.ObjectIDFromHex(riderID)
		if err != nil {
			return o, E(400, "Choose a rider.")
		}
		var st model.Staff
		if err := s.c("staff").FindOne(ctx, bson.M{"_id": rid, "restaurantId": actor.RestaurantID, "active": true}).Decode(&st); err != nil {
			return o, E(404, "We couldn't find that rider.")
		}
		perms, err := s.PermissionsFor(ctx, st)
		if err != nil {
			return o, err
		}
		if !perms.Has(rbac.DeliveriesDeliver) {
			return o, E(400, fmt.Sprintf("%s's role can't take deliveries. Give them the Rider role first.", st.Name))
		}
		if !st.BranchID.IsZero() && st.BranchID != o.BranchID {
			return o, E(400, fmt.Sprintf("%s works at another branch.", st.Name))
		}
		update = bson.M{"$set": bson.M{"fulfilment.riderId": st.ID, "fulfilment.riderName": st.Name, "fulfilment.assignedAt": now, "updatedAt": now}}
	}
	if err := s.c("orders").FindOneAndUpdate(ctx, filter, update, returnAfter()).Decode(&o); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return o, E(409, "This delivery just changed. Reload and try again.")
		}
		return o, err
	}
	o.Normalize()
	s.emit(o.RestaurantID, o.TableID, "orders.changed", o)
	return o, nil
}

// PickUpDelivery sends a ready delivery out with the rider taking it. An
// unassigned delivery goes to whoever picks it up.
func (s *Service) PickUpDelivery(ctx context.Context, actor Actor, orderID primitive.ObjectID) (model.Order, error) {
	if err := actor.Need(rbac.DeliveriesDeliver); err != nil {
		return model.Order{}, err
	}
	o, err := s.deliveryOrder(ctx, actor, orderID)
	if err != nil {
		return o, err
	}
	if o.Status != model.OrderReady {
		if o.Status == model.OrderOutForDelivery {
			return o, E(409, "This delivery is already on its way.")
		}
		return o, E(409, "This order isn't ready yet. Wait for the kitchen.")
	}
	rider := o.Fulfilment.RiderID
	if !rider.IsZero() && rider != actor.StaffID && !actor.Can(rbac.DeliveriesDispatch) {
		return o, E(403, fmt.Sprintf("This delivery is assigned to %s.", o.Fulfilment.RiderName))
	}
	now := s.now()
	set := bson.M{"status": model.OrderOutForDelivery, "fulfilment.outAt": now, "updatedAt": now}
	if rider.IsZero() {
		me, err := s.staffByID(ctx, actor.StaffID)
		if err != nil {
			return o, err
		}
		set["fulfilment.riderId"], set["fulfilment.riderName"], set["fulfilment.assignedAt"] = me.ID, me.Name, now
	}
	filter := bson.M{"_id": o.ID, "status": model.OrderReady}
	if err := s.c("orders").FindOneAndUpdate(ctx, filter, bson.M{"$set": set}, returnAfter()).Decode(&o); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return o, E(409, "Someone else just took this delivery.")
		}
		return o, err
	}
	o.Normalize()
	s.emit(o.RestaurantID, o.TableID, "orders.changed", o)
	s.notifyOnItsWay(ctx, o)
	return o, nil
}

// CompleteDelivery marks a delivery handed over.
func (s *Service) CompleteDelivery(ctx context.Context, actor Actor, orderID primitive.ObjectID) (model.Order, error) {
	if err := actor.Need(rbac.DeliveriesDeliver); err != nil {
		return model.Order{}, err
	}
	o, err := s.deliveryOrder(ctx, actor, orderID)
	if err != nil {
		return o, err
	}
	if o.Status != model.OrderOutForDelivery {
		return o, E(409, "Only a delivery that's on its way can be marked delivered.")
	}
	if o.Fulfilment.RiderID != actor.StaffID && !actor.Can(rbac.DeliveriesDispatch) {
		return o, E(403, fmt.Sprintf("This delivery is with %s.", o.Fulfilment.RiderName))
	}
	now := s.now()
	err = s.c("orders").FindOneAndUpdate(ctx, bson.M{"_id": o.ID, "status": model.OrderOutForDelivery},
		bson.M{"$set": bson.M{"status": model.OrderServed, "fulfilment.completedAt": now, "updatedAt": now}}, returnAfter()).Decode(&o)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return o, E(409, "This delivery just changed. Reload and try again.")
		}
		return o, err
	}
	o.Normalize()
	s.emit(o.RestaurantID, o.TableID, "orders.changed", o)
	return o, nil
}

// notifyOnItsWay tells the customer their delivery has left.
func (s *Service) notifyOnItsWay(ctx context.Context, o model.Order) {
	if o.Fulfilment == nil || o.Fulfilment.Phone == "" {
		return
	}
	rest, err := s.restaurant(ctx, o.RestaurantID)
	if err != nil {
		return
	}
	name := strings.TrimSpace(o.GuestName)
	if name == "" {
		name = "there"
	}
	body := fmt.Sprintf("Hi %s, your %s order %s is on its way with %s.", name, rest.Name, o.Number, firstNonBlank(o.Fulfilment.RiderName, "our rider"))
	_, _ = s.consumeMessageAllowance(ctx, &rest, 1, false)
	if err := s.deliverRich(ctx, model.Message{
		RestaurantID: rest.ID, GuestProfileID: o.GuestProfileID, OrderID: o.ID,
		Channel: s.preferredPhoneChannel(), To: o.Fulfilment.Phone, Body: body, Kind: "order_on_its_way",
	}, &messaging.Template{Name: s.Cfg.WhatsAppTplOrderReady, Language: s.Cfg.WhatsAppTemplateLang,
		Parameters: []string{name, o.Number, rest.Name}}); err != nil {
		log.Printf("on its way notice (%s): %v", o.ID.Hex(), err)
	}
}
