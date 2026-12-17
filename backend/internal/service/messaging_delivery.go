package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

// MessagingDeliveryCounts summarizes delivery outcomes for the current billing month.
type MessagingDeliveryCounts struct {
	Total     int `json:"total"`
	Sent      int `json:"sent"`
	Delivered int `json:"delivered"`
	Read      int `json:"read"`
	Failed    int `json:"failed"`
	Logged    int `json:"logged"`
	Skipped   int `json:"skipped"`
	Fallbacks int `json:"fallbacks"`
}

// MessagingSummaryView powers the dashboard messaging allowance, provider status, and top-up UI.
type MessagingSummaryView struct {
	Month            string                   `json:"month"`
	Plan             string                   `json:"plan"`
	PlanName         string                   `json:"planName"`
	CampaignsAllowed bool                     `json:"campaignsAllowed"`
	MonthlyAllowance int                      `json:"monthlyAllowance"`
	MonthlyUsed      int                      `json:"monthlyUsed"`
	MonthlyRemaining int                      `json:"monthlyRemaining"`
	ExtraCredits     int                      `json:"extraCredits"`
	TotalAvailable   int                      `json:"totalAvailable"`
	Providers        messaging.ProviderStatus `json:"providers"`
	Counts           MessagingDeliveryCounts  `json:"counts"`
	Packs            []model.MessagePack      `json:"packs"`
	Webhooks         map[string]string        `json:"webhooks"`
}

func (s *Service) usageMonthFor(rest model.Restaurant) string {
	return s.now().In(locOf(rest.Timezone)).Format("2006-01")
}

// ensureMessageMonth normalizes and rolls over a restaurant's monthly message allowance.
func (s *Service) ensureMessageMonth(ctx context.Context, rest *model.Restaurant) error {
	spec := model.PlanSpecFor(rest.Plan)
	ym := s.usageMonthFor(*rest)

	// Already on the current calendar month: just ensure MessageCredits stays synced.
	if rest.MessageUsageMonth == ym {
		rem := spec.MonthlyMessages - rest.MessagesUsedMonth
		if rem < 0 {
			rem = 0
		}
		if rest.ExtraMessageCredits < 0 {
			rest.ExtraMessageCredits = 0
		}
		rest.MessageCredits = rem + rest.ExtraMessageCredits
		return nil
	}

	var used int
	if rest.MessageUsageMonth == "" {
		// Legacy / freshly-seeded restaurant without month tracking yet: preserve
		// its current MessageCredits balance so no existing quota is lost or inflated.
		if rest.MessageCredits <= 0 {
			used = spec.MonthlyMessages
		} else if rest.MessageCredits < spec.MonthlyMessages {
			used = spec.MonthlyMessages - rest.MessageCredits
		} else {
			used = 0
			extra := rest.MessageCredits - spec.MonthlyMessages
			if extra > rest.ExtraMessageCredits {
				rest.ExtraMessageCredits = extra
			}
		}
	} else {
		// New calendar month: reset monthly usage back to 0 while keeping prepaid ExtraMessageCredits!
		used = 0
	}

	rem := spec.MonthlyMessages - used
	if rem < 0 {
		rem = 0
	}
	totalCredits := rem + rest.ExtraMessageCredits
	set := bson.M{
		"messageUsageMonth":   ym,
		"messagesUsedMonth":   used,
		"extraMessageCredits": rest.ExtraMessageCredits,
		"messageCredits":      totalCredits,
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": set}); err != nil {
		return err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	rest.MessageUsageMonth = ym
	rest.MessagesUsedMonth = used
	rest.MessageCredits = totalCredits
	return nil
}

// consumeMessageAllowance deducts count messages from the restaurant's monthly
// allowance first and then from prepaid ExtraMessageCredits.
//
// When strict is true (campaigns), sending beyond the available allowance is refused
// with HTTP 402 ("message_credits_required") so extra campaign messages are paid for.
// When strict is false (OTP / order-ready alerts), usage is still recorded against the
// monthly counter so alerts never silently break guest flows.
func (s *Service) consumeMessageAllowance(ctx context.Context, rest *model.Restaurant, count int, strict bool) (bool, error) {
	if count <= 0 {
		return true, nil
	}
	if err := s.ensureMessageMonth(ctx, rest); err != nil {
		return false, err
	}
	spec := model.PlanSpecFor(rest.Plan)
	monthlyRem := spec.MonthlyMessages - rest.MessagesUsedMonth
	if monthlyRem < 0 {
		monthlyRem = 0
	}
	extra := rest.ExtraMessageCredits
	if extra < 0 {
		extra = 0
	}
	totalAvail := monthlyRem + extra
	if count > totalAvail {
		if strict {
			short := count - totalAvail
			return false, &OpError{
				Code:   402,
				Reason: "message_credits_required",
				Msg: fmt.Sprintf(
					"This send needs %d messages, but you have %d left (%d monthly + %d extra). Buy an extra message pack (+%d needed) to send.",
					count, totalAvail, monthlyRem, extra, short,
				),
			}
		}
		// Non-strict (transactional OTP / order-ready / win-back):
		// For win-back, callers pass strict=false only if they want overage tracking;
		// win-back checks return value when credits are exhausted.
		if totalAvail == 0 {
			_, _ = s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{
				"$inc": bson.M{"messagesUsedMonth": count},
				"$set": bson.M{"messageCredits": 0},
			})
			s.invalidateRestaurant(ctx, rest.ID)
			rest.MessagesUsedMonth += count
			rest.MessageCredits = 0
			return false, nil
		}
	}

	fromMonthly := count
	if fromMonthly > monthlyRem {
		fromMonthly = monthlyRem
	}
	fromExtra := count - fromMonthly
	if fromExtra > extra {
		fromExtra = extra
	}
	// If non-strict exceeded both, count overflow on messagesUsedMonth.
	overflow := count - fromMonthly - fromExtra
	newUsed := rest.MessagesUsedMonth + fromMonthly + overflow
	newExtra := extra - fromExtra
	newMonthlyRem := spec.MonthlyMessages - newUsed
	if newMonthlyRem < 0 {
		newMonthlyRem = 0
	}
	newTotal := newMonthlyRem + newExtra

	_, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{
		"$set": bson.M{
			"messageUsageMonth":   rest.MessageUsageMonth,
			"messagesUsedMonth":   newUsed,
			"extraMessageCredits": newExtra,
			"messageCredits":      newTotal,
		},
	})
	if err != nil {
		return false, err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	rest.MessagesUsedMonth = newUsed
	rest.ExtraMessageCredits = newExtra
	rest.MessageCredits = newTotal
	return true, nil
}

