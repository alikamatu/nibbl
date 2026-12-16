package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type GuestView struct {
	ID             primitive.ObjectID `json:"id"`
	Name           string             `json:"name"`
	Phone          string             `json:"phone"`
	Email          string             `json:"email"`
	Consent        bool               `json:"consent"`
	VisitCount     int                `json:"visitCount"`
	Streak         int                `json:"streak"`
	StreakGoal     int                `json:"streakGoal"`
	StreakUnlocked bool               `json:"streakUnlocked"`
	Usual          []model.OrderLine  `json:"usual"`
	Coupons        []model.CouponCode `json:"coupons"`
	Token          string             `json:"token,omitempty"`
}

type RecogniseResult struct {
	Known bool       `json:"known"`
	Token string     `json:"token,omitempty"`
	Guest *GuestView `json:"guest,omitempty"`
}

func (s *Service) guestView(ctx context.Context, rest model.Restaurant, p model.GuestProfile, token string) (*GuestView, error) {
	p.Normalize()
	start, end := monthBounds(s.now(), rest.Timezone)
	streak, err := s.c("orders").CountDocuments(ctx, bson.M{
		"guestProfileId": p.ID,
		"paymentStatus":  model.PayPaid,
		"paidAt":         bson.M{"$gte": start, "$lt": end},
	})
	if err != nil {
		return nil, err
	}
	goal := rest.StreakVisits
	if goal <= 0 {
		goal = 3
	}
	view := &GuestView{
		ID: p.ID, Name: p.Name, Phone: p.Phone, Email: p.Email, Consent: p.Consent,
		VisitCount: p.VisitCount, Streak: int(streak), StreakGoal: goal,
		StreakUnlocked: int(streak) >= goal && model.PlanAtLeast(rest.Plan, model.PlanPro),
		Usual:          []model.OrderLine{}, Coupons: []model.CouponCode{}, Token: token,
	}
	if model.PlanAtLeast(rest.Plan, model.PlanGrowth) {
		var last model.Order
		err = s.c("orders").FindOne(ctx, bson.M{"guestProfileId": p.ID, "paymentStatus": model.PayPaid},
			options.FindOne().SetSort(bson.D{{Key: "paidAt", Value: -1}})).Decode(&last)
		if err == nil {
			last.Normalize()
			view.Usual = last.Lines
		}
	}
	cur, err := s.c("coupon_codes").Find(ctx, bson.M{
		"restaurantId": rest.ID, "guestProfileId": p.ID, "status": model.CouponIssued,
		"expiresAt": bson.M{"$gt": s.now()},
	})
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	for cur.Next(ctx) {
		var c model.CouponCode
		if err := cur.Decode(&c); err != nil {
			return nil, err
		}
		view.Coupons = append(view.Coupons, c)
	}
	return view, cur.Err()
}

func (s *Service) Recognise(ctx context.Context, token, phone string) (RecogniseResult, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return RecogniseResult{}, err
	}
	phone = NormPhone(phone)
	if phone == "" {
		return RecogniseResult{}, E(400, "Add your phone number so we can recognise you.")
	}
	var p model.GuestProfile
	err = s.c("guest_profiles").FindOne(ctx, bson.M{"restaurantId": tc.Restaurant.ID, "phone": phone}).Decode(&p)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return RecogniseResult{Known: false}, nil
	}
	if err != nil {
		return RecogniseResult{}, err
	}
	signed, err := s.signGuest(p)
	if err != nil {
		return RecogniseResult{}, err
	}
	view, err := s.guestView(ctx, tc.Restaurant, p, signed)
	if err != nil {
		return RecogniseResult{}, err
	}
	return RecogniseResult{Known: true, Token: signed, Guest: view}, nil
}

func (s *Service) signGuest(p model.GuestProfile) (string, error) {
	return auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.SignGuest(p, 30*24*time.Hour)
}

func (s *Service) LoadGuest(ctx context.Context, restID primitive.ObjectID, guestID string) (model.GuestProfile, error) {
	id, err := primitive.ObjectIDFromHex(guestID)
	if err != nil {
		return model.GuestProfile{}, E(401, "That code doesn't match. Check it and try again.")
	}
	var p model.GuestProfile
	err = s.c("guest_profiles").FindOne(ctx, bson.M{"_id": id, "restaurantId": restID}).Decode(&p)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return p, E(401, "We couldn't recognise that number. Add it again to claim your coupon.")
	}
	return p, err
}

