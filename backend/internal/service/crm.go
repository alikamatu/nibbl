package service

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func effectiveTags(p model.GuestProfile, now time.Time) []string {
	auto := "new"
	if p.VisitCount >= 2 {
		auto = "regular"
	}
	if p.LastVisit != nil && now.Sub(*p.LastVisit) > 30*24*time.Hour {
		auto = "lapsed"
	}
	out := []string{auto}
	seen := map[string]bool{auto: true}
	for _, t := range p.Tags {
		if t == "new" || t == "regular" || t == "lapsed" || seen[t] || t == "" {
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	return out
}

func (s *Service) ListCustomers(ctx context.Context, actor Actor, q, tag string) ([]model.GuestProfile, error) {
	return s.ListCustomersFiltered(ctx, actor, q, tag, "", primitive.NilObjectID, time.Time{}, time.Time{})
}

func (s *Service) ListCustomersFiltered(ctx context.Context, actor Actor, q, tag, sortBy string, branchID primitive.ObjectID, from, to time.Time) ([]model.GuestProfile, error) {
	if err := actor.Need(rbac.CustomersView); err != nil {
		return nil, err
	}
	effectiveBranch := actor.Branch(branchID)
	hasOrderScope := !effectiveBranch.IsZero() || !from.IsZero() || !to.IsZero()

	type guestScopeAgg struct {
		visits int
		spend  int64
		last   time.Time
	}
	scopedGuests := map[primitive.ObjectID]*guestScopeAgg{}
	if hasOrderScope {
		ordFilter := bson.M{
			"restaurantId":   actor.RestaurantID,
			"guestProfileId": bson.M{"$ne": primitive.NilObjectID},
			"status":         bson.M{"$ne": model.OrderCancelled},
		}
		if !effectiveBranch.IsZero() {
			ordFilter["branchId"] = effectiveBranch
		}
		if !from.IsZero() || !to.IsZero() {
			rng := bson.M{}
			if !from.IsZero() {
				rng["$gte"] = from
			}
			if !to.IsZero() {
				rng["$lt"] = to
			}
			ordFilter["createdAt"] = rng
		}
		ordCur, err := s.c("orders").Find(ctx, ordFilter, options.Find().SetProjection(bson.M{
			"guestProfileId": 1, "paymentStatus": 1, "total": 1, "createdAt": 1,
		}))
		if err != nil {
			return nil, err
		}
		defer ordCur.Close(ctx)
		for ordCur.Next(ctx) {
			var row struct {
				GuestProfileID primitive.ObjectID `bson:"guestProfileId"`
				PaymentStatus  string             `bson:"paymentStatus"`
				Total          int64              `bson:"total"`
				CreatedAt      time.Time          `bson:"createdAt"`
			}
			if err := ordCur.Decode(&row); err != nil {
				return nil, err
			}
			if row.GuestProfileID.IsZero() {
				continue
			}
			agg := scopedGuests[row.GuestProfileID]
			if agg == nil {
				agg = &guestScopeAgg{}
				scopedGuests[row.GuestProfileID] = agg
			}
			agg.visits++
			if row.PaymentStatus == model.PayPaid {
				agg.spend += row.Total
			}
			if row.CreatedAt.After(agg.last) {
				agg.last = row.CreatedAt
			}
		}
		if err := ordCur.Err(); err != nil {
			return nil, err
		}
		if len(scopedGuests) == 0 {
			return []model.GuestProfile{}, nil
		}
	}

	profileFilter := bson.M{"restaurantId": actor.RestaurantID}
	if hasOrderScope {
		ids := make([]primitive.ObjectID, 0, len(scopedGuests))
		for id := range scopedGuests {
			ids = append(ids, id)
		}
		profileFilter["_id"] = bson.M{"$in": ids}
	}
	cur, err := s.c("guest_profiles").Find(ctx, profileFilter,
		options.Find().SetSort(bson.D{{Key: "lastVisit", Value: -1}, {Key: "createdAt", Value: -1}}))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	q = strings.ToLower(strings.TrimSpace(q))
	out := []model.GuestProfile{}
	now := s.now()
	for cur.Next(ctx) {
		var p model.GuestProfile
		if err := cur.Decode(&p); err != nil {
			return nil, err
		}
		if hasOrderScope {
			if agg := scopedGuests[p.ID]; agg != nil {
				p.VisitCount = agg.visits
				p.TotalSpend = agg.spend
				if !agg.last.IsZero() {
					t := agg.last
					p.LastVisit = &t
				}
			}
		}
		p.Tags = effectiveTags(p, now)
		p.Normalize()
		if tag != "" && !hasTag(p.Tags, tag) {
			continue
		}
		if q != "" {
			blob := strings.ToLower(p.Name + " " + p.Phone + " " + p.Email)
			if !strings.Contains(blob, q) {
				continue
			}
		}
		out = append(out, p)
	}
	if err := cur.Err(); err != nil {
		return nil, err
	}
	switch strings.ToLower(strings.TrimSpace(sortBy)) {
	case "spend":
		sort.Slice(out, func(i, j int) bool {
			if out[i].TotalSpend != out[j].TotalSpend {
				return out[i].TotalSpend > out[j].TotalSpend
			}
			return out[i].VisitCount > out[j].VisitCount
		})
	case "visits":
		sort.Slice(out, func(i, j int) bool {
			if out[i].VisitCount != out[j].VisitCount {
				return out[i].VisitCount > out[j].VisitCount
			}
			return out[i].TotalSpend > out[j].TotalSpend
		})
	default:
		sort.Slice(out, func(i, j int) bool {
			ti := out[i].CreatedAt
			if out[i].LastVisit != nil {
				ti = *out[i].LastVisit
			}
			tj := out[j].CreatedAt
			if out[j].LastVisit != nil {
				tj = *out[j].LastVisit
			}
			return ti.After(tj)
		})
	}
	return out, nil
}

func hasTag(tags []string, want string) bool {
	for _, t := range tags {
		if t == want {
			return true
		}
	}
	return false
}

func (s *Service) GetCustomer(ctx context.Context, actor Actor, id primitive.ObjectID) (model.GuestProfile, []model.Order, error) {
	if err := actor.Need(rbac.CustomersView); err != nil {
		return model.GuestProfile{}, nil, err
	}
	var p model.GuestProfile
	err := s.c("guest_profiles").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&p)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return p, nil, E(404, "We couldn't find that customer.")
	}
	if err != nil {
		return p, nil, err
	}
	p.Tags = effectiveTags(p, s.now())
	p.Normalize()
	orders, err := listAll[model.Order](ctx, s.c("orders"), bson.M{"restaurantId": actor.RestaurantID, "guestProfileId": id})
	return p, orders, err
}