// preferredPhoneChannel returns "whatsapp" when Meta WhatsApp Cloud API is live
// (with automatic SMS fallback via Router), or "sms" otherwise.
func (s *Service) preferredPhoneChannel() string {
	if r, ok := s.Sender.(*messaging.Router); ok && r.HasWhatsApp() {
		return "whatsapp"
	}
	return "sms"
}

// MessagingProviders returns the active driver for each channel (sms, whatsapp, email).
func (s *Service) MessagingProviders() messaging.ProviderStatus {
	st := messaging.ProviderStatus{SMS: "log", WhatsApp: "log", Email: "log"}
	if rep, ok := s.Sender.(messaging.StatusReporter); ok {
		st = rep.ChannelStatus()
	} else if s.Sender != nil && s.Sender.Name() != "" {
		st.SMS = s.Sender.Name()
	}
	if s.Cfg.ResendAPIKey != "" {
		st.Email = "resend"
	} else if st.Email == "" {
		st.Email = "log"
	}
	return st
}

// deliverRich delivers a message through the configured provider (supporting
// Meta WhatsApp templates, Arkesel SMS, and automatic WhatsApp -> SMS fallback)
// and records full delivery metadata in the messages collection.
func (s *Service) deliverRich(ctx context.Context, msg model.Message, tpl *messaging.Template) error {
	if msg.ID.IsZero() {
		msg.ID = primitive.NewObjectID()
	}
	if msg.CreatedAt.IsZero() {
		msg.CreatedAt = s.now()
	}
	if msg.Status == "skipped" {
		_, err := s.c("messages").InsertOne(ctx, msg)
		return err
	}
	if msg.Channel == "email" {
		rest, _ := s.restaurant(ctx, msg.RestaurantID)
		name := rest.Name
		if name == "" {
			name = "Nibbl"
		}
		m := s.brand().CampaignNewsletter(messaging.Person{Email: msg.To}, name, name, msg.Body, "", "", "")
		if msg.Kind != "" {
			m.Kind = msg.Kind
		}
		return s.sendGuestEmail(ctx, rest, msg.GuestProfileID, msg.CampaignID, msg.To, m)
	}
	if s.Sender == nil {
		msg.Status = "logged"
		msg.Provider = "log"
		msg.ProviderRef = "log"
	} else if rp, ok := s.Sender.(messaging.RichProvider); ok {
		res, err := rp.SendRich(ctx, messaging.Outbound{
			Channel:  msg.Channel,
			To:       msg.To,
			Body:     msg.Body,
			Kind:     msg.Kind,
			Template: tpl,
		})
		if res.Channel != "" {
			msg.Channel = res.Channel
		}
		if res.Provider != "" {
			msg.Provider = res.Provider
		}
		msg.FallbackFrom = res.FallbackFrom
		msg.FallbackError = res.FallbackError
		if err != nil {
			msg.Status = "failed"
			msg.Error = err.Error()
		} else {
			msg.Status = res.Status
			if msg.Status == "" {
				msg.Status = "sent"
			}
			msg.ProviderRef = res.ProviderRef
		}
	} else {
		ref, err := s.Sender.Send(ctx, msg.Channel, msg.To, msg.Body)
		msg.Provider = s.Sender.Name()
		if err != nil {
			msg.Status = "failed"
			msg.Error = err.Error()
		} else {
			if ref == "log" || msg.Provider == "log" {
				msg.Status = "logged"
			} else {
				msg.Status = "sent"
			}
			msg.ProviderRef = ref
		}
	}
	_, err := s.c("messages").InsertOne(ctx, msg)
	return err
}