type OTPResult struct {
	Sent    bool   `json:"sent"`
	DevCode string `json:"devCode,omitempty"`
}

func (s *Service) RequestOTP(ctx context.Context, token, phone, email string) (OTPResult, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return OTPResult{}, err
	}
	target, err := s.otpTargetFor(phone, email)
	if err != nil {
		return OTPResult{}, err
	}
	dest, channel := target.dest, target.channel
	if err := s.checkOTPLimits(ctx, tc.Restaurant.ID, tc.Table.ID, target); err != nil {
		return OTPResult{}, err
	}
	// Texts are paid for from the restaurant's message allowance. When it's
	// used up, no text is sent at all, rather than sending at Nibbl's cost.
	if channel == "sms" {
		if _, err := s.consumeMessageAllowance(ctx, &tc.Restaurant, 1, true); err != nil {
			if op, ok := err.(*OpError); ok && op.Code == 402 {
				return OTPResult{}, E(409, "We can't text codes here right now. Use your email instead.")
			}
			return OTPResult{}, err
		}
	}
	code, err := newOTPCode()
	if err != nil {
		return OTPResult{}, err
	}
	doc := model.OTP{
		ID: primitive.NewObjectID(), RestaurantID: tc.Restaurant.ID, TableID: tc.Table.ID, Destination: dest,
		CodeHash: hashCode(s.Cfg.JWTSecret, code), ExpiresAt: s.now().Add(10 * time.Minute), CreatedAt: s.now(),
	}
	if _, err := s.c("otp_codes").InsertOne(ctx, doc); err != nil {
		return OTPResult{}, err
	}
	if channel == "email" {
		_, _ = s.consumeMessageAllowance(ctx, &tc.Restaurant, 1, false)
		_ = s.sendGuestEmail(ctx, tc.Restaurant, primitive.NilObjectID, primitive.NilObjectID, dest, s.brand().GuestOTP(tc.Restaurant.Name, code))
	} else {
		body := "Your " + tc.Restaurant.Name + " code is " + code + ". It expires in 10 minutes."
		tpl := &messaging.Template{
			Name:       s.Cfg.WhatsAppTplOTP,
			Language:   s.Cfg.WhatsAppTemplateLang,
			Parameters: []string{code},
			ButtonCode: code,
		}
		_ = s.deliverRich(ctx, model.Message{
			RestaurantID: tc.Restaurant.ID, Channel: s.preferredPhoneChannel(), To: dest, Body: body, Kind: "otp",
		}, tpl)
	}
	out := OTPResult{Sent: true}
	if s.Cfg.DevReturnOTP {
		out.DevCode = code
	}
	return out, nil
}

type VerifyInput struct {
	Phone   string
	Email   string
	Code    string
	Name    string
	Consent bool
	OrderID primitive.ObjectID
}

type RegisterInput struct {
	Name    string
	Phone   string
	Email   string
	Consent bool
	OrderID primitive.ObjectID
}