type CustomerPatch struct {
	Name    *string  `json:"name"`
	Consent *bool    `json:"consent"`
	Tags    []string `json:"tags"`
}

func (s *Service) UpdateCustomer(ctx context.Context, actor Actor, id primitive.ObjectID, in CustomerPatch) (model.GuestProfile, error) {
	if err := actor.Need(rbac.CustomersUpdate); err != nil {
		return model.GuestProfile{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.GuestProfile{}, err
	}
	if len(in.Tags) > 0 {
		if err := s.requirePlan(rest, model.PlanGrowth); err != nil {
			return model.GuestProfile{}, err
		}
	}
	var p model.GuestProfile
	err = s.c("guest_profiles").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&p)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return p, E(404, "We couldn't find that customer.")
	}
	if err != nil {
		return p, err
	}
	set := bson.M{}
	if in.Name != nil {
		set["name"] = strings.TrimSpace(*in.Name)
		p.Name = strings.TrimSpace(*in.Name)
	}
	if in.Consent != nil {
		set["consent"] = *in.Consent
		p.Consent = *in.Consent
	}
	if in.Tags != nil {
		set["tags"] = in.Tags
		p.Tags = in.Tags
	}
	if len(set) > 0 {
		_, err = s.c("guest_profiles").UpdateByID(ctx, id, bson.M{"$set": set})
	}
	p.Tags = effectiveTags(p, s.now())
	return p, err
}