// notifyOrderReady alerts the guest by WhatsApp (with automatic SMS fallback) or
// Arkesel SMS when the kitchen marks their order ready.
func (s *Service) notifyOrderReady(ctx context.Context, order model.Order) {
	if order.GuestProfileID.IsZero() || order.OrderType() == model.OrderTypeDelivery {
		return // delivery customers hear when it's on its way instead
	}
	var profile model.GuestProfile
	if err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": order.GuestProfileID, "restaurantId": order.RestaurantID}).Decode(&profile); err != nil {
		return
	}
	rest, err := s.restaurant(ctx, order.RestaurantID)
	if err != nil {
		return
	}
	name := strings.TrimSpace(profile.Name)
	if name == "" {
		name = "there"
	}
	orderRef := order.Number
	if orderRef == "" {
		orderRef = order.TableLabel
	}
	if profile.Phone != "" {
		_, _ = s.consumeMessageAllowance(ctx, &rest, 1, false)
		body := fmt.Sprintf("Hi %s, your order %s at %s is ready (%s)!", name, orderRef, rest.Name, order.TableLabel)
		if order.OrderType() == model.OrderTypePickup {
			body = fmt.Sprintf("Hi %s, your order %s at %s is ready to collect.", name, orderRef, rest.Name)
		}
		tpl := &messaging.Template{
			Name:       s.Cfg.WhatsAppTplOrderReady,
			Language:   s.Cfg.WhatsAppTemplateLang,
			Parameters: []string{name, orderRef, rest.Name},
		}
		if err := s.deliverRich(ctx, model.Message{
			RestaurantID:   rest.ID,
			GuestProfileID: profile.ID,
			OrderID:        order.ID,
			Channel:        s.preferredPhoneChannel(),
			To:             profile.Phone,
			Body:           body,
			Kind:           "order_ready",
		}, tpl); err != nil {
			log.Printf("order ready notice (%s): %v", order.ID.Hex(), err)
		}
		return
	}
	if profile.Email != "" {
		_, _ = s.consumeMessageAllowance(ctx, &rest, 1, false)
		m := s.brand().CampaignNewsletter(
			messaging.Person{Name: profile.Name, Email: profile.Email},
			rest.Name,
			fmt.Sprintf("Your order %s is ready!", orderRef),
			fmt.Sprintf("Hi %s, your order %s for %s is ready at %s.", name, orderRef, order.TableLabel, rest.Name),
			"", "", "",
		)
		m.Kind = "order_ready"
		_ = s.sendGuestEmail(ctx, rest, profile.ID, primitive.NilObjectID, profile.Email, m)
	}
}