// upsertGuestProfile finds an existing guest for this restaurant by phone or
// email, or creates one. Returns an error if neither phone nor email is valid.
func (s *Service) upsertGuestProfile(ctx context.Context, restID primitive.ObjectID, name, rawPhone, rawEmail string, consent bool) (model.GuestProfile, error) {
	phone := NormPhone(rawPhone)
	email := NormEmail(rawEmail)
	name = strings.TrimSpace(name)
	if len([]rune(name)) > 80 {
		name = string([]rune(name)[:80])
	}
	if phone == "" && email == "" {
		return model.GuestProfile{}, E(400, "Add a phone number or email address.")
	}
	now := s.now()
	var profile model.GuestProfile
	var found bool
	if phone != "" {
		err := s.c("guest_profiles").FindOne(ctx, bson.M{"restaurantId": restID, "phone": phone}).Decode(&profile)
		if err == nil {
			found = true
		} else if !errors.Is(err, mongo.ErrNoDocuments) {
			return model.GuestProfile{}, err
		}
	}
	if !found && email != "" {
		err := s.c("guest_profiles").FindOne(ctx, bson.M{"restaurantId": restID, "email": email}).Decode(&profile)
		if err == nil {
			found = true
		} else if !errors.Is(err, mongo.ErrNoDocuments) {
			return model.GuestProfile{}, err
		}
	}
	if !found {
		profile = model.GuestProfile{
			ID: primitive.NewObjectID(), RestaurantID: restID, Name: name,
			Phone: phone, Email: email, Consent: consent, UnsubToken: auth.RandomHex(16),
			Tags: []string{"new"}, CreatedAt: now,
		}
		if consent {
			profile.ConsentAt = &now
		}
		if _, err := s.c("guest_profiles").InsertOne(ctx, profile); err != nil {
			return model.GuestProfile{}, err
		}
		return profile, nil
	}
	set := bson.M{}
	if name != "" && name != profile.Name {
		set["name"] = name
		profile.Name = name
	}
	if phone != "" && profile.Phone == "" {
		set["phone"] = phone
		profile.Phone = phone
	}
	if email != "" && profile.Email == "" {
		set["email"] = email
		profile.Email = email
	}
	if consent != profile.Consent {
		set["consent"] = consent
		profile.Consent = consent
		if consent {
			set["consentAt"] = now
			profile.ConsentAt = &now
		}
	}
	if profile.UnsubToken == "" {
		profile.UnsubToken = auth.RandomHex(16)
		set["unsubToken"] = profile.UnsubToken
	}
	if len(set) > 0 {
		if _, err := s.c("guest_profiles").UpdateByID(ctx, profile.ID, bson.M{"$set": set}); err != nil {
			return model.GuestProfile{}, err
		}
	}
	return profile, nil
}

// linkGuestToOrder attaches an unlinked order (and its receipt/coupon) to
// profile. If the order was already paid before the guest registered, it also
// updates visitCount, totalSpend, lastVisit, favouriteName, and sends their
// branded digital receipt email when an email is on file.
func (s *Service) linkGuestToOrder(ctx context.Context, rest model.Restaurant, profile *model.GuestProfile, orderID primitive.ObjectID, attachCoupon bool) {
	if orderID.IsZero() {
		return
	}
	// Match both absent guestProfileId (omitempty) and zero ObjectID.
	unlinked := bson.M{"$in": []any{primitive.NilObjectID, nil}}
	res, err := s.c("orders").UpdateOne(ctx,
		bson.M{"_id": orderID, "restaurantId": rest.ID, "guestProfileId": unlinked},
		bson.M{"$set": bson.M{"guestProfileId": profile.ID, "guestName": profile.Name}},
	)
	newlyLinked := err == nil && res.ModifiedCount > 0

	var order model.Order
	if err := s.c("orders").FindOne(ctx, bson.M{"_id": orderID, "restaurantId": rest.ID}).Decode(&order); err != nil {
		return
	}
	order.Normalize()

	if newlyLinked && order.PaymentStatus == model.PayPaid && len(order.Lines) > 0 {
		paidAt := order.UpdatedAt
		if order.PaidAt != nil {
			paidAt = *order.PaidAt
		}
		if paidAt.IsZero() {
			paidAt = s.now()
		}
		_ = s.bumpGuest(ctx, profile, order, paidAt)
	}

	var rec model.Receipt
	if err := s.c("receipts").FindOne(ctx, bson.M{"orderId": orderID, "restaurantId": rest.ID}).Decode(&rec); err == nil {
		recSet := bson.M{}
		if rec.GuestProfileID.IsZero() {
			recSet["guestProfileId"] = profile.ID
			rec.GuestProfileID = profile.ID
		}
		if profile.Name != "" && rec.GuestName == "" {
			recSet["guestName"] = profile.Name
			rec.GuestName = profile.Name
		}
		if len(recSet) > 0 {
			_, _ = s.c("receipts").UpdateByID(ctx, rec.ID, bson.M{"$set": recSet})
		}
		if attachCoupon && rec.CouponCode != "" {
			_, _ = s.c("coupon_codes").UpdateOne(ctx, bson.M{
				"code": rec.CouponCode, "restaurantId": rest.ID, "guestProfileId": unlinked,
			}, bson.M{"$set": bson.M{"guestProfileId": profile.ID}})
		}
		if newlyLinked && order.PaymentStatus == model.PayPaid {
			s.emailGuestReceipt(ctx, rest, *profile, rec)
		}
	}

	// Also backfill any feedback already submitted for this order so recovery coupons can reach the guest.
	fbSet := bson.M{"guestProfileId": profile.ID}
	if profile.Name != "" {
		fbSet["guestName"] = profile.Name
	}
	_, _ = s.c("feedback").UpdateMany(ctx,
		bson.M{"orderId": orderID, "restaurantId": rest.ID, "guestProfileId": unlinked},
		bson.M{"$set": fbSet},
	)
}