type CampaignInput struct {
	Name     string `json:"name"`
	Channel  string `json:"channel"`
	Audience string `json:"audience"`
	Body     string `json:"body"`
}

func (s *Service) SendCampaign(ctx context.Context, actor Actor, in CampaignInput) (model.Campaign, error) {
	if err := actor.Need(rbac.CampaignsSend); err != nil {
		return model.Campaign{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Campaign{}, err
	}
	if err := s.requirePlan(rest, model.PlanGrowth); err != nil {
		return model.Campaign{}, err
	}
	switch in.Channel {
	case "sms", "whatsapp", "email":
	default:
		return model.Campaign{}, E(400, "Choose SMS, WhatsApp or email.")
	}
	if strings.TrimSpace(in.Body) == "" {
		return model.Campaign{}, E(400, "Write the message first.")
	}
	people, err := s.ListCustomers(ctx, actor, "", "")
	if err != nil {
		return model.Campaign{}, err
	}
	var targets []model.GuestProfile
	for _, p := range people {
		if !p.Consent {
			continue
		}
		if in.Audience != "" && in.Audience != "all" && !hasTag(p.Tags, in.Audience) {
			continue
		}
		if in.Channel == "email" && p.Email == "" {
			continue
		}
		if in.Channel != "email" && p.Phone == "" {
			continue
		}
		targets = append(targets, p)
	}
	if len(targets) == 0 {
		return model.Campaign{}, E(400, "No customers with consent match that audience.")
	}
	if _, err := s.consumeMessageAllowance(ctx, &rest, len(targets), true); err != nil {
		return model.Campaign{}, err
	}
	camp := model.Campaign{
		ID: primitive.NewObjectID(), RestaurantID: rest.ID, Name: in.Name, Channel: in.Channel,
		Audience: in.Audience, Body: in.Body, Status: "sent", Sent: len(targets), CreatedAt: s.now(),
	}
	if camp.Name == "" {
		camp.Name = "Campaign"
	}
	if _, err := s.c("campaigns").InsertOne(ctx, camp); err != nil {
		return camp, err
	}
	for _, p := range targets {
		unsub := ""
		if p.UnsubToken != "" {
			unsub = s.Cfg.AppBaseURL + "/unsubscribe/" + p.UnsubToken
		}
		personalized := personalize(in.Body, p, rest)
		if in.Channel == "email" {
			ctaLabel := ""
			if rest.Website != "" {
				ctaLabel = "Visit " + rest.Name
			}
			m := s.brand().CampaignNewsletter(
				messaging.Person{Name: p.Name, Email: p.Email},
				rest.Name, camp.Name, personalized, ctaLabel, rest.Website, unsub,
			)
			_ = s.sendGuestEmail(ctx, rest, p.ID, camp.ID, p.Email, m)
			continue
		}
		body := personalized
		if unsub != "" {
			body += "\n\nUnsubscribe: " + unsub
		}
		var tpl *messaging.Template
		if in.Channel == "whatsapp" {
			tpl = &messaging.Template{
				Name:       s.Cfg.WhatsAppTplCampaign,
				Language:   s.Cfg.WhatsAppTemplateLang,
				Parameters: []string{rest.Name, personalized},
			}
		}
		_ = s.deliverRich(ctx, model.Message{
			RestaurantID: rest.ID, CampaignID: camp.ID, GuestProfileID: p.ID,
			Channel: in.Channel, To: p.Phone, Body: body, Kind: "campaign",
		}, tpl)
	}
	return camp, nil
}

func personalize(body string, p model.GuestProfile, rest model.Restaurant) string {
	name := p.Name
	if name == "" {
		name = "there"
	}
	body = strings.ReplaceAll(body, "{{name}}", name)
	body = strings.ReplaceAll(body, "{{restaurant}}", rest.Name)
	return body
}

func (s *Service) ListCampaigns(ctx context.Context, actor Actor) ([]model.Campaign, error) {
	if err := actor.Need(rbac.CampaignsView); err != nil {
		return nil, err
	}
	return listAll[model.Campaign](ctx, s.c("campaigns"), bson.M{"restaurantId": actor.RestaurantID})
}

func (s *Service) ListMessages(ctx context.Context, actor Actor) ([]model.Message, error) {
	if err := actor.Need(rbac.CampaignsView); err != nil {
		return nil, err
	}
	return listAll[model.Message](ctx, s.c("messages"), bson.M{"restaurantId": actor.RestaurantID})
}

func (s *Service) Unsubscribe(ctx context.Context, token string) error {
	res, err := s.c("guest_profiles").UpdateOne(ctx, bson.M{"unsubToken": token}, bson.M{"$set": bson.M{"consent": false}})
	if err != nil {
		return err
	}
	if res.MatchedCount == 0 {
		return E(404, "That unsubscribe link doesn't match.")
	}
	return nil
}

func (s *Service) ListFeedback(ctx context.Context, actor Actor) ([]model.Feedback, error) {
	return s.ListFeedbackFiltered(ctx, actor, primitive.NilObjectID, time.Time{}, time.Time{})
}

func (s *Service) ListFeedbackFiltered(ctx context.Context, actor Actor, branchID primitive.ObjectID, from, to time.Time) ([]model.Feedback, error) {
	if err := actor.Need(rbac.FeedbackView); err != nil {
		return nil, err
	}
	filter := bson.M{"restaurantId": actor.RestaurantID}
	if b := actor.Branch(branchID); !b.IsZero() {
		filter["branchId"] = b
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
	rows, err := listAll[model.Feedback](ctx, s.c("feedback"), filter, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}))
	if err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].Normalize()
	}
	return rows, nil
}

