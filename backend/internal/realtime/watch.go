package realtime

import (
	"context"
	"log"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Watch tails orders, carts and waiter calls and publishes them on the hub.
// Enable this when more than one API process is running. The writer then
// skips its own in-process publish so each event is delivered once per process.
func Watch(ctx context.Context, database *mongo.Database, hub *Hub) {
	go watch(ctx, database.Collection("orders"), hub, "orders.changed")
	go watch(ctx, database.Collection("carts"), hub, "cart.updated")
	go watch(ctx, database.Collection("waiter_calls"), hub, "calls.changed")
}

func watch(ctx context.Context, coll *mongo.Collection, hub *Hub, eventType string) {
	stream, err := coll.Watch(ctx, mongo.Pipeline{}, options.ChangeStream().SetFullDocument(options.UpdateLookup))
	if err != nil {
		log.Printf("change stream %s: %v", coll.Name(), err)
		return
	}
	defer stream.Close(ctx)
	for stream.Next(ctx) {
		var ev struct {
			FullDocument bson.Raw `bson:"fullDocument"`
		}
		if err := stream.Decode(&ev); err != nil || len(ev.FullDocument) == 0 {
			continue
		}
		var doc struct {
			RestaurantID primitive.ObjectID `bson:"restaurantId"`
			TableID      primitive.ObjectID `bson:"tableId"`
		}
		if err := bson.Unmarshal(ev.FullDocument, &doc); err != nil {
			continue
		}
		var payload map[string]any
		_ = bson.Unmarshal(ev.FullDocument, &payload)
		hub.Publish(doc.RestaurantID.Hex(), doc.TableID.Hex(), Event{Type: eventType, Data: payload})
	}
}