// RegisterGuest creates or updates a guest profile from the menu, checkout, or
// post-order screen without requiring a coupon, and returns a signed token.
func (s *Service) RegisterGuest(ctx context.Context, token string, in RegisterInput) (RecogniseResult, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return RecogniseResult{}, err
	}
	profile, err := s.upsertGuestProfile(ctx, tc.Restaurant.ID, in.Name, in.Phone, in.Email, in.Consent)
	if err != nil {
		return RecogniseResult{}, err
	}
	if !in.OrderID.IsZero() {
		s.linkGuestToOrder(ctx, tc.Restaurant, &profile, in.OrderID, false)
	}
	signed, err := s.signGuest(profile)
	if err != nil {
		return RecogniseResult{}, err
	}
	view, err := s.guestView(ctx, tc.Restaurant, profile, signed)
	return RecogniseResult{Known: true, Token: signed, Guest: view}, err
}

func (s *Service) VerifyOTP(ctx context.Context, token string, in VerifyInput) (RecogniseResult, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return RecogniseResult{}, err
	}
	phone := NormPhone(in.Phone)
	email := NormEmail(in.Email)
	if strings.TrimSpace(in.Code) == "" {
		return RecogniseResult{}, E(400, "Add the code we sent you.")
	}
	target, err := s.otpTargetFor(phone, email)
	if err != nil {
		return RecogniseResult{}, err
	}
	dest := target.dest
	var otp model.OTP
	err = s.c("otp_codes").FindOne(ctx, bson.M{"restaurantId": tc.Restaurant.ID, "destination": dest},
		options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: -1}})).Decode(&otp)
	if errors.Is(err, mongo.ErrNoDocuments) || s.now().After(otp.ExpiresAt) {
		return RecogniseResult{}, E(400, "That code has expired. Ask for a new one.")
	}
	if err != nil {
		return RecogniseResult{}, err
	}
	if otp.Attempts >= 5 {
		return RecogniseResult{}, E(400, "That code doesn't match. Ask for a new one.")
	}
	if hashCode(s.Cfg.JWTSecret, in.Code) != otp.CodeHash {
		_, _ = s.c("otp_codes").UpdateByID(ctx, otp.ID, bson.M{"$inc": bson.M{"attempts": 1}})
		return RecogniseResult{}, E(400, "That code doesn't match. Check it and try again, or ask for a new one.")
	}
	profile, err := s.upsertGuestProfile(ctx, tc.Restaurant.ID, in.Name, phone, email, in.Consent)
	if err != nil {
		return RecogniseResult{}, err
	}
	s.linkGuestToOrder(ctx, tc.Restaurant, &profile, in.OrderID, true)
	signed, err := s.signGuest(profile)
	if err != nil {
		return RecogniseResult{}, err
	}
	view, err := s.guestView(ctx, tc.Restaurant, profile, signed)
	return RecogniseResult{Known: true, Token: signed, Guest: view}, err
}

var allowedFeedbackTags = map[string]bool{
	"food":       true,
	"service":    true,
	"wait_time":  true,
	"atmosphere": true,
	"value":      true,
}

// CleanFeedbackTags filters and deduplicates feedback tags against the known list.
func CleanFeedbackTags(raw []string) []string {
	out := make([]string, 0, len(raw))
	seen := map[string]bool{}
	for _, t := range raw {
		k := strings.ToLower(strings.TrimSpace(t))
		if allowedFeedbackTags[k] && !seen[k] {
			seen[k] = true
			out = append(out, k)
		}
	}
	return out
}

type FeedbackInput struct {
	OrderID   primitive.ObjectID
	GuestID   primitive.ObjectID
	GuestName string
	Rating    int
	Tags      []string
	Comment   string
}

type FeedbackResult struct {
	Feedback        model.Feedback `json:"feedback"`
	Private         bool           `json:"private"`
	Message         string         `json:"message"`
	GoogleReviewURL string         `json:"googleReviewUrl,omitempty"`
}

