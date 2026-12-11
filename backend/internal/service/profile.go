package service

import (
	"bytes"
	"context"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // timezone names work without the OS database

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/media"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// ProfileInput updates only the fields that are set.
type ProfileInput struct {
	Name             *string           `json:"name"`
	Description      *string           `json:"description"`
	BrandColor       *string           `json:"brandColor"`
	BrandAccent      *string           `json:"brandAccent"`
	BrandSurface     *string           `json:"brandSurface"`
	Phone            *string           `json:"phone"`
	ContactEmail     *string           `json:"contactEmail"`
	WhatsApp         *string           `json:"whatsapp"`
	Address          *string           `json:"address"`
	Website          *string           `json:"website"`
	MapsURL          *string           `json:"mapsUrl"`
	GoogleReviewURL  *string           `json:"googleReviewUrl"`
	Socials          *model.Socials    `json:"socials"`
	Hours            *[]model.DayHours `json:"hours"`
	Timezone         *string           `json:"timezone"`
	ServiceChargeBps *int              `json:"serviceChargeBps"`
	TaxBps           *int              `json:"taxBps"`
	TaxLabel         *string           `json:"taxLabel"`
}

var (
	phoneRe = regexp.MustCompile(`^\+?[0-9 ()-]{6,24}$`)
	clockRe = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)
	handle  = regexp.MustCompile(`^@?[A-Za-z0-9._-]{1,60}$`)
	hexRe   = regexp.MustCompile(`^#?[0-9A-Fa-f]{6}$`)
)

func cleanHexColor(raw, field string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return "", nil
	}
	if !hexRe.MatchString(v) {
		return "", E(400, field+" should be a 6-digit hex color like #2E5BFF.")
	}
	v = strings.TrimPrefix(v, "#")
	return "#" + strings.ToUpper(v), nil
}

func cleanSurface(raw string) (string, error) {
	v := strings.ToLower(strings.TrimSpace(raw))
	switch v {
	case "", "light", "warm", "dark":
		return v, nil
	default:
		return "", E(400, "Choose light, warm, or dark for the menu background.")
	}
}

