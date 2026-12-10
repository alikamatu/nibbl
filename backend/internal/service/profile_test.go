package service

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"testing"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pdf"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func ptr[T any](v T) *T { return &v }

func pngOf(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for x := 0; x < w; x++ {
		for y := 0; y < h; y++ {
			img.Set(x, y, color.RGBA{46, 91, 255, 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func week(open, close string) []model.DayHours {
	out := make([]model.DayHours, 7)
	for d := range out {
		out[d] = model.DayHours{Day: d, Open: open, Close: close}
	}
	return out
}

func TestWebURL(t *testing.T) {
	good := map[string]string{
		"":                           "",
		"oliveandoak.com":            "https://oliveandoak.com",
		"  https://olive.test/menu ": "https://olive.test/menu",
		"http://olive.test":          "http://olive.test",
	}
	for in, want := range good {
		got, err := webURL(in, "The website")
		if err != nil || got != want {
			t.Errorf("webURL(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"javascript:alert(1)", "ftp://olive.test", "not a site", "localhost"} {
		if _, err := webURL(bad, "The website"); err == nil {
			t.Errorf("webURL(%q) should fail", bad)
		}
	}
}

func TestSocialURL(t *testing.T) {
	cases := []struct{ in, base, prefix, want string }{
		{"@oliveandoak", "https://instagram.com/", "", "https://instagram.com/oliveandoak"},
		{"oliveandoak", "https://tiktok.com/", "@", "https://tiktok.com/@oliveandoak"},
		{"https://www.facebook.com/oliveandoak", "https://facebook.com/", "", "https://www.facebook.com/oliveandoak"},
		{"", "https://x.com/", "", ""},
	}
	for _, c := range cases {
		got, err := socialURL(c.in, c.base, c.prefix, "The link")
		if err != nil || got != c.want {
			t.Errorf("socialURL(%q) = %q, %v; want %q", c.in, got, err, c.want)
		}
	}
	if _, err := socialURL("two words", "https://x.com/", "", "The link"); err == nil {
		t.Error("a handle with a space should fail")
	}
}

func TestCleanPhone(t *testing.T) {
	for _, ok := range []string{"+233 24 000 0000", "024-000-0000", "(030) 123 4567", ""} {
		if _, err := cleanPhone(ok, "The phone"); err != nil {
			t.Errorf("%q should pass: %v", ok, err)
		}
	}
	for _, bad := range []string{"call me", "12", "+233 24 000 0000 0000 0000"} {
		if _, err := cleanPhone(bad, "The phone"); err == nil {
			t.Errorf("%q should fail", bad)
		}
	}
}

func TestCleanHexColor(t *testing.T) {
	good := map[string]string{
		"":         "",
		"  ":       "",
		"#2e5bff":  "#2E5BFF",
		"c84b31":   "#C84B31",
		" #0B1f33": "#0B1F33",
	}
	for in, want := range good {
		got, err := cleanHexColor(in, "The primary color")
		if err != nil || got != want {
			t.Errorf("cleanHexColor(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"#fff", "red", "#GGGGGG", "#1234567"} {
		if _, err := cleanHexColor(bad, "The primary color"); err == nil {
			t.Errorf("cleanHexColor(%q) should fail", bad)
		}
	}
}

func TestCleanSurface(t *testing.T) {
	for in, want := range map[string]string{"": "", "light": "light", "WARM": "warm", " dark ": "dark"} {
		got, err := cleanSurface(in)
		if err != nil || got != want {
			t.Errorf("cleanSurface(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"neon", "sepia", "midnight"} {
		if _, err := cleanSurface(bad); err == nil {
			t.Errorf("cleanSurface(%q) should fail", bad)
		}
	}
}

func TestCheckHours(t *testing.T) {
	h := week("09:00", "22:00")
	h[6] = model.DayHours{Day: 6, Closed: true, Open: "09:00", Close: "22:00"}
	got, err := checkHours(h)
	if err != nil {
		t.Fatal(err)
	}
	if got[6].Open != "" || !got[6].Closed {
		t.Errorf("closed day should drop its times: %+v", got[6])
	}
	late := week("18:00", "02:00")
	if _, err := checkHours(late); err != nil {
		t.Errorf("closing after midnight should be allowed: %v", err)
	}
	for name, bad := range map[string][]model.DayHours{
		"six days":  week("09:00", "22:00")[:6],
		"bad time":  week("9am", "22:00"),
		"same time": week("09:00", "09:00"),
		"duplicate": append(week("09:00", "22:00")[:6], model.DayHours{Day: 0, Open: "09:00", Close: "22:00"}),
	} {
		if _, err := checkHours(bad); err == nil {
			t.Errorf("%s should fail", name)
		}
	}
}

// Needs MongoDB, like the flow tests.
func TestOnboardingProfile(t *testing.T) {
	s := newSvc(t)
	ctx := context.Background()
	out, err := s.Signup(ctx, SignupInput{RestaurantName: "Bay Leaf", Name: "Efua", Email: "efua@bayleaf.test", Password: "first-pass", AcceptTerms: true})
	if err != nil {
		t.Fatal(err)
	}
	owner := Actor{RestaurantID: out.Restaurant.ID, StaffID: out.Staff.ID, Role: model.RoleOwner}
	if out.Restaurant.Onboarding.CompletedAt != nil {
		t.Fatal("a new restaurant should not be onboarded yet")
	}

	// Brand and contact, one step at a time.
	rest, err := s.UpdateProfile(ctx, owner, ProfileInput{
		Name: ptr("Bay Leaf Kitchen"), Description: ptr("Coastal food, slow cooked"),
		Phone: ptr("+233 24 000 0000"), ContactEmail: ptr("Hello@BayLeaf.test"),
		WhatsApp: ptr("+233 20 000 0000"), Address: ptr("4 Beach Road"),
	})
	if err != nil {
		t.Fatal(err)
	}
	if rest.Name != "Bay Leaf Kitchen" || rest.ContactEmail != "hello@bayleaf.test" {
		t.Fatalf("unexpected profile: %+v", rest)
	}
	var branch model.Branch
	if err := s.c("branches").FindOne(ctx, bson.M{"restaurantId": rest.ID}).Decode(&branch); err != nil || branch.Address != "4 Beach Road" {
		t.Fatalf("the only branch should take the address, got %q (%v)", branch.Address, err)
	}

	// A later step leaves earlier fields alone.
	rest, err = s.UpdateProfile(ctx, owner, ProfileInput{
		Website: ptr("bayleaf.test"), MapsURL: ptr("https://maps.google.com/?q=Bay+Leaf"),
		Socials: &model.Socials{Instagram: "@bayleaf", TikTok: "bayleaf"},
		Hours:   ptr(week("11:00", "23:00")), Timezone: ptr("Africa/Accra"),
		ServiceChargeBps: ptr(1000), TaxBps: ptr(1500), TaxLabel: ptr("VAT"),
	})
	if err != nil {
		t.Fatal(err)
	}
	stored, err := s.restaurant(ctx, rest.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stored.Phone != "+233 24 000 0000" || stored.Description == "" || stored.Website != "https://bayleaf.test" ||
		stored.Socials.Instagram != "https://instagram.com/bayleaf" || stored.Socials.TikTok != "https://tiktok.com/@bayleaf" ||
		len(stored.Hours) != 7 || stored.Timezone != "Africa/Accra" || stored.TaxBps != 1500 || stored.TaxLabel != "VAT" {
		t.Fatalf("profile not saved as expected: %+v", stored)
	}

	// Bad input is refused and saves nothing.
	for name, in := range map[string]ProfileInput{
		"empty name": {Name: ptr("  ")},
		"bad email":  {ContactEmail: ptr("hello")},
		"bad site":   {Website: ptr("javascript:alert(1)")},
		"bad zone":   {Timezone: ptr("Mars/Olympus")},
		"high tax":   {TaxBps: ptr(9000)},
		"long about": {Description: ptr(string(make([]byte, 141)))},
	} {
		if _, err := s.UpdateProfile(ctx, owner, in); err == nil {
			t.Errorf("%s should be refused", name)
		}
	}
	waiter := owner
	waiter.Role = model.RoleWaiter
	if _, err := s.UpdateProfile(ctx, waiter, ProfileInput{Name: ptr("Nope")}); err == nil {
		t.Error("a waiter should not edit the profile")
	}

	// Logo and cover.
	if _, err := s.SetBrandImage(ctx, owner, "logo", []byte("GIF89a not a png")); err == nil {
		t.Error("a GIF should be refused")
	}
	if _, err := s.SetBrandImage(ctx, owner, "logo", pngOf(t, 20, 20)); err == nil {
		t.Error("a tiny logo should be refused")
	}
	rest, err = s.SetBrandImage(ctx, owner, "logo", pngOf(t, 128, 64))
	if err != nil || rest.LogoURL == "" || rest.LogoKey == "" {
		t.Fatalf("logo upload: %+v %v", rest, err)
	}
	if _, err := s.SetBrandImage(ctx, owner, "cover", pngOf(t, 300, 100)); err == nil {
		t.Error("a narrow cover should be refused")
	}
	if rest, err = s.SetBrandImage(ctx, owner, "cover", pngOf(t, 800, 300)); err != nil || rest.CoverURL == "" {
		t.Fatalf("cover upload: %v", err)
	}
	if rest, err = s.RemoveBrandImage(ctx, owner, "cover"); err != nil || rest.CoverURL != "" || rest.LogoURL == "" {
		t.Fatalf("removing the cover should keep the logo: %+v %v", rest, err)
	}

	// Guests see the profile but not onboarding state.
	pub := publicRestaurant(stored)
	if pub.Onboarding.Steps == nil || len(pub.Onboarding.Steps) != 0 || pub.Description == "" {
		t.Errorf("public restaurant should keep the profile and hide onboarding: %+v", pub.Onboarding)
	}

	// Steps and finishing.
	if _, err := s.MarkOnboarding(ctx, owner, "brand", "done"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.MarkOnboarding(ctx, owner, "cover", "skipped"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.MarkOnboarding(ctx, owner, "payments", "done"); err == nil {
		t.Error("an unknown step should be refused")
	}
	if _, err := s.MarkOnboarding(ctx, owner, "menu", "maybe"); err == nil {
		t.Error("an unknown state should be refused")
	}
	rest, err = s.MarkOnboarding(ctx, owner, "finish", "")
	if err != nil || rest.Onboarding.CompletedAt == nil || rest.Onboarding.Steps["brand"] != "done" || rest.Onboarding.Steps["cover"] != "skipped" {
		t.Fatalf("onboarding not recorded: %+v %v", rest.Onboarding, err)
	}

	// Tables: numbered, skipping labels already in use.
	if _, err := s.SaveTable(ctx, owner, primitive.NilObjectID, branch.ID, "T2", 4); err != nil {
		t.Fatal(err)
	}
	tables, err := s.AddTables(ctx, owner, primitive.NilObjectID, 3, 6)
	if err != nil {
		t.Fatal(err)
	}
	if len(tables) != 3 || tables[0].Label != "T1" || tables[1].Label != "T3" || tables[2].Label != "T4" || tables[0].Seats != 6 {
		t.Fatalf("unexpected tables: %+v", tables)
	}
	if _, err := s.AddTables(ctx, owner, primitive.NilObjectID, 0, 4); err == nil {
		t.Error("zero tables should be refused")
	}

	// The logo prints on PDF receipts.
	rec := model.Receipt{
		Number: "NBL-TEST", RestaurantName: rest.Name, Address: "4 Beach Road", Phone: "+233 24 000 0000",
		Website: "https://bayleaf.test", LogoKey: rest.LogoKey, Currency: "GHS",
		Lines: []model.OrderLine{{Name: "Grilled fish", Qty: 1, UnitPrice: 5000}}, Subtotal: 5000, Total: 5000,
	}
	logo := s.receiptLogo(ctx, rec)
	if len(logo) == 0 {
		t.Fatal("the receipt should find the stored logo")
	}
	withLogo, err := pdf.RenderReceipt(s.Cfg.FontDir, s.Cfg.BrandDir, rec, logo)
	if err != nil || !bytes.HasPrefix(withLogo, []byte("%PDF")) {
		t.Fatalf("receipt with logo: %v", err)
	}
	if _, err := pdf.RenderReceipt(s.Cfg.FontDir, s.Cfg.BrandDir, rec, []byte("garbage")); err != nil {
		t.Fatalf("an unreadable logo should fall back, not fail: %v", err)
	}
}