func (s *Service) LeaveFeedback(ctx context.Context, token string, orderID primitive.ObjectID, rating int, comment string) (FeedbackResult, error) {
	return s.LeaveFeedbackWithInput(ctx, token, FeedbackInput{
		OrderID: orderID,
		Rating:  rating,
		Comment: comment,
	})
}

func (s *Service) LeaveFeedbackWithInput(ctx context.Context, token string, in FeedbackInput) (FeedbackResult, error) {
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return FeedbackResult{}, err
	}
	var order model.Order
	err = s.c("orders").FindOne(ctx, bson.M{"_id": in.OrderID, "restaurantId": tc.Restaurant.ID}).Decode(&order)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return FeedbackResult{}, E(404, "We couldn't find that order.")
	}
	if err != nil {
		return FeedbackResult{}, err
	}
	return s.saveOrderFeedback(ctx, tc.Restaurant, order, in)
}

func (s *Service) GetOrderFeedback(ctx context.Context, restID, orderID primitive.ObjectID) *model.Feedback {
	if orderID.IsZero() {
		return nil
	}
	var fb model.Feedback
	if err := s.c("feedback").FindOne(ctx, bson.M{"restaurantId": restID, "orderId": orderID}).Decode(&fb); err != nil {
		return nil
	}
	fb.Normalize()
	return &fb
}

func (s *Service) GetReceiptFeedback(ctx context.Context, receiptNumber string) (model.Receipt, *model.Feedback, string, error) {
	rec, err := s.ReceiptByRef(ctx, receiptNumber)
	if err != nil {
		return model.Receipt{}, nil, "", err
	}
	rest, err := s.restaurant(ctx, rec.RestaurantID)
	if err != nil {
		return rec, nil, "", err
	}
	fb := s.GetOrderFeedback(ctx, rec.RestaurantID, rec.OrderID)
	return rec, fb, rest.GoogleReviewURL, nil
}

func (s *Service) LeaveFeedbackByReceipt(ctx context.Context, receiptNumber string, in FeedbackInput) (FeedbackResult, error) {
	rec, err := s.ReceiptByRef(ctx, receiptNumber)
	if err != nil {
		return FeedbackResult{}, err
	}
	rest, err := s.restaurant(ctx, rec.RestaurantID)
	if err != nil {
		return FeedbackResult{}, err
	}
	var order model.Order
	err = s.c("orders").FindOne(ctx, bson.M{"_id": rec.OrderID, "restaurantId": rest.ID}).Decode(&order)
	if errors.Is(err, mongo.ErrNoDocuments) {
		// Fall back to receipt metadata if order document is missing.
		order = model.Order{
			ID:             rec.OrderID,
			RestaurantID:   rec.RestaurantID,
			BranchID:       rec.BranchID,
			Number:         rec.Number,
			TableLabel:     rec.TableLabel,
			GuestProfileID: rec.GuestProfileID,
			GuestName:      rec.GuestName,
		}
	} else if err != nil {
		return FeedbackResult{}, err
	}
	return s.saveOrderFeedback(ctx, rest, order, in)
}

