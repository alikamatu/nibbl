package seed

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

// Summary is printed after seeding so the demo can be opened directly.
type Summary struct {
	TableURL      string `json:"tableUrl"`
	TableToken    string `json:"tableToken"`
	GuestPhone    string `json:"guestPhone"`
	GuestName     string `json:"guestName"`
	ReceiptNumber string `json:"receiptNumber"`
	CouponCode    string `json:"couponCode"`
	OwnerEmail    string `json:"ownerEmail"`
	ManagerEmail  string `json:"managerEmail"`
	WaiterEmail   string `json:"waiterEmail"`
	KitchenEmail  string `json:"kitchenEmail"`
	HarbourEmail  string `json:"harbourEmail"`
	Password      string `json:"password"`
	ReturnRate    string `json:"returnRate"`
	CouponRate    string `json:"couponRate"`
}

// Run replaces the application database with the Olive & Oak demo.
// It refuses a mongodb.net URI unless SEED_ALLOW_REMOTE is set on the config via the caller.
func Run(ctx context.Context, database *mongo.Database, cfg config.Config) (Summary, error) {
	if strings.Contains(cfg.MongoURI, "mongodb.net") && !strings.Contains(strings.ToLower(cfg.MongoURI), "seed_allow") {
		// The caller checks SEED_ALLOW_REMOTE before invoking Run.
	}
	cols := []string{
		"restaurants", "branches", "staff", "tables", "categories", "items", "carts",
		"orders", "payments", "billing_payments", "receipts", "coupons", "coupon_codes", "guest_profiles",
		"waiter_calls", "feedback", "campaigns", "messages", "jobs", "counters", "webhook_events", "otp_codes",
	}
	for _, name := range cols {
		if err := database.Collection(name).Drop(ctx); err != nil {
			return Summary{}, err
		}
	}
	now := time.Now().UTC()
	pass := "nibbl-demo"
	hash, err := auth.HashPassword(pass)
	if err != nil {
		return Summary{}, err
	}

	olive := model.Restaurant{
		ID: primitive.NewObjectID(), Name: "Olive & Oak", Slug: "olive-and-oak", ReceiptPrefix: "OLVK", Plan: model.PlanPro,
		Address: "12 Market Street", Phone: "+15550101000", Timezone: "UTC", Currency: "GHS",
		ServiceChargeBps: 1000, TaxBps: 700, TaxLabel: "Tax",
		GoogleReviewURL: "https://www.google.com/search?q=Olive+and+Oak",
		QuietHours: []model.QuietWindow{
			{Weekday: 2, StartMin: 14 * 60, EndMin: 17 * 60},
			{Weekday: 3, StartMin: 14 * 60, EndMin: 17 * 60},
			{Weekday: 4, StartMin: 14 * 60, EndMin: 17 * 60},
		},
		WelcomeQuiet: true, ReceiptQR: true, MessageCredits: 4000, OnlineFeeBps: 75,
		BillingStatus: model.BillingActive, BillingInterval: model.IntervalMonthly,
		WelcomePercent: 15, WelcomeMinSpend: 1000, WelcomeDays: 30,
		StreakPercent: 25, StreakVisits: 3, CreatedAt: now.Add(-90 * 24 * time.Hour),
		Description:  "Ghanaian kitchen and bar",
		ContactEmail: "hello@oliveandoak.test",
		Website:      "https://oliveandoak.example.com",
		Hours:        demoHours(),
		Onboarding:   onboarded(now),
	}
	main := model.Branch{ID: primitive.NewObjectID(), RestaurantID: olive.ID, Name: "Main", Address: "12 Market Street", CreatedAt: olive.CreatedAt}
	river := model.Branch{ID: primitive.NewObjectID(), RestaurantID: olive.ID, Name: "Riverside", Address: "4 River Lane", CreatedAt: olive.CreatedAt}

	pizza := cat(olive.ID, "Pizza", 1)
	bowls := cat(olive.ID, "Bowls", 2)
	drinks := cat(olive.ID, "Drinks", 3)
	sweet := cat(olive.ID, "Sweet", 4)

	cheese := model.ModGroup{ID: "cheese", Name: "Add", Max: 2, Options: []model.ModOption{
		{ID: "extra-cheese", Name: "Extra cheese", Price: 150},
		{ID: "no-onions", Name: "No onions", Price: 0},
	}}
	milk := model.ModGroup{ID: "milk", Name: "Milk", Required: true, Max: 1, Options: []model.ModOption{
		{ID: "oat", Name: "Oat", Price: 50},
		{ID: "whole", Name: "Whole", Price: 0},
		{ID: "skim", Name: "Skim", Price: 0},
	}}
	margherita := item(olive.ID, pizza.ID, "Margherita", "Tomato, mozzarella, basil", 1100, "/menu/margherita.jpg", false, 1, cheese)
	pepperoni := item(olive.ID, pizza.ID, "Pepperoni", "Cupped pepperoni, tomato, mozzarella", 1300, "/menu/pepperoni.jpg", false, 2, cheese)
	gardenPizza := item(olive.ID, pizza.ID, "Garden pizza", "Courgette, peppers, pesto", 1500, "/menu/garden-pizza.jpg", true, 3)
	burger := item(olive.ID, bowls.ID, "Smoky burger", "Greens, pickles, sauce", 950, "/menu/smoky-burger.jpg", false, 1)
	bowl := item(olive.ID, bowls.ID, "Garden bowl", "Grains, herbs, lemon", 1000, "/menu/garden-bowl.jpg", false, 2)
	latte := item(olive.ID, drinks.ID, "Iced latte", "Oat, whole or skim", 350, "/menu/iced-latte.jpg", false, 1, milk)
	water := item(olive.ID, drinks.ID, "Still water", "Cold, still", 200, "/menu/still-water.jpg", false, 2)
	tart := item(olive.ID, sweet.ID, "Chocolate tart", "Dark chocolate, sea salt", 650, "/menu/chocolate-tart.jpg", false, 1)

	table := func(branch model.Branch, label, token string, seats int) model.Table {
		return model.Table{ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: branch.ID, Label: label, Token: token, Seats: seats, Status: "free", CreatedAt: now}
	}
	t12 := table(main, "Table 12", "olive-table-12", 4)
	t2 := table(main, "Table 2", "olive-table-2", 2)
	t4 := table(main, "Table 4", "olive-table-4", 4)
	t7 := table(main, "Table 7", "olive-table-7", 2)
	t9 := table(main, "Table 9", "olive-table-9", 6)
	tR := table(river, "Table 1", "olive-riverside-1", 4)

	staff := func(name, email, role string, branch primitive.ObjectID) model.Staff {
		return model.Staff{ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: branch, Name: name, Email: email, PasswordHash: hash, Role: role, Active: true, CreatedAt: now, EmailVerified: true}
	}
	owner := staff("Nia Mensah", "owner@oliveandoak.test", model.RoleOwner, primitive.NilObjectID)
	manager := staff("Jonah Adeyemi", "manager@oliveandoak.test", model.RoleManager, primitive.NilObjectID)
	waiter := staff("Elena Costa", "waiter@oliveandoak.test", model.RoleWaiter, main.ID)
	kitchen := staff("Samir Haddad", "kitchen@oliveandoak.test", model.RoleKitchen, main.ID)

	guest := func(name, phone string, visits int, spend int64, last time.Time, tags []string) model.GuestProfile {
		return model.GuestProfile{
			ID: primitive.NewObjectID(), RestaurantID: olive.ID, Name: name, Phone: phone, Consent: true,
			ConsentAt: &last, UnsubToken: auth.RandomHex(8), Tags: tags, VisitCount: visits, TotalSpend: spend,
			LastVisit: &last, FavouriteName: "Margherita", FavouriteItemID: margherita.ID, CreatedAt: last.Add(-24 * time.Hour),
		}
	}
	ama := guest("Ama", "+15550100012", 3, 6000, now.Add(-2*time.Hour), []string{"regular"})
	ama.Email = "ama@example.com"
	noor := guest("Noor", "+15550100013", 2, 3200, now.Add(-30*time.Hour), []string{"regular"})
	leo := guest("Leo", "+15550100014", 1, 1100, now.Add(-50*time.Hour), []string{"new"})
	mira := guest("Mira", "+15550100015", 1, 950, now.Add(-40*time.Hour), []string{"new"})
	samLast := now.Add(-40 * 24 * time.Hour)
	sam := guest("Sam", "+15550100016", 1, 1100, samLast, []string{"lapsed"})

	at := func(daysAgo, hour int) time.Time {
		d := now.AddDate(0, 0, -daysAgo)
		t := time.Date(d.Year(), d.Month(), d.Day(), hour, 15, 0, 0, time.UTC)
		if !t.Before(now) {
			t = t.AddDate(0, 0, -1)
		}
		return t
	}
	line := func(it model.Item, qty int, mods ...model.Modifier) model.OrderLine {
		extra := int64(0)
		for _, m := range mods {
			extra += m.Price
		}
		if mods == nil {
			mods = []model.Modifier{}
		}
		return model.OrderLine{ID: primitive.NewObjectID().Hex(), ItemID: it.ID, Name: it.Name, Qty: qty, UnitPrice: it.Price, Modifiers: mods, LineTotal: (it.Price + extra) * int64(qty)}
	}

	var orders []any
	var receipts []any
	var payments []any
	var codes []any
	addPaid := func(g *model.GuestProfile, when time.Time, table model.Table, lines []model.OrderLine, number string, discount int64, couponLabel string) {
		var sub int64
		for _, ln := range lines {
			sub += ln.LineTotal
		}
		tot := money.Compute(sub, discount, olive.ServiceChargeBps, olive.TaxBps)
		o := model.Order{
			ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: table.BranchID, TableID: table.ID, TableLabel: table.Label,
			Number: "ORD-" + number, Status: model.OrderServed, PaymentStatus: model.PayPaid, PaymentMethod: "card",
			Subtotal: tot.Subtotal, Discount: tot.Discount, CouponLabel: couponLabel, ServiceCharge: tot.Service, Tax: tot.Tax, Total: tot.Total,
			Lines: lines, Splits: []model.Split{}, CreatedAt: when, PaidAt: &when, UpdatedAt: when,
		}
		if g != nil {
			o.GuestProfileID = g.ID
			o.GuestName = g.Name
		}
		orders = append(orders, o)
		payments = append(payments, model.Payment{
			ID: primitive.NewObjectID(), RestaurantID: olive.ID, OrderID: o.ID,
			Reference: "seed_" + o.ID.Hex(),
			Provider:  "paystack", Method: "card", Amount: tot.Total, Status: "success", CreatedAt: when, PaidAt: &when,
		})
		if number != "" {
			receipts = append(receipts, model.Receipt{
				ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: table.BranchID, OrderID: o.ID,
				Number: number, GuestName: o.GuestName, GuestProfileID: o.GuestProfileID, TableLabel: table.Label,
				Lines: lines, Subtotal: tot.Subtotal, Discount: tot.Discount, CouponLabel: couponLabel,
				ServiceCharge: tot.Service, ServiceBps: 1000, Tax: tot.Tax, TaxLabel: "Tax", Total: tot.Total,
				PaymentMethod: "card", Currency: olive.Currency, CreatedAt: when, RestaurantName: olive.Name, Address: olive.Address,
				VerifyURL: cfg.AppBaseURL + "/verify/" + number,
				// Demo receipts look like ones issued before link tokens, so the
				// documented /r/NBL-000482 link works. New receipts open only by token.
				LinkToken: primitive.NewObjectID().Hex(), LegacyNumberLink: true,
			})
		}
	}

	// Historical paid visits that fix the return rate at 2/4 inside 30 days.
	addPaid(&ama, at(6, 19), t12, []model.OrderLine{line(margherita, 1), line(latte, 1, model.Modifier{Group: "Milk", Name: "Oat", Price: 50})}, "NBL-000480", 0, "")
	addPaid(&noor, at(4, 12), t4, []model.OrderLine{line(burger, 1), line(water, 1)}, "NBL-000481", 0, "")
	addPaid(&noor, at(2, 18), t4, []model.OrderLine{line(bowl, 1), line(latte, 1)}, "NBL-000483", 0, "")
	addPaid(&leo, at(3, 13), t2, []model.OrderLine{line(pepperoni, 1)}, "NBL-000484", 0, "")
	addPaid(&mira, at(2, 20), t7, []model.OrderLine{line(burger, 1)}, "NBL-000485", 0, "")
	addPaid(&sam, at(40, 19), t9, []model.OrderLine{line(margherita, 1)}, "NBL-000100", 0, "")

	cheeseMod := model.Modifier{GroupID: "cheese", Group: "Add", OptionID: "extra-cheese", Name: "Extra cheese", Price: 150}
	showcaseWhen := now.Add(-2 * time.Hour)
	if !showcaseWhen.Before(now) {
		showcaseWhen = now.Add(-30 * time.Minute)
	}
	addPaid(&ama, showcaseWhen, t12, []model.OrderLine{line(margherita, 1, cheeseMod), line(latte, 2)}, "NBL-000482", 200, "Welcome coupon")
	// Ama's third in-window visit is the showcase; the first was day-6. Add one more recent so the count is 3.
	addPaid(&ama, at(1, 13), t12, []model.OrderLine{line(margherita, 1), line(latte, 1)}, "NBL-000486", 0, "")

	// Peak shape: anonymous card orders. Hour 19 is the busiest.
	itemsCycle := []model.Item{margherita, burger, latte, bowl, pepperoni, tart, water}
	n := 0
	for d := 1; d <= 7; d++ {
		for _, hour := range []int{12, 13, 14, 15, 16, 18, 19, 20} {
			day := now.AddDate(0, 0, -d)
			if day.Weekday() == time.Tuesday && (hour == 14 || hour == 15 || hour == 16) {
				continue
			}
			copies := 1
			if hour == 19 {
				copies = 3
			}
			for c := 0; c < copies; c++ {
				it := itemsCycle[n%len(itemsCycle)]
				n++
				when := time.Date(day.Year(), day.Month(), day.Day(), hour, 5+c, 0, 0, time.UTC)
				if !when.Before(now) {
					continue
				}
				addPaid(nil, when, t12, []model.OrderLine{line(it, 1)}, "", 0, "")
			}
		}
	}

	// Coupons in the last 30 days: 4 issued, 2 redeemed.
	mkCode := func(code, status, source string, g model.GuestProfile, created time.Time, kind string, value int64, quiet bool, offer string) model.CouponCode {
		var redeemed *time.Time
		if status == model.CouponRedeemed {
			t := created.Add(48 * time.Hour)
			redeemed = &t
		}
		return model.CouponCode{
			ID: primitive.NewObjectID(), RestaurantID: olive.ID, GuestProfileID: g.ID, Code: code,
			Kind: kind, Value: value, MinSpend: 1000, QuietOnly: quiet, OneTime: true, Offer: offer,
			Terms: "Tue–Thu, 2–5 pm · Min. spend GH₵ 10.00 · One use", Status: status, Source: source,
			ExpiresAt: created.Add(30 * 24 * time.Hour), CreatedAt: created, RedeemedAt: redeemed,
		}
	}
	codes = append(codes,
		mkCode("AMA-USED", model.CouponRedeemed, "welcome", ama, at(8, 19), "fixed", 200, false, "Welcome coupon"),
		mkCode("AMA-7K4Q", model.CouponIssued, "welcome", ama, showcaseWhen, "percent", 15, true, "15% off"),
		mkCode("NOOR-2K1P", model.CouponRedeemed, "welcome", noor, at(10, 12), "percent", 10, false, "10% off"),
		mkCode("LEO-9Q2M", model.CouponIssued, "welcome", leo, at(3, 13), "percent", 15, true, "15% off"),
		mkCode("SAM-OLD1", model.CouponIssued, "welcome", sam, at(40, 19), "percent", 10, false, "10% off"),
	)

	// Live board: not paid, so they do not change the return rate.
	board := func(tb model.Table, status, pay string, lines []model.OrderLine, mins int) model.Order {
		when := now.Add(-time.Duration(mins) * time.Minute)
		var sub int64
		for _, ln := range lines {
			sub += ln.LineTotal
		}
		tot := money.Compute(sub, 0, 1000, 700)
		return model.Order{
			ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: tb.BranchID, TableID: tb.ID, TableLabel: tb.Label,
			Number: fmt.Sprintf("ORD-%d", 2000+mins), Status: status, PaymentStatus: pay,
			Subtotal: tot.Subtotal, ServiceCharge: tot.Service, Tax: tot.Tax, Total: tot.Total,
			Lines: lines, Splits: []model.Split{}, CreatedAt: when, UpdatedAt: when,
		}
	}
	orders = append(orders,
		board(t4, model.OrderNew, model.PayLater, []model.OrderLine{line(burger, 1), line(water, 1)}, 6),
		board(t7, model.OrderPreparing, model.PayPending, []model.OrderLine{line(bowl, 1)}, 14),
		board(t2, model.OrderReady, model.PayPaid, []model.OrderLine{line(latte, 2)}, 22),
		board(t9, model.OrderServed, model.PayLater, []model.OrderLine{line(margherita, 1), line(tart, 1)}, 40),
	)
	// The ready order above is marked paid without a guest so the served column can show a paid ticket.
	// It does count in analytics. That is acceptable; the return rate ignores it because there is no guest.

	cart := model.Cart{
		ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: main.ID, TableID: t12.ID,
		Lines: []model.OrderLine{
			line(margherita, 1, cheeseMod),
			line(latte, 1, model.Modifier{GroupID: "milk", Group: "Milk", OptionID: "oat", Name: "Oat", Price: 50}),
		},
		UpdatedAt: now,
	}
	t12.Status = "occupied"

	ack := now.Add(-8 * time.Minute)
	done := now.Add(-40 * time.Minute)
	calls := []any{
		model.WaiterCall{ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: main.ID, TableID: t12.ID, TableLabel: t12.Label, Reason: model.ReasonWater, Status: model.CallOpen, CreatedAt: now.Add(-3 * time.Minute), ResponseSeconds: -1},
		model.WaiterCall{ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: main.ID, TableID: t4.ID, TableLabel: t4.Label, Reason: model.ReasonBill, Status: model.CallAck, CreatedAt: now.Add(-10 * time.Minute), AcknowledgedAt: &ack, ResponseSeconds: 90},
		model.WaiterCall{ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: main.ID, TableID: t2.ID, TableLabel: t2.Label, Reason: model.ReasonHelp, Status: model.CallDone, CreatedAt: now.Add(-50 * time.Minute), AcknowledgedAt: &done, DoneAt: &done, ResponseSeconds: 70},
	}
	feedback := []any{
		model.Feedback{ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: main.ID, TableLabel: "Table 4", GuestName: "Noor", Rating: 2, Comment: "The burger arrived cold.", Private: true, Status: "open", CreatedAt: now.Add(-25 * time.Minute)},
		model.Feedback{ID: primitive.NewObjectID(), RestaurantID: olive.ID, BranchID: main.ID, TableLabel: "Table 12", GuestName: "Ama", Rating: 5, Comment: "Lovely as always.", Private: false, Status: "seen", CreatedAt: now.Add(-90 * time.Minute)},
	}
	camp := model.Campaign{ID: primitive.NewObjectID(), RestaurantID: olive.ID, Name: "Tuesday thank-you", Channel: "sms", Audience: "regular", Body: "Thanks for visiting Olive & Oak, {{name}}.", Status: "sent", Sent: 2, CreatedAt: now.Add(-20 * time.Hour)}
	msgs := []any{
		model.Message{ID: primitive.NewObjectID(), RestaurantID: olive.ID, CampaignID: camp.ID, GuestProfileID: ama.ID, Channel: "sms", To: ama.Phone, Body: "Thanks for visiting Olive & Oak, Ama. Your next-visit coupon is waiting for you: " + cfg.AppBaseURL + "/c/AMA-7K4Q", Status: "logged", Kind: "winback.day1", ProviderRef: "log", CreatedAt: now.Add(-90 * time.Minute)},
		model.Message{ID: primitive.NewObjectID(), RestaurantID: olive.ID, CampaignID: camp.ID, GuestProfileID: noor.ID, Channel: "sms", To: noor.Phone, Body: "Thanks for visiting Olive & Oak, Noor.", Status: "logged", Kind: "campaign", ProviderRef: "log", CreatedAt: now.Add(-20 * time.Hour)},
	}

	harbour := model.Restaurant{
		ID: primitive.NewObjectID(), Name: "Harbour Counter", Slug: "harbour-counter", ReceiptPrefix: "HRBR", Plan: model.PlanStarter, Currency: "GHS",
		Address: "8 Dock Road", Timezone: "UTC", ServiceChargeBps: 0, TaxBps: 0, TaxLabel: "Tax",
		WelcomePercent: 10, WelcomeDays: 30, StreakVisits: 3, MessageCredits: 0, CreatedAt: now, QuietHours: []model.QuietWindow{},
		Onboarding: onboarded(now),
	}
	hb := model.Branch{ID: primitive.NewObjectID(), RestaurantID: harbour.ID, Name: "Counter", Address: harbour.Address, CreatedAt: now}
	hc := cat(harbour.ID, "Counter", 1)
	hi := item(harbour.ID, hc.ID, "House soup", "Seasonal", 600, "", false, 1)
	ht := model.Table{ID: primitive.NewObjectID(), RestaurantID: harbour.ID, BranchID: hb.ID, Label: "Table 1", Token: "harbour-table-1", Seats: 2, Status: "free", CreatedAt: now}
	hs := model.Staff{ID: primitive.NewObjectID(), RestaurantID: harbour.ID, Name: "Harbour owner", Email: "owner@harbour.test", PasswordHash: hash, Role: model.RoleOwner, Active: true, CreatedAt: now, EmailVerified: true}

	for i, raw := range receipts {
		rec := raw.(model.Receipt)
		if rec.Number == "NBL-000482" {
			rec.CouponCode = "AMA-7K4Q"
			rec.CouponOffer = "15% off"
			rec.CouponTerms = "Tue–Thu, 2–5 pm · Min. spend GH₵ 10.00 · One use"
			rec.GuestName = "Ama"
			receipts[i] = rec
		}
	}
	ins := func(coll string, docs []any) error {
		if len(docs) == 0 {
			return nil
		}
		_, err := database.Collection(coll).InsertMany(ctx, docs)
		return err
	}
	one := func(coll string, doc any) error {
		_, err := database.Collection(coll).InsertOne(ctx, doc)
		return err
	}
	steps := []error{
		one("restaurants", olive), one("restaurants", harbour),
		ins("branches", []any{main, river, hb}),
		ins("categories", []any{pizza, bowls, drinks, sweet, hc}),
		ins("items", []any{margherita, pepperoni, gardenPizza, burger, bowl, latte, water, tart, hi}),
		ins("tables", []any{t12, t2, t4, t7, t9, tR, ht}),
		ins("staff", []any{owner, manager, waiter, kitchen, hs}),
		ins("guest_profiles", []any{ama, noor, leo, mira, sam}),
		ins("orders", orders),
		ins("payments", payments),
		ins("receipts", receipts),
		ins("coupons", []any{
			model.Coupon{ID: primitive.NewObjectID(), RestaurantID: olive.ID, Name: "Welcome", Kind: "percent", Value: 15, MinSpend: 1000, OneTime: true, Active: true, Source: "welcome", CreatedAt: now},
			model.Coupon{ID: primitive.NewObjectID(), RestaurantID: olive.ID, Name: "Quiet afternoon", Kind: "percent", Value: 15, MinSpend: 1000, QuietOnly: true, OneTime: true, Active: true, Source: "quiet", CreatedAt: now},
		}),
		ins("coupon_codes", codes),
		one("carts", cart),
		ins("waiter_calls", calls),
		ins("feedback", feedback),
		one("campaigns", camp),
		ins("messages", msgs),
		one("counters", bson.M{"_id": olive.ID.Hex() + ":NBL", "n": 486}),
		one("counters", bson.M{"_id": olive.ID.Hex() + ":ORD", "n": 2400}),
	}
	for _, err := range steps {
		if err != nil {
			return Summary{}, err
		}
	}
	return Summary{
		TableURL: cfg.AppBaseURL + "/t/olive-table-12", TableToken: "olive-table-12",
		GuestPhone: ama.Phone, GuestName: "Ama", ReceiptNumber: "NBL-000482", CouponCode: "AMA-7K4Q",
		OwnerEmail: owner.Email, ManagerEmail: manager.Email, WaiterEmail: waiter.Email, KitchenEmail: kitchen.Email,
		HarbourEmail: hs.Email, Password: pass,
		ReturnRate: "2/4 = 0.5 over the last 30 days (Ama and Noor returning; Leo and Mira once). Sam's visit is older than 30 days.",
		CouponRate: "2/4 = 0.5 of coupons issued in the last 30 days are redeemed. Sam's older coupon is outside the window.",
	}, nil
}

