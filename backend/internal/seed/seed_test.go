package seed

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/db"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/service"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func TestSeedAnalyticsMatch(t *testing.T) {
	uri := os.Getenv("MONGO_URI")
	if uri == "" {
		uri = "mongodb://127.0.0.1:27017/?replicaSet=rs0"
	}
	ctx := context.Background()
	client, err := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if err != nil {
		t.Fatal(err)
	}
	database := client.Database("nibbl_seed_" + primitive.NewObjectID().Hex())
	t.Cleanup(func() {
		_ = database.Drop(context.Background())
		_ = client.Disconnect(context.Background())
	})
	if err := db.EnsureIndexes(ctx, database); err != nil {
		t.Fatal(err)
	}
	cfg := config.Config{MongoURI: uri, AppBaseURL: "http://localhost:3000", APIPublicURL: "http://localhost:8080"}
	summary, err := Run(ctx, database, cfg)
	if err != nil {
		t.Fatal(err)
	}
	if summary.ReceiptNumber != "NBL-000482" || summary.CouponCode != "AMA-7K4Q" {
		t.Fatalf("summary %+v", summary)
	}
	var rest model.Restaurant
	if err := database.Collection("restaurants").FindOne(ctx, bson.M{"slug": "olive-and-oak"}).Decode(&rest); err != nil {
		t.Fatal(err)
	}
	svc := &service.Service{DB: database, Cfg: cfg}
	now := time.Now().UTC()
	report, err := svc.AnalyticsReport(ctx, service.Actor{RestaurantID: rest.ID, Role: model.RoleOwner}, now.Add(-30*24*time.Hour), now.Add(time.Second), primitive.NilObjectID)
	if err != nil {
		t.Fatal(err)
	}
	if report.GuestsWithOrders != 4 || report.ReturningGuests != 2 || report.ReturnRate != 0.5 {
		t.Fatalf("return rate guests=%d returning=%d rate=%v", report.GuestsWithOrders, report.ReturningGuests, report.ReturnRate)
	}
	if report.CouponIssued != 4 || report.CouponRedeemed != 2 || report.CouponRedemptionRate != 0.5 {
		t.Fatalf("coupons issued=%d redeemed=%d rate=%v", report.CouponIssued, report.CouponRedeemed, report.CouponRedemptionRate)
	}
	if len(report.PeakHours) != 24 {
		t.Fatalf("peak hours %d", len(report.PeakHours))
	}
	maxN := 0
	for _, h := range report.PeakHours {
		if h.Orders > maxN {
			maxN = h.Orders
		}
	}
	if maxN == 0 || report.PeakHours[19].Orders == 0 {
		t.Fatalf("peak chart has no data: hour19=%d max=%d", report.PeakHours[19].Orders, maxN)
	}
	if report.OrderCount == 0 || report.AverageOrderValue <= 0 {
		t.Fatal("aov empty")
	}
	var rec model.Receipt
	if err := database.Collection("receipts").FindOne(ctx, bson.M{"number": "NBL-000482"}).Decode(&rec); err != nil {
		t.Fatal(err)
	}
	if rec.Subtotal != 1950 || rec.Discount != 200 || rec.ServiceCharge != 175 || rec.Tax != 123 || rec.Total != 2048 {
		t.Fatalf("showcase receipt %+v", rec)
	}
	// Independent recount.
	cur, err := database.Collection("orders").Find(ctx, bson.M{
		"restaurantId": rest.ID, "paymentStatus": model.PayPaid,
		"createdAt": bson.M{"$gte": report.From, "$lt": report.To},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer cur.Close(ctx)
	visits := map[primitive.ObjectID]int{}
	var revenue int64
	n := 0
	hours := [24]int{}
	for cur.Next(ctx) {
		var o model.Order
		if err := cur.Decode(&o); err != nil {
			t.Fatal(err)
		}
		n++
		revenue += o.Total
		hours[o.CreatedAt.UTC().Hour()]++
		if !o.GuestProfileID.IsZero() {
			visits[o.GuestProfileID]++
		}
	}
	ret := 0
	for _, c := range visits {
		if c >= 2 {
			ret++
		}
	}
	if n != report.OrderCount || revenue != report.Revenue || ret != 2 || len(visits) != 4 {
		t.Fatalf("independent n=%d/%d rev=%d/%d ret=%d guests=%d", n, report.OrderCount, revenue, report.Revenue, ret, len(visits))
	}
	for h, c := range hours {
		if report.PeakHours[h].Orders != c {
			t.Fatalf("hour %d api=%d raw=%d", h, report.PeakHours[h].Orders, c)
		}
	}
}