func (s *Service) saveOrderFeedback(ctx context.Context, rest model.Restaurant, order model.Order, in FeedbackInput) (FeedbackResult, error) {
	if in.Rating < 1 || in.Rating > 5 {
		return FeedbackResult{}, E(400, "Choose a rating from 1 to 5.")
	}
	comment := strings.TrimSpace(in.Comment)
	if len(comment) > 1000 {
		comment = comment[:1000]
	}
	tags := CleanFeedbackTags(in.Tags)

	guestID := order.GuestProfileID
	guestName := strings.TrimSpace(order.GuestName)
	if guestID.IsZero() && !in.GuestID.IsZero() {
		var p model.GuestProfile
		if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": in.GuestID, "restaurantId": rest.ID}).Decode(&p); err == nil {
			guestID = p.ID
			if guestName == "" {
				guestName = p.Name
			}
		}
	}
	if guestName == "" {
		guestName = strings.TrimSpace(in.GuestName)
	}

	now := s.now()
	low := in.Rating <= 3

	// Upsert one feedback record per order so reloads show the saved rating and guests can edit without creating duplicates.
	var existing model.Feedback
	err := s.c("feedback").FindOne(ctx, bson.M{"restaurantId": rest.ID, "orderId": order.ID}).Decode(&existing)
	var doc model.Feedback
	if err == nil {
		existing.Rating = in.Rating
		existing.Tags = tags
		existing.Comment = comment
		existing.Private = low
		existing.UpdatedAt = &now
		if existing.OrderNumber == "" && order.Number != "" {
			existing.OrderNumber = order.Number
		}
		if existing.GuestProfileID.IsZero() && !guestID.IsZero() {
			existing.GuestProfileID = guestID
		}
		if existing.GuestName == "" && guestName != "" {
			existing.GuestName = guestName
		}
		if low && existing.Status == "seen" && existing.RecoveryCouponCode == "" {
			existing.Status = "open"
		}
		_, uerr := s.c("feedback").UpdateByID(ctx, existing.ID, bson.M{"$set": bson.M{
			"rating":         existing.Rating,
			"tags":           existing.Tags,
			"comment":        existing.Comment,
			"private":        existing.Private,
			"status":         existing.Status,
			"orderNumber":    existing.OrderNumber,
			"guestProfileId": existing.GuestProfileID,
			"guestName":      existing.GuestName,
			"updatedAt":      now,
		}})
		if uerr != nil {
			return FeedbackResult{}, uerr
		}
		doc = existing
	} else if errors.Is(err, mongo.ErrNoDocuments) {
		doc = model.Feedback{
			ID:             primitive.NewObjectID(),
			RestaurantID:   rest.ID,
			BranchID:       order.BranchID,
			OrderID:        order.ID,
			OrderNumber:    order.Number,
			GuestProfileID: guestID,
			TableLabel:     order.TableLabel,
			GuestName:      guestName,
			Rating:         in.Rating,
			Tags:           tags,
			Comment:        comment,
			Private:        low,
			Status:         "open",
			CreatedAt:      now,
		}
		if _, ierr := s.c("feedback").InsertOne(ctx, doc); ierr != nil {
			return FeedbackResult{}, ierr
		}
	} else {
		return FeedbackResult{}, err
	}

	doc.Normalize()
	s.emit(rest.ID, order.TableID, "feedback.created", doc)
	if low {
		return FeedbackResult{
			Feedback: doc,
			Private:  true,
			Message:  "Sorry it wasn't right. We've alerted the manager right away so they can make it right.",
		}, nil
	}
	return FeedbackResult{
		Feedback:        doc,
		Private:         false,
		Message:         "Glad you enjoyed it! Would you share that in a Google review?",
		GoogleReviewURL: rest.GoogleReviewURL,
	}, nil
}

func (s *Service) CallWaiter(ctx context.Context, token, reason string) (model.WaiterCall, string, error) {
	switch reason {
	case model.ReasonWater, model.ReasonBill, model.ReasonHelp:
	default:
		return model.WaiterCall{}, "", E(400, "Choose water, the bill, or help.")
	}
	tc, err := s.TableByToken(ctx, token)
	if err != nil {
		return model.WaiterCall{}, "", err
	}
	// Tapping again while a call is still open doesn't ring the floor twice.
	var open model.WaiterCall
	// Calls nobody closed stop counting after 15 minutes, so a forgotten one
	// never blocks the table.
	if err := s.c("waiter_calls").FindOne(ctx, bson.M{
		"restaurantId": tc.Restaurant.ID, "status": bson.M{"$ne": model.CallDone},
		"createdAt": bson.M{"$gt": s.now().Add(-15 * time.Minute)},
		"tableId":   tc.Table.ID, "reason": reason,
	}).Decode(&open); err == nil {
		return open, "We've already let the team know. Someone will be with you shortly.", nil
	}
	call := model.WaiterCall{
		ID: primitive.NewObjectID(), RestaurantID: tc.Restaurant.ID, BranchID: tc.Branch.ID,
		TableID: tc.Table.ID, TableLabel: tc.Table.Label, Reason: reason,
		Status: model.CallOpen, CreatedAt: s.now(), ResponseSeconds: -1,
	}
	if _, err := s.c("waiter_calls").InsertOne(ctx, call); err != nil {
		return model.WaiterCall{}, "", err
	}
	s.emit(call.RestaurantID, call.TableID, "calls.changed", call)
	msg := "Got it. A waiter is on the way."
	if reason == model.ReasonWater {
		msg = "Got it. Water is on the way."
	}
	if reason == model.ReasonBill {
		msg = "Got it. A waiter is on the way with the bill."
	}
	return call, msg, nil
}