// webURL accepts "example.com" or a full http(s) link and returns the full link.
func webURL(raw, field string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	if len(raw) > 300 {
		return "", E(400, field+" is too long.")
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || !strings.Contains(u.Host, ".") {
		return "", E(400, field+" doesn't look like a web address.")
	}
	return u.String(), nil
}

// socialURL accepts a handle ("@oliveandoak") or a link and returns the link.
func socialURL(raw, base, prefix, field string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	if handle.MatchString(raw) {
		return base + prefix + strings.TrimPrefix(raw, "@"), nil
	}
	return webURL(raw, field)
}

func cleanPhone(raw, field string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	digits := 0
	for _, r := range raw {
		if r >= '0' && r <= '9' {
			digits++
		}
	}
	if !phoneRe.MatchString(raw) || digits < 6 || digits > 15 {
		return "", E(400, field+" should be digits, like +233 24 000 0000.")
	}
	return raw, nil
}

func checkHours(in []model.DayHours) ([]model.DayHours, error) {
	if len(in) != 7 {
		return nil, E(400, "Set hours for all seven days.")
	}
	out := make([]model.DayHours, 7)
	seen := map[int]bool{}
	for _, d := range in {
		if d.Day < 0 || d.Day > 6 || seen[d.Day] {
			return nil, E(400, "Set hours for all seven days.")
		}
		seen[d.Day] = true
		if d.Closed {
			out[d.Day] = model.DayHours{Day: d.Day, Closed: true}
			continue
		}
		if !clockRe.MatchString(d.Open) || !clockRe.MatchString(d.Close) {
			return nil, E(400, "Use times like 09:00 and 22:00.")
		}
		if d.Open == d.Close {
			return nil, E(400, "Opening and closing times can't be the same.")
		}
		out[d.Day] = d
	}
	return out, nil
}

// UpdateProfile saves the restaurant's public profile and bill settings.
func (s *Service) UpdateProfile(ctx context.Context, actor Actor, in ProfileInput) (model.Restaurant, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return model.Restaurant{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Restaurant{}, err
	}
	set := bson.M{}
	str := func(p *string, max int, field string) (string, bool, error) {
		if p == nil {
			return "", false, nil
		}
		v := strings.TrimSpace(*p)
		if len([]rune(v)) > max {
			return "", false, E(400, fmt.Sprintf("%s can be up to %d characters.", field, max))
		}
		return v, true, nil
	}

	if v, ok, err := str(in.Name, 80, "The name"); err != nil {
		return rest, err
	} else if ok {
		if v == "" {
			return rest, E(400, "Add your restaurant's name.")
		}
		rest.Name, set["name"] = v, v
	}
	if v, ok, err := str(in.Description, 140, "The description"); err != nil {
		return rest, err
	} else if ok {
		rest.Description, set["description"] = v, v
	}
	if in.BrandColor != nil {
		v, err := cleanHexColor(*in.BrandColor, "The primary brand color")
		if err != nil {
			return rest, err
		}
		rest.BrandColor, set["brandColor"] = v, v
	}
	if in.BrandAccent != nil {
		v, err := cleanHexColor(*in.BrandAccent, "The accent color")
		if err != nil {
			return rest, err
		}
		rest.BrandAccent, set["brandAccent"] = v, v
	}
	if in.BrandSurface != nil {
		v, err := cleanSurface(*in.BrandSurface)
		if err != nil {
			return rest, err
		}
		rest.BrandSurface, set["brandSurface"] = v, v
	}
	if v, ok, err := str(in.Address, 200, "The address"); err != nil {
		return rest, err
	} else if ok {
		rest.Address, set["address"] = v, v
	}
	if in.Phone != nil {
		v, err := cleanPhone(*in.Phone, "The phone number")
		if err != nil {
			return rest, err
		}
		rest.Phone, set["phone"] = v, v
	}
	if in.WhatsApp != nil {
		v, err := cleanPhone(*in.WhatsApp, "The WhatsApp number")
		if err != nil {
			return rest, err
		}
		rest.WhatsApp, set["whatsapp"] = v, v
	}
	if in.ContactEmail != nil {
		v := NormEmail(*in.ContactEmail)
		if v != "" && !validEmail(v) {
			return rest, E(400, "That email doesn't look right.")
		}
		rest.ContactEmail, set["contactEmail"] = v, v
	}
	for _, f := range []struct {
		in    *string
		out   *string
		key   string
		field string
	}{
		{in.Website, &rest.Website, "website", "The website"},
		{in.MapsURL, &rest.MapsURL, "mapsUrl", "The map link"},
		{in.GoogleReviewURL, &rest.GoogleReviewURL, "googleReviewUrl", "The review link"},
	} {
		if f.in == nil {
			continue
		}
		v, err := webURL(*f.in, f.field)
		if err != nil {
			return rest, err
		}
		*f.out, set[f.key] = v, v
	}
	if in.Socials != nil {
		var out model.Socials
		var err error
		if out.Instagram, err = socialURL(in.Socials.Instagram, "https://instagram.com/", "", "The Instagram link"); err != nil {
			return rest, err
		}
		if out.Facebook, err = socialURL(in.Socials.Facebook, "https://facebook.com/", "", "The Facebook link"); err != nil {
			return rest, err
		}
		if out.TikTok, err = socialURL(in.Socials.TikTok, "https://tiktok.com/", "@", "The TikTok link"); err != nil {
			return rest, err
		}
		if out.X, err = socialURL(in.Socials.X, "https://x.com/", "", "The X link"); err != nil {
			return rest, err
		}
		rest.Socials, set["socials"] = out, out
	}
	if in.Hours != nil {
		h, err := checkHours(*in.Hours)
		if err != nil {
			return rest, err
		}
		rest.Hours, set["hours"] = h, h
	}
	if in.Timezone != nil {
		tz := strings.TrimSpace(*in.Timezone)
		if _, err := time.LoadLocation(tz); err != nil || tz == "" || tz == "Local" {
			return rest, E(400, "Choose a timezone from the list.")
		}
		rest.Timezone, set["timezone"] = tz, tz
	}
	for _, f := range []struct {
		in  *int
		out *int
		key string
	}{
		{in.ServiceChargeBps, &rest.ServiceChargeBps, "serviceChargeBps"},
		{in.TaxBps, &rest.TaxBps, "taxBps"},
	} {
		if f.in == nil {
			continue
		}
		if *f.in < 0 || *f.in > 5000 {
			return rest, E(400, "Use a rate between 0% and 50%.")
		}
		*f.out, set[f.key] = *f.in, *f.in
	}
	if v, ok, err := str(in.TaxLabel, 20, "The tax name"); err != nil {
		return rest, err
	} else if ok {
		if v == "" {
			v = "Tax"
		}
		rest.TaxLabel, set["taxLabel"] = v, v
	}

	if len(set) > 0 {
		if _, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": set}); err != nil {
			return rest, err
		}
		s.invalidateRestaurant(ctx, rest.ID)
	}
	// A new restaurant's only branch picks up the address too.
	if in.Address != nil && rest.Address != "" {
		if n, _ := s.c("branches").CountDocuments(ctx, bson.M{"restaurantId": rest.ID}); n == 1 {
			var b model.Branch
			if err := s.c("branches").FindOneAndUpdate(ctx,
				bson.M{"restaurantId": rest.ID, "address": bson.M{"$in": bson.A{"", nil}}},
				bson.M{"$set": bson.M{"address": rest.Address}}).Decode(&b); err == nil {
				s.invalidateBranch(ctx, b.ID)
			}
		}
	}
	rest.Normalize()
	return rest, nil
}