func messageStatusRank(status string) int {
	switch status {
	case "logged":
		return 1
	case "sent":
		return 2
	case "delivered":
		return 3
	case "read":
		return 4
	case "failed", "bounced", "complained":
		return 5
	default:
		return 0
	}
}

func (s *Service) updateMessageDelivery(ctx context.Context, providerRef, nextStatus, errMsg string) (*model.Message, error) {
	if providerRef == "" || nextStatus == "" {
		return nil, nil
	}
	var msg model.Message
	err := s.c("messages").FindOne(ctx, bson.M{"providerRef": providerRef}).Decode(&msg)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	// Never regress out-of-order webhooks (e.g. "delivered" arriving after "read").
	if nextStatus != "failed" && messageStatusRank(nextStatus) <= messageStatusRank(msg.Status) {
		return &msg, nil
	}
	now := s.now()
	set := bson.M{"status": nextStatus, "updatedAt": now}
	if errMsg != "" {
		set["error"] = errMsg
	}
	if nextStatus == "delivered" && msg.DeliveredAt == nil {
		set["deliveredAt"] = now
		msg.DeliveredAt = &now
	}
	if nextStatus == "read" {
		if msg.DeliveredAt == nil {
			set["deliveredAt"] = now
			msg.DeliveredAt = &now
		}
		set["readAt"] = now
		msg.ReadAt = &now
	}
	if _, err := s.c("messages").UpdateByID(ctx, msg.ID, bson.M{"$set": set}); err != nil {
		return nil, err
	}
	msg.Status = nextStatus
	if errMsg != "" {
		msg.Error = errMsg
	}
	return &msg, nil
}

// ApplyArkeselWebhook processes an Arkesel SMS v2 delivery receipt callback.
func (s *Service) ApplyArkeselWebhook(ctx context.Context, body []byte, sigHeader, token, queryID, queryStatus string) error {
	if !messaging.VerifyArkeselWebhook(s.Cfg.ArkeselWebhookSecret, body, sigHeader, token) {
		return E(401, "Arkesel webhook signature could not be verified.")
	}
	ref := strings.TrimSpace(queryID)
	rawStatus := strings.TrimSpace(queryStatus)
	errDetail := ""

	if len(body) > 0 {
		var payload struct {
			ID        string `json:"id"`
			SMSID     string `json:"sms_id"`
			MessageID string `json:"message_id"`
			Status    string `json:"status"`
			Error     string `json:"error"`
			Reason    string `json:"reason"`
			Data      struct {
				ID     string `json:"id"`
				SMSID  string `json:"sms_id"`
				Status string `json:"status"`
			} `json:"data"`
		}
		if err := json.Unmarshal(body, &payload); err == nil {
			for _, candidate := range []string{payload.SMSID, payload.ID, payload.MessageID, payload.Data.SMSID, payload.Data.ID} {
				if ref == "" && strings.TrimSpace(candidate) != "" {
					ref = strings.TrimSpace(candidate)
				}
			}
			for _, candidate := range []string{payload.Status, payload.Data.Status} {
				if rawStatus == "" && strings.TrimSpace(candidate) != "" {
					rawStatus = strings.TrimSpace(candidate)
				}
			}
			if payload.Error != "" {
				errDetail = payload.Error
			} else if payload.Reason != "" {
				errDetail = payload.Reason
			}
		}
	}
	norm := messaging.NormalizeArkeselStatus(rawStatus)
	if ref == "" || norm == "" {
		return nil
	}
	_, err := s.updateMessageDelivery(ctx, ref, norm, errDetail)
	return err
}