type CallQueue struct {
	Calls                  []model.WaiterCall `json:"calls"`
	AverageResponseSeconds int                `json:"averageResponseSeconds"`
	TotalCalls             int                `json:"totalCalls"`
	OpenCalls              int                `json:"openCalls"`
	ByReason               map[string]int     `json:"byReason"`
}

func (s *Service) ListCalls(ctx context.Context, actor Actor) (CallQueue, error) {
	return s.ListCallsFiltered(ctx, actor, primitive.NilObjectID, time.Time{}, time.Time{})
}

func (s *Service) ListCallsFiltered(ctx context.Context, actor Actor, branchID primitive.ObjectID, from, to time.Time) (CallQueue, error) {
	if err := actor.Need(rbac.CallsView); err != nil {
		return CallQueue{}, err
	}
	effectiveBranch := actor.Branch(branchID)
	filter := bson.M{"restaurantId": actor.RestaurantID}
	if !effectiveBranch.IsZero() {
		filter["branchId"] = effectiveBranch
	}
	if !from.IsZero() || !to.IsZero() {
		rng := bson.M{}
		if !from.IsZero() {
			rng["$gte"] = from
		}
		if !to.IsZero() {
			rng["$lt"] = to
		}
		filter["createdAt"] = rng
	}
	cur, err := s.c("waiter_calls").Find(ctx, filter, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(250))
	if err != nil {
		return CallQueue{}, err
	}
	defer cur.Close(ctx)
	q := CallQueue{
		Calls:    []model.WaiterCall{},
		ByReason: map[string]int{},
	}
	for cur.Next(ctx) {
		var c model.WaiterCall
		if err := cur.Decode(&c); err != nil {
			return CallQueue{}, err
		}
		q.Calls = append(q.Calls, c)
		q.TotalCalls++
		if c.Status == model.CallOpen || c.Status == model.CallAck {
			q.OpenCalls++
		}
		if c.Reason != "" {
			q.ByReason[c.Reason]++
		}
	}
	var agg []struct {
		Avg float64 `bson:"avg"`
	}
	aggMatch := bson.M{
		"restaurantId":    actor.RestaurantID,
		"responseSeconds": bson.M{"$gte": 0},
	}
	if !effectiveBranch.IsZero() {
		aggMatch["branchId"] = effectiveBranch
	}
	if !from.IsZero() || !to.IsZero() {
		rng := bson.M{}
		if !from.IsZero() {
			rng["$gte"] = from
		}
		if !to.IsZero() {
			rng["$lt"] = to
		}
		aggMatch["createdAt"] = rng
	} else {
		aggMatch["createdAt"] = bson.M{"$gte": s.now().Add(-7 * 24 * time.Hour)}
	}
	pipe, err := s.c("waiter_calls").Aggregate(ctx, mongo.Pipeline{
		bson.D{{Key: "$match", Value: aggMatch}},
		bson.D{{Key: "$group", Value: bson.M{"_id": nil, "avg": bson.M{"$avg": "$responseSeconds"}}}},
	})
	if err == nil {
		_ = pipe.All(ctx, &agg)
		if len(agg) > 0 {
			q.AverageResponseSeconds = int(agg[0].Avg + 0.5)
		}
	}
	return q, cur.Err()
}

func (s *Service) AckCall(ctx context.Context, actor Actor, id primitive.ObjectID) (model.WaiterCall, error) {
	return s.moveCall(ctx, actor, id, model.CallAck)
}

func (s *Service) DoneCall(ctx context.Context, actor Actor, id primitive.ObjectID) (model.WaiterCall, error) {
	return s.moveCall(ctx, actor, id, model.CallDone)
}

