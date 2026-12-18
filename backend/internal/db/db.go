package db

import (
	"context"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func Connect(ctx context.Context, uri string) (*mongo.Client, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	client, err := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if err != nil {
		return nil, err
	}
	if err := client.Ping(ctx, nil); err != nil {
		return nil, err
	}
	return client, nil
}

func EnsureIndexes(ctx context.Context, database *mongo.Database) error {
	type spec struct {
		coll string
		idx  []mongo.IndexModel
	}
	uniq := func() *options.IndexOptions { return options.Index().SetUnique(true) }
	phonePartial := options.Index().SetUnique(true).SetPartialFilterExpression(bson.M{"phone": bson.M{"$gt": ""}})
	emailPartial := options.Index().SetUnique(true).SetPartialFilterExpression(bson.M{"email": bson.M{"$gt": ""}})
	specs := []spec{
		{"restaurants", []mongo.IndexModel{
			{Keys: bson.D{{Key: "slug", Value: 1}}, Options: uniq()},
			// Receipt numbers start with this, so it must never repeat.
			{Keys: bson.D{{Key: "receiptPrefix", Value: 1}}, Options: options.Index().SetUnique(true).
				SetPartialFilterExpression(bson.M{"receiptPrefix": bson.M{"$exists": true}})},
		}},
		{"staff", []mongo.IndexModel{{Keys: bson.D{{Key: "email", Value: 1}}, Options: uniq()}}},
		{"branches", []mongo.IndexModel{{Keys: bson.D{{Key: "restaurantId", Value: 1}}}}},
		{"tables", []mongo.IndexModel{
			{Keys: bson.D{{Key: "token", Value: 1}}, Options: uniq()},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "branchId", Value: 1}}},
		}},
		{"categories", []mongo.IndexModel{{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "sort", Value: 1}}}}},
		{"items", []mongo.IndexModel{{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "categoryId", Value: 1}}}}},
		{"carts", []mongo.IndexModel{{Keys: bson.D{{Key: "tableId", Value: 1}}, Options: uniq()}}},
		{"orders", []mongo.IndexModel{
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "createdAt", Value: -1}}},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "status", Value: 1}}},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "tableId", Value: 1}, {Key: "createdAt", Value: -1}}},
			{Keys: bson.D{{Key: "guestProfileId", Value: 1}, {Key: "paidAt", Value: -1}}},
			// Deliveries board and unpaid online orders that expire.
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "type", Value: 1}, {Key: "status", Value: 1}}},
			{Keys: bson.D{{Key: "channel", Value: 1}, {Key: "status", Value: 1}, {Key: "createdAt", Value: 1}}},
			// Online order lookup by phone number on a restaurant's ordering page.
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "channel", Value: 1}, {Key: "guestPhone", Value: 1}, {Key: "createdAt", Value: -1}}},
		}},
		{"payments", []mongo.IndexModel{
			{Keys: bson.D{{Key: "reference", Value: 1}}, Options: uniq()},
			{Keys: bson.D{{Key: "orderId", Value: 1}, {Key: "status", Value: 1}}},
		}},
		// One kept report per restaurant (or branch) per month.
		{"reports", []mongo.IndexModel{
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "branchId", Value: 1}, {Key: "month", Value: -1}}, Options: uniq()},
		}},
		{"refunds", []mongo.IndexModel{
			{Keys: bson.D{{Key: "orderId", Value: 1}, {Key: "createdAt", Value: 1}}},
			{Keys: bson.D{{Key: "paymentRef", Value: 1}, {Key: "status", Value: 1}}},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "createdAt", Value: -1}}},
		}},
		{"billing_payments", []mongo.IndexModel{
			{Keys: bson.D{{Key: "reference", Value: 1}}, Options: uniq()},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "createdAt", Value: -1}}},
		}},
		{"receipts", []mongo.IndexModel{
			{Keys: bson.D{{Key: "number", Value: 1}}, Options: uniq()},
			{Keys: bson.D{{Key: "orderId", Value: 1}}, Options: uniq()},
			// Public links open receipts by this token.
			{Keys: bson.D{{Key: "linkToken", Value: 1}}, Options: options.Index().SetUnique(true).
				SetPartialFilterExpression(bson.M{"linkToken": bson.M{"$exists": true}})},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "createdAt", Value: -1}}},
		}},
		{"coupon_codes", []mongo.IndexModel{
			{Keys: bson.D{{Key: "code", Value: 1}}, Options: uniq()},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "guestProfileId", Value: 1}}},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "createdAt", Value: -1}}},
		}},
		{"coupons", []mongo.IndexModel{{Keys: bson.D{{Key: "restaurantId", Value: 1}}}}},
		{"guest_profiles", []mongo.IndexModel{
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "phone", Value: 1}}, Options: phonePartial},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "email", Value: 1}}, Options: emailPartial},
			{Keys: bson.D{{Key: "unsubToken", Value: 1}}},
			// Receipt lookup finds a guest's profiles at every restaurant by number.
			{Keys: bson.D{{Key: "phone", Value: 1}}, Options: options.Index().SetPartialFilterExpression(bson.M{"phone": bson.M{"$gt": ""}})},
		}},
		{"jobs", []mongo.IndexModel{{Keys: bson.D{{Key: "status", Value: 1}, {Key: "runAt", Value: 1}}}}},
		{"waiter_calls", []mongo.IndexModel{{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "status", Value: 1}, {Key: "createdAt", Value: -1}}}}},
		{"feedback", []mongo.IndexModel{{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "createdAt", Value: -1}}}}},
		{"messages", []mongo.IndexModel{
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "createdAt", Value: -1}}},
			{Keys: bson.D{{Key: "providerRef", Value: 1}}},
		}},
		{"password_resets", []mongo.IndexModel{
			{Keys: bson.D{{Key: "tokenHash", Value: 1}}, Options: uniq()},
			{Keys: bson.D{{Key: "staffId", Value: 1}, {Key: "createdAt", Value: -1}}},
			// MongoDB removes a reset a day after it expires.
			{Keys: bson.D{{Key: "expiresAt", Value: 1}}, Options: options.Index().SetExpireAfterSeconds(86400)},
		}},
		{"email_verifications", []mongo.IndexModel{
			{Keys: bson.D{{Key: "tokenHash", Value: 1}}, Options: uniq()},
			{Keys: bson.D{{Key: "staffId", Value: 1}, {Key: "createdAt", Value: -1}}},
			{Keys: bson.D{{Key: "expiresAt", Value: 1}}, Options: options.Index().SetExpireAfterSeconds(86400)},
		}},
		{"staff_invites", []mongo.IndexModel{
			{Keys: bson.D{{Key: "tokenHash", Value: 1}}, Options: uniq()},
			{Keys: bson.D{{Key: "staffId", Value: 1}, {Key: "createdAt", Value: -1}}},
			{Keys: bson.D{{Key: "expiresAt", Value: 1}}, Options: options.Index().SetExpireAfterSeconds(86400)},
		}},
		{"support_requests", []mongo.IndexModel{{Keys: bson.D{{Key: "createdAt", Value: -1}}}}},
		{"otp_codes", []mongo.IndexModel{
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "destination", Value: 1}, {Key: "createdAt", Value: -1}}},
			// Send limits per number (across restaurants), per table and per restaurant.
			{Keys: bson.D{{Key: "destination", Value: 1}, {Key: "createdAt", Value: -1}}},
			{Keys: bson.D{{Key: "tableId", Value: 1}, {Key: "createdAt", Value: -1}}},
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "createdAt", Value: -1}}},
			// Codes last ten minutes; the record stays two days so daily limits can count it.
			{Keys: bson.D{{Key: "expiresAt", Value: 1}}, Options: options.Index().SetExpireAfterSeconds(2 * 86400)},
		}},
		// Custom roles: names are unique per restaurant, case-insensitively.
		{"roles", []mongo.IndexModel{{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "nameKey", Value: 1}}, Options: uniq()}}},
		// Role member counts and "is this role in use" checks.
		{"staff", []mongo.IndexModel{{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "role", Value: 1}, {Key: "roleId", Value: 1}}}}},
		// Access changes are kept for a year.
		{"audit_logs", []mongo.IndexModel{
			{Keys: bson.D{{Key: "restaurantId", Value: 1}, {Key: "_id", Value: -1}}},
			{Keys: bson.D{{Key: "at", Value: 1}}, Options: options.Index().SetExpireAfterSeconds(365 * 86400)},
		}},
	}
	for _, s := range specs {
		if _, err := database.Collection(s.coll).Indexes().CreateMany(ctx, s.idx); err != nil {
			return err
		}
	}
	// Accounts made before email verification existed count as verified,
	// so nobody is locked out by the upgrade.
	_, err := database.Collection("staff").UpdateMany(ctx,
		bson.M{"emailVerified": bson.M{"$exists": false}},
		bson.M{"$set": bson.M{"emailVerified": true}})
	return err
}