func (s *Service) SeeFeedback(ctx context.Context, actor Actor, id primitive.ObjectID) error {
	if err := actor.Need(rbac.FeedbackUpdate); err != nil {
		return err
	}
	now := s.now()
	res, err := s.c("feedback").UpdateOne(ctx,
		bson.M{"_id": id, "restaurantId": actor.RestaurantID},
		bson.M{"$set": bson.M{"status": "seen", "resolvedAt": now, "updatedAt": now}},
	)
	if err != nil {
		return err
	}
	if res.MatchedCount == 0 {
		return E(404, "We couldn't find that note.")
	}
	return nil
}

type FeedbackPatchInput struct {
	Status    string `json:"status"`    // "seen" or "open" (optional)
	StaffNote string `json:"staffNote"` // internal manager note
}

func (s *Service) UpdateFeedback(ctx context.Context, actor Actor, id primitive.ObjectID, in FeedbackPatchInput) (model.Feedback, error) {
	if err := actor.Need(rbac.FeedbackUpdate); err != nil {
		return model.Feedback{}, err
	}
	var doc model.Feedback
	err := s.c("feedback").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return doc, E(404, "We couldn't find that note.")
	}
	if err != nil {
		return doc, err
	}
	now := s.now()
	note := strings.TrimSpace(in.StaffNote)
	if len(note) > 600 {
		note = note[:600]
	}
	doc.StaffNote = note
	doc.UpdatedAt = &now
	set := bson.M{"staffNote": note, "updatedAt": now}
	if in.Status == "seen" || in.Status == "open" {
		doc.Status = in.Status
		set["status"] = in.Status
		if in.Status == "seen" {
			doc.ResolvedAt = &now
			set["resolvedAt"] = now
		}
	}
	if _, err := s.c("feedback").UpdateByID(ctx, doc.ID, bson.M{"$set": set}); err != nil {
		return doc, err
	}
	doc.Normalize()
	return doc, nil
}