// ApplyWhatsAppWebhook verifies and processes Meta WhatsApp Cloud API delivery
// status webhooks (sent, delivered, read, failed). If a WhatsApp message fails
// asynchronously and Arkesel SMS is configured, it automatically falls back to SMS once.
func (s *Service) ApplyWhatsAppWebhook(ctx context.Context, body []byte, sigHeader string) error {
	if s.Cfg.WhatsAppAppSecret != "" {
		if !messaging.VerifyMetaSignature(s.Cfg.WhatsAppAppSecret, body, sigHeader) {
			return E(401, "WhatsApp webhook signature could not be verified.")
		}
	}
	updates, err := messaging.ParseWhatsAppWebhook(body)
	if err != nil {
		return E(400, "Could not parse WhatsApp webhook.")
	}
	for _, u := range updates {
		msg, err := s.updateMessageDelivery(ctx, u.ID, u.Status, u.Error)
		if err != nil {
			return err
		}
		if msg == nil || u.Status != "failed" || msg.Channel != "whatsapp" {
			continue
		}
		// Trigger asynchronous SMS fallback once if live SMS is available.
		r, ok := s.Sender.(*messaging.Router)
		if !ok || !r.HasSMS() || !msg.FallbackMessageID.IsZero() {
			continue
		}
		fbID := primitive.NewObjectID()
		// Atomically claim fallback so duplicate Meta webhook deliveries never double-SMS.
		res, uerr := s.c("messages").UpdateOne(ctx,
			bson.M{"_id": msg.ID, "fallbackMessageId": bson.M{"$exists": false}},
			bson.M{"$set": bson.M{"fallbackMessageId": fbID}},
		)
		if uerr != nil || res.ModifiedCount == 0 {
			continue
		}
		fb := model.Message{
			ID:             fbID,
			RestaurantID:   msg.RestaurantID,
			CampaignID:     msg.CampaignID,
			GuestProfileID: msg.GuestProfileID,
			OrderID:        msg.OrderID,
			Channel:        "sms",
			To:             msg.To,
			Body:           msg.Body,
			Kind:           msg.Kind,
			FallbackFrom:   "whatsapp",
			FallbackError:  u.Error,
			CreatedAt:      s.now(),
		}
		if fb.FallbackError == "" {
			fb.FallbackError = "WhatsApp delivery failed"
		}
		if derr := s.deliverRich(ctx, fb, nil); derr != nil {
			log.Printf("whatsapp async sms fallback (%s): %v", msg.ID.Hex(), derr)
		}
	}
	return nil
}

// MessagingSummary returns current-month allowance usage, extra credits, live
// provider readiness, delivery status counts, and extra message pack options.
func (s *Service) MessagingSummary(ctx context.Context, actor Actor) (MessagingSummaryView, error) {
	if err := actor.NeedAny(rbac.CampaignsView, rbac.SettingsView); err != nil {
		return MessagingSummaryView{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return MessagingSummaryView{}, err
	}
	if err := s.ensureMessageMonth(ctx, &rest); err != nil {
		return MessagingSummaryView{}, err
	}
	spec := model.PlanSpecFor(rest.Plan)
	start, end := monthBounds(s.now(), rest.Timezone)
	cur, err := s.c("messages").Find(ctx, bson.M{
		"restaurantId": rest.ID,
		"createdAt":    bson.M{"$gte": start, "$lt": end},
	})
	if err != nil {
		return MessagingSummaryView{}, err
	}
	defer cur.Close(ctx)
	var counts MessagingDeliveryCounts
	for cur.Next(ctx) {
		var m model.Message
		if err := cur.Decode(&m); err != nil {
			return MessagingSummaryView{}, err
		}
		counts.Total++
		if m.FallbackFrom != "" {
			counts.Fallbacks++
		}
		switch m.Status {
		case "delivered":
			counts.Delivered++
		case "read":
			counts.Read++
		case "sent":
			counts.Sent++
		case "failed", "bounced", "complained":
			counts.Failed++
		case "skipped":
			counts.Skipped++
		default:
			counts.Logged++
		}
	}
	monthlyRem := spec.MonthlyMessages - rest.MessagesUsedMonth
	if monthlyRem < 0 {
		monthlyRem = 0
	}
	baseAPI := strings.TrimRight(s.Cfg.APIPublicURL, "/")
	return MessagingSummaryView{
		Month:            rest.MessageUsageMonth,
		Plan:             rest.Plan,
		PlanName:         spec.Name,
		CampaignsAllowed: spec.CampaignsAllowed,
		MonthlyAllowance: spec.MonthlyMessages,
		MonthlyUsed:      rest.MessagesUsedMonth,
		MonthlyRemaining: monthlyRem,
		ExtraCredits:     rest.ExtraMessageCredits,
		TotalAvailable:   monthlyRem + rest.ExtraMessageCredits,
		Providers:        s.MessagingProviders(),
		Counts:           counts,
		Packs:            model.AllMessagePacks(),
		Webhooks: map[string]string{
			"arkesel":  baseAPI + "/api/webhooks/arkesel",
			"whatsapp": baseAPI + "/api/webhooks/whatsapp",
		},
	}, nil
}