// MaxBrandImage is the largest logo or cover photo accepted.
const MaxBrandImage = 8 << 20

// SetBrandImage validates, optimizes (WebP/JPEG/PNG), and stores the
// restaurant's logo or cover photo, removing the previous stored object.
func (s *Service) SetBrandImage(ctx context.Context, actor Actor, kind string, data []byte) (model.Restaurant, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return model.Restaurant{}, err
	}
	var spec media.Spec
	switch kind {
	case "logo":
		spec = media.Logo
	case "cover":
		spec = media.Cover
	default:
		return model.Restaurant{}, E(404, "We couldn't find that.")
	}
	opt, err := media.Optimize(data, spec)
	if err != nil {
		return model.Restaurant{}, E(400, err.Error())
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Restaurant{}, err
	}
	oldKey := rest.LogoKey
	if kind == "cover" {
		oldKey = rest.CoverKey
	}
	// A new name each time, so browsers and CDNs can cache forever (immutable).
	key := "brand/" + rest.ID.Hex() + "/" + kind + "-" + auth.RandomHex(6) + opt.Ext
	u, err := s.Store.Put(ctx, key, bytes.NewReader(opt.Data), opt.ContentType)
	if err != nil {
		return model.Restaurant{}, err
	}
	set := bson.M{}
	if kind == "logo" {
		rest.LogoURL, rest.LogoKey = u, key
		set["logoUrl"], set["logoKey"] = u, key
	} else {
		rest.CoverURL, rest.CoverKey = u, key
		set["coverUrl"], set["coverKey"] = u, key
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": set}); err != nil {
		return model.Restaurant{}, err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	if oldKey != "" && oldKey != key {
		_ = s.Store.Delete(ctx, oldKey)
	}
	rest.Normalize()
	return rest, nil
}

// RemoveBrandImage clears the logo or cover photo and cleans up stored bytes.
func (s *Service) RemoveBrandImage(ctx context.Context, actor Actor, kind string) (model.Restaurant, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return model.Restaurant{}, err
	}
	prev, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return model.Restaurant{}, err
	}
	unset := bson.M{}
	oldKey := ""
	switch kind {
	case "logo":
		unset["logoUrl"], unset["logoKey"] = "", ""
		oldKey = prev.LogoKey
	case "cover":
		unset["coverUrl"], unset["coverKey"] = "", ""
		oldKey = prev.CoverKey
	default:
		return model.Restaurant{}, E(404, "We couldn't find that.")
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, actor.RestaurantID, bson.M{"$unset": unset}); err != nil {
		return model.Restaurant{}, err
	}
	s.invalidateRestaurant(ctx, actor.RestaurantID)
	if oldKey != "" {
		_ = s.Store.Delete(ctx, oldKey)
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	rest.Normalize()
	return rest, err
}

// MarkOnboarding records a setup step as done or skipped. Step "finish"
// closes onboarding.
func (s *Service) MarkOnboarding(ctx context.Context, actor Actor, step, state string) (model.Restaurant, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return model.Restaurant{}, err
	}
	set := bson.M{}
	if step == "finish" {
		set["onboarding.completedAt"] = s.now()
	} else {
		known := false
		for _, k := range model.OnboardingSteps {
			known = known || k == step
		}
		if !known {
			return model.Restaurant{}, E(404, "We couldn't find that step.")
		}
		if state != "done" && state != "skipped" {
			return model.Restaurant{}, E(400, "A step is either done or skipped.")
		}
		set["onboarding.steps."+step] = state
	}
	// Older records may hold a null step map, which $set can't add into.
	_, _ = s.c("restaurants").UpdateOne(ctx,
		bson.M{"_id": actor.RestaurantID, "onboarding.steps": nil},
		bson.M{"$set": bson.M{"onboarding.steps": bson.M{}}})
	if _, err := s.c("restaurants").UpdateByID(ctx, actor.RestaurantID, bson.M{"$set": set}); err != nil {
		return model.Restaurant{}, err
	}
	s.invalidateRestaurant(ctx, actor.RestaurantID)
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	rest.Normalize()
	return rest, err
}