func (s *Service) SearchReceipts(ctx context.Context, actor Actor, q, table string, from, to time.Time) ([]model.Receipt, error) {
	return s.SearchReceiptsFiltered(ctx, actor, q, table, "", primitive.NilObjectID, from, to)
}

func (s *Service) SearchReceiptsFiltered(ctx context.Context, actor Actor, q, table, method string, branchID primitive.ObjectID, from, to time.Time) ([]model.Receipt, error) {
	if err := actor.Need(rbac.ReceiptsView); err != nil {
		return nil, err
	}
	filter := bson.M{"restaurantId": actor.RestaurantID}
	if b := actor.Branch(branchID); !b.IsZero() {
		filter["branchId"] = b
	}
	if table != "" {
		filter["tableLabel"] = table
	}
	if m := strings.ToLower(strings.TrimSpace(method)); m != "" && m != "all" {
		if m == "mobile_money" || m == "momo" {
			filter["paymentMethod"] = bson.M{"$in": []string{"mobile_money", "momo"}}
		} else {
			filter["paymentMethod"] = m
		}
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
	recs, err := listAll[model.Receipt](ctx, s.c("receipts"), filter, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}).SetLimit(500))
	if err != nil || q == "" {
		return recs, err
	}
	q = strings.ToLower(q)
	out := []model.Receipt{}
	for _, r := range recs {
		if strings.Contains(strings.ToLower(r.Number+" "+r.GuestName+" "+r.TableLabel), q) {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *Service) ResendReceipt(ctx context.Context, actor Actor, id primitive.ObjectID, channel string) error {
	if err := actor.Need(rbac.ReceiptsSend); err != nil {
		return err
	}
	var rec model.Receipt
	err := s.c("receipts").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&rec)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return E(404, "We couldn't find that receipt.")
	}
	if err != nil {
		return err
	}
	var profile model.GuestProfile
	if !rec.GuestProfileID.IsZero() {
		_ = s.c("guest_profiles").FindOne(ctx, bson.M{"_id": rec.GuestProfileID}).Decode(&profile)
	}
	to := profile.Email
	if channel == "" {
		channel = "email"
	}
	if channel != "email" {
		to = profile.Phone
	}
	if to == "" {
		return E(400, "This guest has no "+channel+" on file.")
	}
	link := s.Cfg.AppBaseURL + "/r/" + rec.Number
	unsub := ""
	if profile.UnsubToken != "" {
		unsub = s.Cfg.AppBaseURL + "/unsubscribe/" + profile.UnsubToken
	}
	if channel == "email" {
		rest, _ := s.restaurant(ctx, rec.RestaurantID)
		if rest.Name == "" {
			rest.Name = rec.RestaurantName
		}
		m := s.brand().GuestReceipt(
			messaging.Person{Name: profile.Name, Email: to},
			rest.Name, rec.Number, rec.TableLabel, money.Format(rec.Total, rec.Currency), link, unsub,
		)
		return s.sendGuestEmail(ctx, rest, profile.ID, primitive.NilObjectID, to, m)
	}
	body := "Thanks for dining at " + rec.RestaurantName + ". Your receipt " + rec.Number + " is here: " + link
	if unsub != "" {
		body += "\n\nUnsubscribe: " + unsub
	}
	if rest, rerr := s.restaurant(ctx, rec.RestaurantID); rerr == nil {
		_, _ = s.consumeMessageAllowance(ctx, &rest, 1, false)
	}
	var tpl *messaging.Template
	if channel == "whatsapp" {
		tpl = &messaging.Template{
			Name:       s.Cfg.WhatsAppTplReceipt,
			Language:   s.Cfg.WhatsAppTemplateLang,
			Parameters: []string{rec.RestaurantName, rec.Number, link},
		}
	}
	return s.deliverRich(ctx, model.Message{
		RestaurantID: rec.RestaurantID, GuestProfileID: profile.ID, Channel: channel, To: to, Body: body, Kind: "receipt",
	}, tpl)
}
