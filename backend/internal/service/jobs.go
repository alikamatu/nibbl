package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// ProcessDueJobs runs the MongoDB-backed worker once. Jobs are inserted in the
// same transaction as a paid order, then delivered here at least once.
func (s *Service) ProcessDueJobs(ctx context.Context, limit int) (int, error) {
	if limit <= 0 {
		limit = 20
	}
	n := 0
	for i := 0; i < limit; i++ {
		var job model.Job
		err := s.c("jobs").FindOneAndUpdate(ctx,
			bson.M{"status": "pending", "runAt": bson.M{"$lte": s.now()}},
			bson.M{"$set": bson.M{"status": "running"}, "$inc": bson.M{"attempts": 1}},
			options.FindOneAndUpdate().SetSort(bson.D{{Key: "runAt", Value: 1}}).SetReturnDocument(options.Before),
		).Decode(&job)
		if errors.Is(err, mongo.ErrNoDocuments) {
			return n, nil
		}
		if err != nil {
			return n, err
		}
		herr := s.handleJob(ctx, job)
		status := "done"
		errStr := ""
		attempts := job.Attempts + 1
		set := bson.M{}
		if herr != nil {
			errStr = herr.Error()
			if attempts < 5 {
				status = "pending"
				set["runAt"] = s.now().Add(time.Minute)
			} else {
				status = "failed"
			}
		}
		set["status"] = status
		set["lastError"] = errStr
		_, _ = s.c("jobs").UpdateByID(ctx, job.ID, bson.M{"$set": set})
		n++
	}
	return n, nil
}

func (s *Service) RunJobs(ctx context.Context) {
	t := time.NewTicker(2 * time.Second)
	defer t.Stop()
	stockTick := time.NewTicker(60 * time.Second)
	defer stockTick.Stop()
	// Monthly reports go out from 07:00 on the 1st in each restaurant's time
	// zone; checking every 15 minutes is plenty and cheap.
	reportTick := time.NewTicker(15 * time.Minute)
	defer reportTick.Stop()
	s.ProcessDueStockResets(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			_, _ = s.ProcessDueJobs(ctx, 25)
		case <-reportTick.C:
			s.RunMonthlyReports(ctx)
		case <-stockTick.C:
			s.ProcessDueStockResets(ctx)
			s.ExpireUnpaidOnlineOrders(ctx)
		}
	}
}

func (s *Service) handleJob(ctx context.Context, job model.Job) error {
	switch job.Type {
	case "winback.day1", "winback.day7", "winback.day21":
		return s.winback(ctx, job)
	default:
		return fmt.Errorf("unknown job %s", job.Type)
	}
}

func (s *Service) winback(ctx context.Context, job model.Job) error {
	profileID, err := primitive.ObjectIDFromHex(job.Payload["profileId"])
	if err != nil {
		return err
	}
	var profile model.GuestProfile
	if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": profileID}).Decode(&profile); err != nil {
		return err
	}
	if !profile.Consent {
		return nil
	}
	rest, err := s.restaurant(ctx, job.RestaurantID)
	if err != nil {
		return err
	}
	if !model.PlanAtLeast(rest.Plan, model.PlanPro) {
		return nil
	}
	name := profile.Name
	if name == "" {
		name = "there"
	}
	code := job.Payload["couponCode"]
	link := s.Cfg.AppBaseURL + "/c/" + code
	var textOnly string
	switch job.Type {
	case "winback.day1":
		textOnly = fmt.Sprintf("Thanks for visiting %s, %s. Your next-visit coupon is waiting for you.", rest.Name, name)
	case "winback.day7":
		var coupon model.CouponCode
		err := s.c("coupon_codes").FindOne(ctx, bson.M{"restaurantId": rest.ID, "code": code}).Decode(&coupon)
		if err == nil && coupon.Status == model.CouponRedeemed {
			return nil
		}
		textOnly = fmt.Sprintf("Hi %s, your coupon from %s is still unused. Come back and enjoy it.", name, rest.Name)
	case "winback.day21":
		var coupon model.CouponCode
		err := s.c("coupon_codes").FindOne(ctx, bson.M{
			"restaurantId": rest.ID, "guestProfileId": profile.ID, "status": model.CouponIssued,
			"expiresAt": bson.M{"$gt": s.now()},
		}).Decode(&coupon)
		if errors.Is(err, mongo.ErrNoDocuments) {
			pct := rest.WelcomePercent
			if pct <= 0 {
				pct = 10
			}
			issued, ierr := s.insertCode(ctx, rest, profile, true, "percent", int64(pct), rest.WelcomeMinSpend, rest.WelcomeMaxDiscount, false, "winback", fmt.Sprintf("%d%% off", pct), rest.WelcomeDays, s.now())
			if ierr != nil {
				return ierr
			}
			code = issued.Code
			link = s.Cfg.AppBaseURL + "/c/" + code
		}
		textOnly = fmt.Sprintf("It's been a while, %s. We'd love to see you again at %s. Here's a little something for your next visit.", name, rest.Name)
	}
	unsub := ""
	if profile.UnsubToken != "" {
		unsub = s.Cfg.AppBaseURL + "/unsubscribe/" + profile.UnsubToken
	}
	body := textOnly + " " + link
	if unsub != "" {
		body += "\n\nUnsubscribe: " + unsub
	}
	channel := s.preferredPhoneChannel()
	to := profile.Phone
	if to == "" {
		channel = "email"
		to = profile.Email
	}
	if to == "" {
		return nil
	}
	if err := s.ensureMessageMonth(ctx, &rest); err != nil {
		return err
	}
	if rest.MessageCredits <= 0 {
		_ = s.deliverRich(ctx, model.Message{
			RestaurantID: rest.ID, GuestProfileID: profile.ID, Channel: channel, To: to,
			Body: body, Kind: job.Type, Status: "skipped",
		}, nil)
		return nil
	}
	if _, err := s.consumeMessageAllowance(ctx, &rest, 1, true); err != nil {
		_ = s.deliverRich(ctx, model.Message{
			RestaurantID: rest.ID, GuestProfileID: profile.ID, Channel: channel, To: to,
			Body: body, Kind: job.Type, Status: "skipped",
		}, nil)
		return nil
	}
	if channel == "email" {
		m := s.brand().GuestWinback(
			messaging.Person{Name: profile.Name, Email: to},
			rest.Name, job.Type, textOnly, code, link, unsub,
		)
		return s.sendGuestEmail(ctx, rest, profile.ID, primitive.NilObjectID, to, m)
	}
	var tpl *messaging.Template
	if channel == "whatsapp" {
		tpl = &messaging.Template{
			Name:       s.Cfg.WhatsAppTplWinback,
			Language:   s.Cfg.WhatsAppTemplateLang,
			Parameters: []string{name, rest.Name, code},
		}
	}
	return s.deliverRich(ctx, model.Message{
		RestaurantID: rest.ID, GuestProfileID: profile.ID, Channel: channel, To: to, Body: body, Kind: job.Type,
	}, tpl)
}