// BulkTablesInput creates either numbered tables with an optional prefix
// ("T1", "Patio 1", …) or an explicit list of custom table names.
type BulkTablesInput struct {
	BranchID primitive.ObjectID
	Count    int
	Seats    int
	Prefix   string
	Labels   []string
}

// AddTables creates numbered tables ("T1", "T2", …) in a branch, skipping
// labels that are already taken. With no branch it uses the first one.
func (s *Service) AddTables(ctx context.Context, actor Actor, branchID primitive.ObjectID, count, seats int) ([]model.Table, error) {
	return s.AddTablesWithOptions(ctx, actor, BulkTablesInput{
		BranchID: branchID,
		Count:    count,
		Seats:    seats,
		Prefix:   "T",
	})
}

// AddTablesWithOptions creates either custom-named tables or prefix-numbered tables.
func (s *Service) AddTablesWithOptions(ctx context.Context, actor Actor, in BulkTablesInput) ([]model.Table, error) {
	if err := actor.Need(rbac.TablesCreate); err != nil {
		return nil, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return nil, err
	}
	seats := in.Seats
	if seats < 1 || seats > 30 {
		seats = 4
	}
	var branch model.Branch
	filter := bson.M{"restaurantId": actor.RestaurantID}
	if b := actor.Branch(in.BranchID); !b.IsZero() {
		filter["_id"] = b
	}
	opts := options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: 1}})
	if err := s.c("branches").FindOne(ctx, filter, opts).Decode(&branch); err != nil {
		return nil, E(404, "We couldn't find that branch.")
	}
	existing, err := listAll[model.Table](ctx, s.c("tables"), bson.M{"restaurantId": actor.RestaurantID, "branchId": branch.ID})
	if err != nil {
		return nil, err
	}
	taken := map[string]bool{}
	for _, t := range existing {
		taken[strings.ToUpper(strings.TrimSpace(t.Label))] = true
	}

	now := s.now()
	var labels []string
	if len(in.Labels) > 0 {
		for _, raw := range in.Labels {
			name := strings.TrimSpace(raw)
			if name == "" {
				continue
			}
			if len([]rune(name)) > 40 {
				return nil, E(400, "Keep table names under 40 characters.")
			}
			key := strings.ToUpper(name)
			if taken[key] {
				continue
			}
			taken[key] = true
			labels = append(labels, name)
		}
		if len(labels) == 0 {
			return nil, E(400, "Add at least one new table name.")
		}
		if len(labels) > 100 {
			return nil, E(400, "Add up to 100 tables at a time.")
		}
	} else {
		if in.Count < 1 || in.Count > 100 {
			return nil, E(400, "Add between 1 and 100 tables at a time.")
		}
		prefix := strings.TrimLeft(in.Prefix, " \t")
		if strings.TrimSpace(prefix) == "" {
			prefix = "T"
		}
		if len([]rune(prefix)) > 24 {
			return nil, E(400, "Keep the table prefix under 24 characters.")
		}
		for n := 1; len(labels) < in.Count; n++ {
			label := prefix + strconv.Itoa(n)
			key := strings.ToUpper(strings.TrimSpace(label))
			if taken[key] {
				continue
			}
			taken[key] = true
			labels = append(labels, label)
		}
	}

	if err := s.checkTableAllowance(ctx, rest, len(labels)); err != nil {
		return nil, err
	}

	out := make([]model.Table, 0, len(labels))
	docs := make([]any, 0, len(labels))
	for _, label := range labels {
		t := model.Table{
			ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, BranchID: branch.ID,
			Label: label, Token: auth.RandomHex(8), Seats: seats, Status: "free", CreatedAt: now,
		}
		out = append(out, t)
		docs = append(docs, t)
	}
	if _, err := s.c("tables").InsertMany(ctx, docs); err != nil {
		return nil, err
	}
	return out, nil
}