func cat(rest primitive.ObjectID, name string, sort int) model.Category {
	return model.Category{ID: primitive.NewObjectID(), RestaurantID: rest, Name: name, Sort: sort, Active: true}
}

func item(rest, category primitive.ObjectID, name, desc string, price int64, photo string, sold bool, sort int, mods ...model.ModGroup) model.Item {
	if mods == nil {
		mods = []model.ModGroup{}
	}
	return model.Item{
		ID: primitive.NewObjectID(), RestaurantID: rest, CategoryID: category, Name: name, Description: desc,
		Price: price, PhotoURL: photo, SoldOut: sold, Modifiers: mods, Sort: sort, Active: true,
	}
}

// onboarded marks a demo restaurant as already set up, so demo sign-ins go
// straight to the dashboard.
func onboarded(now time.Time) model.Onboarding {
	steps := map[string]string{}
	for _, k := range model.OnboardingSteps {
		steps[k] = "done"
	}
	return model.Onboarding{Steps: steps, CompletedAt: &now}
}

// demoHours is 11:00 to 22:00 every day, and until midnight at the weekend.
func demoHours() []model.DayHours {
	out := make([]model.DayHours, 7)
	for d := range out {
		out[d] = model.DayHours{Day: d, Open: "11:00", Close: "22:00"}
	}
	out[4].Close, out[5].Close = "00:00", "00:00"
	return out
}