func (s *Service) moveCall(ctx context.Context, actor Actor, id primitive.ObjectID, status string) (model.WaiterCall, error) {
	if err := actor.Need(rbac.CallsUpdate); err != nil {
		return model.WaiterCall{}, err
	}
	var call model.WaiterCall
	err := s.c("waiter_calls").FindOne(ctx, actor.scoped(bson.M{"_id": id})).Decode(&call)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return call, E(404, "We couldn't find that request.")
	}
	if err != nil {
		return call, err
	}
	now := s.now()
	set := bson.M{"status": status}
	if status == model.CallAck && call.AcknowledgedAt == nil {
		set["acknowledgedAt"] = now
		set["responseSeconds"] = int(now.Sub(call.CreatedAt).Seconds())
		call.AcknowledgedAt = &now
		call.ResponseSeconds = int(now.Sub(call.CreatedAt).Seconds())
	}
	if status == model.CallDone {
		set["doneAt"] = now
		call.DoneAt = &now
		if call.AcknowledgedAt == nil {
			set["acknowledgedAt"] = now
			set["responseSeconds"] = int(now.Sub(call.CreatedAt).Seconds())
		}
	}
	call.Status = status
	_, err = s.c("waiter_calls").UpdateByID(ctx, id, bson.M{"$set": set})
	s.emit(call.RestaurantID, call.TableID, "calls.changed", call)
	return call, err
}

// receiptsForPhones lists receipts for guests with any of these numbers, at
// every restaurant. Only call it once the number has been proven (see receipt_lookup.go).
func (s *Service) receiptsForPhones(ctx context.Context, phones []string) ([]model.Receipt, error) {
	cur, err := s.c("guest_profiles").Find(ctx, bson.M{"phone": bson.M{"$in": phones}})
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	ids := []primitive.ObjectID{}
	for cur.Next(ctx) {
		var p model.GuestProfile
		if err := cur.Decode(&p); err != nil {
			return nil, err
		}
		ids = append(ids, p.ID)
	}
	if len(ids) == 0 {
		return []model.Receipt{}, nil
	}
	rc, err := s.c("receipts").Find(ctx, bson.M{"guestProfileId": bson.M{"$in": ids}}, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(50))
	if err != nil {
		return nil, err
	}
	defer rc.Close(ctx)
	out := []model.Receipt{}
	for rc.Next(ctx) {
		var r model.Receipt
		if err := rc.Decode(&r); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rc.Err()
}

// ReceiptByRef opens a receipt from its public link (see receipt_refs.go).
func (s *Service) ReceiptByRef(ctx context.Context, ref string) (model.Receipt, error) {
	rec, err := s.findReceiptByRef(ctx, ref)
	if err != nil {
		return rec, err
	}
	// Backfill missing brand/contact details on older receipts from the restaurant profile.
	if rec.LogoURL == "" || rec.LogoKey == "" || rec.Phone == "" || rec.ContactEmail == "" || rec.Website == "" {
		if rest, rerr := s.restaurant(ctx, rec.RestaurantID); rerr == nil {
			if rec.LogoURL == "" {
				rec.LogoURL = rest.LogoURL
			}
			if rec.LogoKey == "" {
				rec.LogoKey = rest.LogoKey
			}
			if rec.Phone == "" {
				rec.Phone = rest.Phone
			}
			if rec.ContactEmail == "" {
				rec.ContactEmail = rest.ContactEmail
			}
			if rec.Website == "" {
				rec.Website = rest.Website
			}
		}
	}
	return rec, nil
}

func (s *Service) EnsureReceiptPDF(ctx context.Context, rec *model.Receipt) ([]byte, error) {
	if rec.PDFKey != "" && s.Store != nil {
		r, _, err := s.Store.Open(ctx, rec.PDFKey)
		if err == nil {
			defer r.Close()
			buf := make([]byte, 0, 32*1024)
			tmp := make([]byte, 16*1024)
			for {
				n, err := r.Read(tmp)
				buf = append(buf, tmp[:n]...)
				if err != nil {
					break
				}
			}
			if len(buf) > 4 {
				return buf, nil
			}
		}
	}
	b, err := renderReceipt(ctx, s, *rec)
	if err != nil {
		return nil, err
	}
	if s.Store != nil {
		key := "receipts/" + rec.ID.Hex() + ".pdf"
		if _, err := s.Store.Put(ctx, key, bytesReader(b), "application/pdf"); err == nil {
			rec.PDFKey = key
			_, _ = s.c("receipts").UpdateByID(ctx, rec.ID, bson.M{"$set": bson.M{"pdfKey": key}})
		}
	}
	return b, nil
}
