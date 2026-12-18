package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"github.com/nibbl-menu/nibbl/internal/realtime"
	"github.com/nibbl-menu/nibbl/internal/service"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

type Server struct {
	Svc   *service.Service
	Cfg   config.Config
	Hub   *realtime.Hub
	Cache cache.Store
}

type ctxKey int

const keyClaims ctxKey = 1

func (s *Server) Handler() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.RealIP, requestLog, securityHeaders, withClient)
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins: allowedOrigins(s.Cfg.CORSOrigin),
		AllowedMethods: []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders: []string{"Authorization", "Content-Type"},
		MaxAge:         300,
	}))
	r.NotFound(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 404, map[string]string{"error": "We couldn't find that endpoint."})
	})
	r.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 405, map[string]string{"error": "That action isn't allowed here."})
	})
	// /health: the process is up. /ready: it can reach the database.
	// Provider details are shown outside production only.
	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		resp := map[string]any{"status": "ok"}
		if !s.Cfg.Production() {
			mode := "mock"
			if s.Svc != nil && s.Svc.Pay != nil {
				mode = s.Svc.Pay.EffectiveMode()
			}
			resp["paystack"] = mode
			if s.Svc != nil {
				resp["messaging"] = s.Svc.MessagingProviders()
			}
		}
		writeJSON(w, 200, resp)
	})
	r.Get("/ready", s.ready)
	r.Get("/api/ws", s.ws)
	r.Post("/api/webhooks/resend", s.resendWebhook)
	r.Post("/api/webhooks/arkesel", s.arkeselWebhook)
	r.Get("/api/webhooks/arkesel", s.arkeselWebhook)
	r.Get("/api/webhooks/whatsapp", s.whatsappWebhookVerify)
	r.Post("/api/webhooks/whatsapp", s.whatsappWebhook)
	if !s.Cfg.Production() {
		r.Get("/dev/emails", s.emailPreviews)
		r.Get("/dev/emails/{kind}", s.emailPreview)
	}
	r.Get("/api/files/*", s.files)

	r.Group(func(r chi.Router) {
		r.Use(newSharedRateLimiter(s.Cache, "auth", 10, time.Minute).middleware)
		r.Post("/api/auth/login", s.login)
		r.Post("/api/auth/signup", s.signup)
		r.Post("/api/auth/verify", s.verifyEmail)
		r.Post("/api/auth/forgot", s.forgotPassword)
		r.Post("/api/auth/reset", s.resetPassword)
		r.Get("/api/invites/{token}", s.inviteDetails)
		r.Post("/api/invites/{token}/accept", s.acceptInvite)
	})
	r.Post("/api/webhooks/paystack", s.webhook)
	r.Post("/api/payments/mock/complete", s.mockPay)
	r.Get("/api/payments/status", s.payStatus)
	r.Get("/api/payments/verify", s.payVerify)
	r.Post("/api/payments/verify", s.payVerify)
	guestWrites := newSharedRateLimiter(s.Cache, "guest-writes", 120, time.Minute)
	// Past receipts need a code texted to the phone: see service/receipt_lookup.go.
	r.With(newSharedRateLimiter(s.Cache, "guest-otp", 10, 10*time.Minute).middleware).Post("/api/guest/receipts/code", s.receiptCode)
	r.With(newSharedRateLimiter(s.Cache, "guest-receipts-verify", 20, 10*time.Minute).middleware).Post("/api/guest/receipts/verify", s.receiptVerify)
	r.With(newSharedRateLimiter(s.Cache, "guest-receipts", 60, 10*time.Minute).middleware).Get("/api/guest/receipts", s.receiptsByPhone)
	r.Get("/api/r/{number}", s.publicReceipt)
	r.Get("/api/r/{number}/pdf", s.publicReceiptPDF)
	r.Get("/api/r/{number}/feedback", s.getReceiptFeedback)
	r.With(guestWrites.middleware).Post("/api/r/{number}/feedback", s.postReceiptFeedback)
	r.Get("/api/verify/{number}", s.verify)
	r.Get("/api/c/{code}", s.publicCoupon)
	r.Post("/api/unsubscribe/{token}", s.unsub)
	r.Get("/api/unsubscribe/{token}", s.unsub)

	s.mountStorefront(r)
	r.Route("/api/t/{token}", func(r chi.Router) {
		// Guests share restaurant Wi-Fi, so per-IP limits are generous; the
		// tighter limits on codes live in the service, per number and per table.
		r.Use(writesOnly(guestWrites))
		r.Get("/", s.menu)
		r.Post("/recognise", s.recognise)
		r.Post("/register", s.registerGuest)
		r.With(newSharedRateLimiter(s.Cache, "guest-otp", 10, 10*time.Minute).middleware).Post("/otp", s.otp)
		r.Post("/otp/verify", s.verifyOTP)
		r.Post("/cart/lines", s.addLine)
		r.Patch("/cart/lines/{lineID}", s.updateLine)
		r.Delete("/cart/lines/{lineID}", s.deleteLine)
		r.Post("/cart/usual", s.usual)
		r.Post("/coupons/preview", s.previewCoupon)
		r.Post("/orders", s.place)
		r.Get("/orders/{id}", s.guestOrder)
		r.Post("/orders/{id}/pay", s.pay)
		r.Post("/orders/{id}/split", s.split)
		r.Post("/calls", s.call)
		r.Post("/feedback", s.feedback)
	})

	r.Group(func(r chi.Router) {
		// The contact form is public, so it gets its own, tighter limit.
		r.Use(newSharedRateLimiter(s.Cache, "support", 5, 10*time.Minute).middleware)
		r.Post("/api/support", s.support)
	})

	r.Group(func(r chi.Router) {
		r.Use(s.withStaff)
		s.mountStaffRoutes(r)
	})
	return r
}

// withClient passes the caller's IP and browser to the service, for the
// "when and where" lines in security emails.
func withClient(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := r.RemoteAddr
		if host, _, err := net.SplitHostPort(ip); err == nil {
			ip = host
		}
		ua := r.UserAgent()
		if len(ua) > 512 {
			ua = ua[:512]
		}
		ctx := service.WithClient(r.Context(), service.Client{IP: ip, UserAgent: ua})
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// resendWebhook takes delivery events from Resend. Only signed requests count.
func (s *Server) resendWebhook(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 256<<10))
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "Couldn't read the event."})
		return
	}
	if err := messaging.VerifyWebhook(s.Cfg.ResendWebhookSecret, r.Header, body, time.Now()); err != nil {
		writeJSON(w, 401, map[string]string{"error": "Signature doesn't match."})
		return
	}
	var ev messaging.WebhookEvent
	if err := json.Unmarshal(body, &ev); err != nil {
		writeJSON(w, 400, map[string]string{"error": "Couldn't read the event."})
		return
	}
	if err := s.Svc.RecordEmailEvent(r.Context(), ev); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) arkeselWebhook(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	token := r.URL.Query().Get("token")
	if token == "" {
		token = bearer(r)
	}
	sig := r.Header.Get("X-Arkesel-Signature")
	q := r.URL.Query()
	qid := q.Get("sms_id")
	if qid == "" {
		qid = q.Get("id")
	}
	qstatus := q.Get("status")
	if err := s.Svc.ApplyArkeselWebhook(r.Context(), body, sig, token, qid, qstatus); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) whatsappWebhookVerify(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	mode := q.Get("hub.mode")
	token := q.Get("hub.verify_token")
	challenge := q.Get("hub.challenge")
	if mode == "subscribe" && s.Cfg.WhatsAppVerifyToken != "" && token == s.Cfg.WhatsAppVerifyToken {
		w.Header().Set("Content-Type", "text/plain")
		w.WriteHeader(200)
		_, _ = w.Write([]byte(challenge))
		return
	}
	writeJSON(w, 403, map[string]string{"error": "WhatsApp webhook verification failed."})
}

func (s *Server) whatsappWebhook(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "Could not read webhook body."})
		return
	}
	if err := s.Svc.ApplyWhatsAppWebhook(r.Context(), body, r.Header.Get("X-Hub-Signature-256")); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// unverifiedOK are the routes someone can use before confirming their email.
var unverifiedOK = map[string]bool{
	"/api/me": true, "/api/account": true, "/api/auth/verify/resend": true,
	"/api/auth/email": true, "/api/auth/logout-all": true,
}

// withStaff accepts a staff token only while the account is active and the
// token's session version is current. Role and branch come from the account,
// so a change by the owner applies at once. Until the email is confirmed,
// only the routes in unverifiedOK work.
func (s *Server) withStaff(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, err := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.Parse(bearer(r))
		if err != nil || claims.Kind != "staff" {
			writeJSON(w, 401, map[string]string{"error": "Sign in to continue."})
			return
		}
		sid, err := primitive.ObjectIDFromHex(claims.StaffID)
		if err != nil {
			writeJSON(w, 401, map[string]string{"error": "Sign in to continue."})
			return
		}
		st, err := s.Svc.CheckSession(r.Context(), sid, claims.SessionVersion)
		if err != nil {
			s.fail(w, err)
			return
		}
		if !st.EmailVerified && !unverifiedOK[r.URL.Path] {
			writeJSON(w, 403, map[string]string{"error": "Confirm your email to continue.", "code": "email_unverified"})
			return
		}
		if st.RestaurantID.Hex() != claims.RestaurantID {
			writeJSON(w, 401, map[string]string{"error": "Sign in to continue."})
			return
		}
		// Role, branch and permissions come from the database on every request,
		// so a change applies at once, not when the token expires.
		actor, err := s.Svc.ActorFor(r.Context(), st)
		if err != nil {
			s.fail(w, err)
			return
		}
		claims.Role = st.Role
		claims.BranchID = ""
		if !st.BranchID.IsZero() {
			claims.BranchID = st.BranchID.Hex()
		}
		ctx := context.WithValue(r.Context(), keyClaims, claims)
		next.ServeHTTP(w, r.WithContext(withActor(ctx, actor)))
	})
}

// actor is the signed-in staff member, set by withStaff. Off a staff route it
// is an empty actor with no permissions, so nothing is allowed by mistake.
func (s *Server) actor(r *http.Request) service.Actor {
	a, _ := r.Context().Value(keyActor).(service.Actor)
	if a.Perms == nil {
		a.Perms = rbac.Set{}
	}
	return a
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.Login(r.Context(), in.Email, in.Password)
	out = s.Svc.WithAccess(r.Context(), out, err)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) signup(w http.ResponseWriter, r *http.Request) {
	var in service.SignupInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.Signup(r.Context(), in)
	out = s.Svc.WithAccess(r.Context(), out, err)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) forgotPassword(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email string `json:"email"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.RequestPasswordReset(r.Context(), in.Email)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) resetPassword(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.ResetPassword(r.Context(), in.Token, in.Password)
	out = s.Svc.WithAccess(r.Context(), out, err)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) verifyEmail(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Token string `json:"token"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.VerifyEmail(r.Context(), in.Token)
	out = s.Svc.WithAccess(r.Context(), out, err)
	s.ok(w, out, err)
}

func (s *Server) resendVerification(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ResendVerification(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) changeEmail(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email string `json:"email"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.ChangeUnverifiedEmail(r.Context(), s.actor(r), in.Email)
	out = s.Svc.WithAccess(r.Context(), out, err)
	s.ok(w, out, err)
}

func (s *Server) account(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.Account(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.ChangePassword(r.Context(), s.actor(r), in.Current, in.Password)
	out = s.Svc.WithAccess(r.Context(), out, err)
	s.ok(w, out, err)
}

func (s *Server) logoutAll(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.SignOutEverywhere(r.Context(), s.actor(r))
	out = s.Svc.WithAccess(r.Context(), out, err)
	s.ok(w, out, err)
}

func (s *Server) newsletter(w http.ResponseWriter, r *http.Request) {
	var in struct {
		On bool `json:"on"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.SetNewsletter(r.Context(), s.actor(r), in.On)
	s.ok(w, out, err)
}

func (s *Server) support(w http.ResponseWriter, r *http.Request) {
	var in service.SupportInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	if err := s.Svc.SubmitSupport(r.Context(), in); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"message": "Thanks. We'll reply by email."})
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	a := s.actor(r)
	rest, err := s.Svc.Restaurant(r.Context(), a.RestaurantID)
	if err != nil {
		s.fail(w, err)
		return
	}
	branches, _ := s.Svc.ListBranches(r.Context(), a)
	st, _ := s.Svc.Account(r.Context(), a)
	writeJSON(w, 200, map[string]any{
		"restaurant": rest, "branches": branches, "role": a.Role, "staff": st,
		"roleName": s.Svc.RoleName(r.Context(), st), "permissions": a.Perms.Strings(),
	})
}

func (s *Server) menu(w http.ResponseWriter, r *http.Request) {
	token := chi.URLParam(r, "token")
	tc, err := s.Svc.TableByToken(r.Context(), token)
	if err != nil {
		s.fail(w, err)
		return
	}
	payload, err := s.Svc.Menu(r.Context(), token, s.optionalGuest(r, tc.Restaurant.ID))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, payload)
}

func (s *Server) optionalGuest(r *http.Request, restID primitive.ObjectID) *model.GuestProfile {
	raw := bearer(r)
	if raw == "" {
		return nil
	}
	claims, err := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.Parse(raw)
	if err != nil || claims.Kind != "guest" || claims.RestaurantID != restID.Hex() {
		return nil
	}
	p, err := s.Svc.LoadGuest(r.Context(), restID, claims.GuestID)
	if err != nil {
		return nil
	}
	return &p
}

func (s *Server) recognise(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Phone string `json:"phone"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.Recognise(r.Context(), chi.URLParam(r, "token"), in.Phone)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) otp(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Phone string `json:"phone"`
		Email string `json:"email"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.RequestOTP(r.Context(), chi.URLParam(r, "token"), in.Phone, in.Email)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) verifyOTP(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Phone   string `json:"phone"`
		Email   string `json:"email"`
		Code    string `json:"code"`
		Name    string `json:"name"`
		Consent bool   `json:"consent"`
		OrderID string `json:"orderId"`
	}
	if err := readJSON(r, &in); err != nil {
		s.fail(w, err)
		return
	}
	var oid primitive.ObjectID
	if in.OrderID != "" {
		oid, _ = primitive.ObjectIDFromHex(in.OrderID)
	}
	out, err := s.Svc.VerifyOTP(r.Context(), chi.URLParam(r, "token"), service.VerifyInput{
		Phone: in.Phone, Email: in.Email, Code: in.Code, Name: in.Name, Consent: in.Consent, OrderID: oid,
	})
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) addLine(w http.ResponseWriter, r *http.Request) {
	var in struct {
		ItemID    string            `json:"itemId"`
		Qty       int               `json:"qty"`
		Modifiers []service.ModPick `json:"modifiers"`
		Notes     string            `json:"notes"`
	}
	if err := readJSON(r, &in); err != nil {
		s.fail(w, err)
		return
	}
	id, err := primitive.ObjectIDFromHex(in.ItemID)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "That item isn't on the menu."})
		return
	}
	cart, err := s.Svc.AddLine(r.Context(), chi.URLParam(r, "token"), id, in.Qty, in.Modifiers, in.Notes)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, cart)
}

func (s *Server) updateLine(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Qty int `json:"qty"`
	}
	_ = readJSON(r, &in)
	cart, err := s.Svc.UpdateLine(r.Context(), chi.URLParam(r, "token"), chi.URLParam(r, "lineID"), in.Qty)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, cart)
}

func (s *Server) deleteLine(w http.ResponseWriter, r *http.Request) {
	cart, err := s.Svc.RemoveLine(r.Context(), chi.URLParam(r, "token"), chi.URLParam(r, "lineID"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, cart)
}

func (s *Server) usual(w http.ResponseWriter, r *http.Request) {
	tc, err := s.Svc.TableByToken(r.Context(), chi.URLParam(r, "token"))
	if err != nil {
		s.fail(w, err)
		return
	}
	g := s.optionalGuest(r, tc.Restaurant.ID)
	if g == nil {
		writeJSON(w, 401, map[string]string{"error": "Add your number so we can bring back the usual."})
		return
	}
	cart, skipped, err := s.Svc.AddUsual(r.Context(), chi.URLParam(r, "token"), g.ID)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"cart": cart, "skipped": skipped})
}

func (s *Server) registerGuest(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name    string `json:"name"`
		Phone   string `json:"phone"`
		Email   string `json:"email"`
		Consent bool   `json:"consent"`
		OrderID string `json:"orderId"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read your details. Check them and try again."})
		return
	}
	oidVal, _ := primitive.ObjectIDFromHex(in.OrderID)
	out, err := s.Svc.RegisterGuest(r.Context(), chi.URLParam(r, "token"), service.RegisterInput{
		Name:    in.Name,
		Phone:   in.Phone,
		Email:   in.Email,
		Consent: in.Consent,
		OrderID: oidVal,
	})
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) place(w http.ResponseWriter, r *http.Request) {
	var in struct {
		CouponCode string `json:"couponCode"`
		Tip        int64  `json:"tip"`
		Guest      *struct {
			Name    string `json:"name"`
			Phone   string `json:"phone"`
			Email   string `json:"email"`
			Consent bool   `json:"consent"`
		} `json:"guest"`
	}
	_ = readJSON(r, &in)
	tc, err := s.Svc.TableByToken(r.Context(), chi.URLParam(r, "token"))
	if err != nil {
		s.fail(w, err)
		return
	}
	var gid primitive.ObjectID
	if g := s.optionalGuest(r, tc.Restaurant.ID); g != nil {
		gid = g.ID
	} else if in.Guest != nil && (strings.TrimSpace(in.Guest.Phone) != "" || strings.TrimSpace(in.Guest.Email) != "") {
		if reg, err := s.Svc.RegisterGuest(r.Context(), chi.URLParam(r, "token"), service.RegisterInput{
			Name:    in.Guest.Name,
			Phone:   in.Guest.Phone,
			Email:   in.Guest.Email,
			Consent: in.Guest.Consent,
		}); err == nil && reg.Guest != nil {
			gid = reg.Guest.ID
		}
	}
	order, err := s.Svc.PlaceOrderWithTip(r.Context(), chi.URLParam(r, "token"), in.CouponCode, gid, in.Tip)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, order)
}

func (s *Server) previewCoupon(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Code string `json:"code"`
	}
	_ = readJSON(r, &in)
	token := chi.URLParam(r, "token")
	tc, err := s.Svc.TableByToken(r.Context(), token)
	if err != nil {
		s.fail(w, err)
		return
	}
	var gid primitive.ObjectID
	if g := s.optionalGuest(r, tc.Restaurant.ID); g != nil {
		gid = g.ID
	}
	out, err := s.Svc.PreviewCoupon(r.Context(), token, in.Code, gid)
	s.ok(w, out, err)
}

func (s *Server) guestOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	order, rec, err := s.Svc.GuestOrder(r.Context(), chi.URLParam(r, "token"), id)
	if err != nil {
		s.fail(w, err)
		return
	}
	fb := s.Svc.GetOrderFeedback(r.Context(), order.RestaurantID, order.ID)
	writeJSON(w, 200, map[string]any{"order": order, "receipt": rec, "feedback": fb})
}

func (s *Server) pay(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Method  string `json:"method"`
		Channel string `json:"channel"`
		SplitID string `json:"splitId"`
		Email   string `json:"email"`
		Tip     *int64 `json:"tip"`
	}
	_ = readJSON(r, &in)
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	tok := chi.URLParam(r, "token")
	if in.Tip != nil {
		if _, err := s.Svc.SetOrderTip(r.Context(), tok, id, *in.Tip); err != nil {
			s.fail(w, err)
			return
		}
	}
	out, err := s.Svc.StartPayment(r.Context(), tok, id, in.Method, in.Channel, in.SplitID, in.Email)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) split(w http.ResponseWriter, r *http.Request) {
	var in struct {
		People int `json:"people"`
	}
	_ = readJSON(r, &in)
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	order, err := s.Svc.SplitEqual(r.Context(), chi.URLParam(r, "token"), id, in.People)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, order)
}

func (s *Server) call(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reason string `json:"reason"`
	}
	_ = readJSON(r, &in)
	call, msg, err := s.Svc.CallWaiter(r.Context(), chi.URLParam(r, "token"), in.Reason)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, map[string]any{"call": call, "message": msg})
}

func (s *Server) feedback(w http.ResponseWriter, r *http.Request) {
	var in struct {
		OrderID   string   `json:"orderId"`
		Rating    int      `json:"rating"`
		Tags      []string `json:"tags"`
		Comment   string   `json:"comment"`
		GuestName string   `json:"guestName"`
	}
	_ = readJSON(r, &in)
	id, err := primitive.ObjectIDFromHex(in.OrderID)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't find that order."})
		return
	}
	token := chi.URLParam(r, "token")
	var gid primitive.ObjectID
	if tc, err := s.Svc.TableByToken(r.Context(), token); err == nil {
		if g := s.optionalGuest(r, tc.Restaurant.ID); g != nil {
			gid = g.ID
		}
	}
	out, err := s.Svc.LeaveFeedbackWithInput(r.Context(), token, service.FeedbackInput{
		OrderID:   id,
		GuestID:   gid,
		GuestName: in.GuestName,
		Rating:    in.Rating,
		Tags:      in.Tags,
		Comment:   in.Comment,
	})
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) getReceiptFeedback(w http.ResponseWriter, r *http.Request) {
	_, fb, googleURL, err := s.Svc.GetReceiptFeedback(r.Context(), chi.URLParam(r, "number"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"feedback": fb, "googleReviewUrl": googleURL})
}

func (s *Server) postReceiptFeedback(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Rating    int      `json:"rating"`
		Tags      []string `json:"tags"`
		Comment   string   `json:"comment"`
		GuestName string   `json:"guestName"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.LeaveFeedbackByReceipt(r.Context(), chi.URLParam(r, "number"), service.FeedbackInput{
		Rating:    in.Rating,
		Tags:      in.Tags,
		Comment:   in.Comment,
		GuestName: in.GuestName,
	})
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) webhook(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "That payment notice could not be read."})
		return
	}
	if err := s.Svc.ApplyWebhook(r.Context(), body, r.Header.Get("X-Paystack-Signature")); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) mockPay(w http.ResponseWriter, r *http.Request) {
	if s.Svc.Pay == nil || !s.Svc.Pay.Mock() {
		writeJSON(w, 404, map[string]string{"error": "Mock payments are turned off."})
		return
	}
	var in struct {
		Reference string `json:"reference"`
		Channel   string `json:"channel"`
	}
	_ = readJSON(r, &in)
	method := "card"
	if in.Channel == "mobile_money" {
		method = "mobile_money"
	}
	order, rec, err := s.Svc.ConfirmReference(r.Context(), in.Reference, method)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"order": order, "receipt": rec})
}

func (s *Server) payStatus(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.PaymentStatus(r.Context(), r.URL.Query().Get("reference"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) payVerify(w http.ResponseWriter, r *http.Request) {
	ref := strings.TrimSpace(r.URL.Query().Get("reference"))
	if ref == "" {
		ref = strings.TrimSpace(r.URL.Query().Get("trxref"))
	}
	if ref == "" && r.Method == http.MethodPost {
		var in struct {
			Reference string `json:"reference"`
		}
		_ = readJSON(r, &in)
		ref = strings.TrimSpace(in.Reference)
	}
	out, err := s.Svc.VerifyPayment(r.Context(), ref)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) getPayouts(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.PayoutStatus(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) listPayoutBanks(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListPayoutBanks(r.Context(), s.actor(r), r.URL.Query().Get("country"), r.URL.Query().Get("type"))
	s.ok(w, out, err)
}

func (s *Server) resolvePayoutAccount(w http.ResponseWriter, r *http.Request) {
	var in struct {
		BankCode      string `json:"bankCode"`
		AccountNumber string `json:"accountNumber"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that. Check the account details and try again."})
		return
	}
	out, err := s.Svc.ResolvePayoutAccount(r.Context(), s.actor(r), in.BankCode, in.AccountNumber)
	s.ok(w, out, err)
}

func (s *Server) savePayoutAccount(w http.ResponseWriter, r *http.Request) {
	var in service.PayoutInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that. Check the payout details and try again."})
		return
	}
	out, err := s.Svc.SavePayoutAccount(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) removePayoutAccount(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.RemovePayoutAccount(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) businessOverview(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	out, err := s.Svc.BusinessOverview(r.Context(), s.actor(r), from, to, parseBranchParam(r))
	s.ok(w, out, err)
}

func (s *Server) orderStats(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	out, err := s.Svc.OrderStats(r.Context(), s.actor(r), from, to, parseBranchParam(r))
	s.ok(w, out, err)
}

func (s *Server) listOrders(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	orders, err := s.Svc.ListOrdersFiltered(r.Context(), s.actor(r), parseBranchParam(r), from, to, r.URL.Query().Get("channel"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, orders)
}

func (s *Server) orderStatus(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in struct {
		Status string `json:"status"`
	}
	_ = readJSON(r, &in)
	order, err := s.Svc.SetOrderStatus(r.Context(), s.actor(r), id, in.Status)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, order)
}

func (s *Server) toggleOrderLine(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in struct {
		Done bool `json:"done"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.ToggleOrderLineDone(r.Context(), s.actor(r), id, chi.URLParam(r, "lineID"), in.Done)
	s.ok(w, out, err)
}

func (s *Server) recallOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.RecallOrder(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) markOrderPrinted(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.MarkOrderPrinted(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) orderReceipt(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.OrderReceiptSnapshot(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) updateKitchenSettings(w http.ResponseWriter, r *http.Request) {
	var in service.KitchenSettingsInput
	_ = readJSON(r, &in)
	out, err := s.Svc.UpdateKitchenSettings(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) floorSnapshot(w http.ResponseWriter, r *http.Request) {
	var branch primitive.ObjectID
	if b := r.URL.Query().Get("branchId"); b != "" {
		branch, _ = primitive.ObjectIDFromHex(b)
	}
	out, err := s.Svc.FloorSnapshot(r.Context(), s.actor(r), branch)
	s.ok(w, out, err)
}

func (s *Server) saveFloorLayout(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Items []service.FloorLayoutItem `json:"items"`
	}
	_ = readJSON(r, &in)
	if err := s.Svc.SaveFloorLayout(r.Context(), s.actor(r), in.Items); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) moveOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in struct {
		TargetTableID string `json:"targetTableId"`
	}
	_ = readJSON(r, &in)
	tid, err := primitive.ObjectIDFromHex(in.TargetTableID)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "Choose a destination table."})
		return
	}
	out, err := s.Svc.MoveOrderToTable(r.Context(), s.actor(r), id, tid)
	s.ok(w, out, err)
}

func (s *Server) mergeTables(w http.ResponseWriter, r *http.Request) {
	var in struct {
		SourceTableID string `json:"sourceTableId"`
		TargetTableID string `json:"targetTableId"`
		CombineBills  bool   `json:"combineBills"`
	}
	_ = readJSON(r, &in)
	srcID, err1 := primitive.ObjectIDFromHex(in.SourceTableID)
	dstID, err2 := primitive.ObjectIDFromHex(in.TargetTableID)
	if err1 != nil || err2 != nil {
		writeJSON(w, 400, map[string]string{"error": "Choose both a source and destination table."})
		return
	}
	out, err := s.Svc.MergeTables(r.Context(), s.actor(r), srcID, dstID, in.CombineBills)
	s.ok(w, out, err)
}

func (s *Server) createStaffOrder(w http.ResponseWriter, r *http.Request) {
	var in service.StaffOrderInput
	_ = readJSON(r, &in)
	out, err := s.Svc.CreateStaffOrder(r.Context(), s.actor(r), in)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) startOrderMoMoPrompt(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in service.MoMoPromptInput
	_ = readJSON(r, &in)
	out, err := s.Svc.StartOrderMoMoPrompt(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) submitPosMoMoOTP(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reference string `json:"reference"`
		OTP       string `json:"otp"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.SubmitOrderMoMoOTP(r.Context(), s.actor(r), in.Reference, in.OTP)
	s.ok(w, out, err)
}

func (s *Server) verifyPosMoMo(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reference string `json:"reference"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.VerifyOrderMoMo(r.Context(), s.actor(r), in.Reference)
	s.ok(w, out, err)
}

func (s *Server) simulatePosMoMo(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reference string `json:"reference"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.SimulateOrderMoMo(r.Context(), s.actor(r), in.Reference)
	s.ok(w, out, err)
}

func (s *Server) settleOrderCash(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in struct {
		CashTendered int64 `json:"cashTendered"`
	}
	_ = readJSON(r, &in)
	order, rec, err := s.Svc.SettleOrderCash(r.Context(), s.actor(r), id, in.CashTendered)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"order": order, "receipt": rec})
}

func (s *Server) releaseOrderOpenTab(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.ReleaseOrderToOpenTab(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) sendOrderReceiptPhone(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in struct {
		Phone   string `json:"phone"`
		Channel string `json:"channel"`
	}
	_ = readJSON(r, &in)
	if err := s.Svc.SendOrderReceiptPhone(r.Context(), s.actor(r), id, in.Phone, in.Channel); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) markPaid(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	order, rec, err := s.Svc.MarkCounterPaid(r.Context(), s.actor(r), id)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"order": order, "receipt": rec})
}

func (s *Server) cancelOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	order, err := s.Svc.SetOrderStatus(r.Context(), s.actor(r), id, model.OrderCancelled)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, order)
}

func (s *Server) listCategories(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListCategories(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) saveCategory(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name        string   `json:"name"`
		Sort        int      `json:"sort"`
		Active      *bool    `json:"active"`
		ScheduleIDs []string `json:"scheduleIds"`
	}
	_ = readJSON(r, &in)
	active := true
	if in.Active != nil {
		active = *in.Active
	}
	var id primitive.ObjectID
	if raw := chi.URLParam(r, "id"); raw != "" {
		var ok bool
		id, ok = oid(w, raw)
		if !ok {
			return
		}
	}
	out, err := s.Svc.SaveCategoryWithSchedules(r.Context(), s.actor(r), id, in.Name, in.Sort, active, in.ScheduleIDs)
	s.ok(w, out, err)
}

func (s *Server) getMenuControl(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.GetMenuControl(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) updateMenuControl(w http.ResponseWriter, r *http.Request) {
	var in service.MenuControlInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read those menu schedule settings."})
		return
	}
	out, err := s.Svc.UpdateMenuControl(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) adjustItemStock(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in service.StockPatchInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that stock update."})
		return
	}
	out, err := s.Svc.AdjustItemStock(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) resetMenuStock(w http.ResponseWriter, r *http.Request) {
	n, err := s.Svc.ResetAllStockNow(r.Context(), s.actor(r))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "resetCount": n})
}

func (s *Server) deleteCategory(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	if err := s.Svc.DeleteCategory(r.Context(), s.actor(r), id); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) listItems(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListItems(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) saveItem(w http.ResponseWriter, r *http.Request) {
	var in service.ItemInput
	if err := readJSON(r, &in); err != nil {
		s.fail(w, err)
		return
	}
	var id primitive.ObjectID
	if raw := chi.URLParam(r, "id"); raw != "" {
		var ok bool
		id, ok = oid(w, raw)
		if !ok {
			return
		}
	}
	if r.Method == http.MethodPost {
		in.Active = true
	}
	out, err := s.Svc.SaveItem(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) itemPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	f, ok := readUploadFile(w, r)
	if !ok {
		return
	}
	defer f.Close()
	out, err := s.Svc.SetItemPhoto(r.Context(), s.actor(r), id, f, "")
	s.ok(w, out, err)
}

func (s *Server) addItemPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	f, ok := readUploadFile(w, r)
	if !ok {
		return
	}
	defer f.Close()
	out, err := s.Svc.AddItemPhoto(r.Context(), s.actor(r), id, f)
	s.ok(w, out, err)
}

func (s *Server) deleteItemPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.DeleteItemPhoto(r.Context(), s.actor(r), id, chi.URLParam(r, "photoID"))
	s.ok(w, out, err)
}

func (s *Server) setPrimaryItemPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.SetPrimaryItemPhoto(r.Context(), s.actor(r), id, chi.URLParam(r, "photoID"))
	s.ok(w, out, err)
}

func (s *Server) setOptionPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	f, ok := readUploadFile(w, r)
	if !ok {
		return
	}
	defer f.Close()
	out, err := s.Svc.SetOptionPhoto(
		r.Context(),
		s.actor(r),
		id,
		chi.URLParam(r, "groupID"),
		chi.URLParam(r, "optionID"),
		f,
	)
	s.ok(w, out, err)
}

func (s *Server) deleteOptionPhoto(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.DeleteOptionPhoto(
		r.Context(),
		s.actor(r),
		id,
		chi.URLParam(r, "groupID"),
		chi.URLParam(r, "optionID"),
	)
	s.ok(w, out, err)
}

func readUploadFile(w http.ResponseWriter, r *http.Request) (io.ReadCloser, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, service.MaxBrandImage+(1<<20))
	if err := r.ParseMultipartForm(service.MaxBrandImage + (1 << 20)); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That photo is over 8 MB. Try a smaller one."})
		return nil, false
	}
	f, _, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "Choose a photo to upload."})
		return nil, false
	}
	return f, true
}

func (s *Server) listTables(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListTables(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) saveTable(w http.ResponseWriter, r *http.Request) {
	var in struct {
		BranchID string `json:"branchId"`
		Label    string `json:"label"`
		Seats    int    `json:"seats"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	var bid primitive.ObjectID
	if in.BranchID != "" {
		var err error
		if bid, err = primitive.ObjectIDFromHex(in.BranchID); err != nil {
			writeJSON(w, 400, map[string]string{"error": "Choose a branch."})
			return
		}
	}
	var id primitive.ObjectID
	if raw := chi.URLParam(r, "id"); raw != "" {
		var ok bool
		id, ok = oid(w, raw)
		if !ok {
			return
		}
	}
	out, err := s.Svc.SaveTable(r.Context(), s.actor(r), id, bid, in.Label, in.Seats)
	s.ok(w, out, err)
}

func (s *Server) tableQR(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	b, err := s.Svc.TableQR(r.Context(), s.actor(r), id)
	if err != nil {
		s.fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	_, _ = w.Write(b)
}

func (s *Server) tableCard(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	b, _, err := s.Svc.TableCard(r.Context(), s.actor(r), id)
	if err != nil {
		s.fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", "inline; filename=table-card.pdf")
	_, _ = w.Write(b)
}

func (s *Server) listCalls(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	out, err := s.Svc.ListCallsFiltered(r.Context(), s.actor(r), parseBranchParam(r), from, to)
	s.ok(w, out, err)
}

func (s *Server) ackCall(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.AckCall(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) doneCall(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.DoneCall(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) couponOverview(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	out, err := s.Svc.CouponOverviewFiltered(r.Context(), s.actor(r), from, to, parseBranchParam(r))
	s.ok(w, out, err)
}

func (s *Server) updateAutoRewards(w http.ResponseWriter, r *http.Request) {
	var in service.AutoRewardsConfig
	_ = readJSON(r, &in)
	out, err := s.Svc.UpdateAutoRewards(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) listCoupons(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListCoupons(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) createCoupon(w http.ResponseWriter, r *http.Request) {
	var in service.CouponInput
	in.Active = true
	_ = readJSON(r, &in)
	out, err := s.Svc.CreateCoupon(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) updateCoupon(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in service.CouponInput
	_ = readJSON(r, &in)
	out, err := s.Svc.UpdateCoupon(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) issueCoupon(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in struct {
		GuestID string `json:"guestId"`
		Channel string `json:"channel"`
		Phone   string `json:"phone"`
		Email   string `json:"email"`
		Note    string `json:"note"`
	}
	_ = readJSON(r, &in)
	var gid primitive.ObjectID
	if in.GuestID != "" {
		gid, _ = primitive.ObjectIDFromHex(in.GuestID)
	}
	out, err := s.Svc.IssueManualCodeWithDelivery(r.Context(), s.actor(r), id, service.IssueCodeInput{
		GuestID: gid,
		Channel: in.Channel,
		Phone:   in.Phone,
		Email:   in.Email,
		Note:    in.Note,
	})
	s.ok(w, out, err)
}

func (s *Server) listCodes(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListCouponCodes(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) revokeCouponCode(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.RevokeCouponCode(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) detectQuiet(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.SpotQuietHours(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) setQuiet(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Windows []model.QuietWindow `json:"windows"`
	}
	_ = readJSON(r, &in)
	if err := s.Svc.SetQuietHours(r.Context(), s.actor(r), in.Windows); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"windows": in.Windows})
}

func (s *Server) customers(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	q := r.URL.Query()
	out, err := s.Svc.ListCustomersFiltered(r.Context(), s.actor(r), q.Get("q"), q.Get("tag"), q.Get("sort"), parseBranchParam(r), from, to)
	s.ok(w, out, err)
}

func (s *Server) customer(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	p, orders, err := s.Svc.GetCustomer(r.Context(), s.actor(r), id)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"customer": p, "orders": orders})
}

func (s *Server) patchCustomer(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in service.CustomerPatch
	_ = readJSON(r, &in)
	out, err := s.Svc.UpdateCustomer(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) campaigns(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListCampaigns(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) sendCampaign(w http.ResponseWriter, r *http.Request) {
	var in service.CampaignInput
	_ = readJSON(r, &in)
	out, err := s.Svc.SendCampaign(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) messages(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListMessages(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) analytics(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	var branch primitive.ObjectID
	if b := r.URL.Query().Get("branchId"); b != "" {
		branch, _ = primitive.ObjectIDFromHex(b)
	}
	out, err := s.Svc.AnalyticsReport(r.Context(), s.actor(r), from, to, branch)
	s.ok(w, out, err)
}

func (s *Server) listFeedback(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	out, err := s.Svc.ListFeedbackFiltered(r.Context(), s.actor(r), parseBranchParam(r), from, to)
	s.ok(w, out, err)
}

func (s *Server) updateFeedback(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in service.FeedbackPatchInput
	_ = readJSON(r, &in)
	out, err := s.Svc.UpdateFeedback(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) seeFeedback(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	if err := s.Svc.SeeFeedback(r.Context(), s.actor(r), id); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) recoverFeedback(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in service.FeedbackRecoveryInput
	_ = readJSON(r, &in)
	out, err := s.Svc.RecoverFeedback(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) searchReceipts(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	q := r.URL.Query()
	out, err := s.Svc.SearchReceiptsFiltered(r.Context(), s.actor(r), q.Get("q"), q.Get("table"), q.Get("method"), parseBranchParam(r), from, to)
	s.ok(w, out, err)
}

func (s *Server) resend(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in struct {
		Channel string `json:"channel"`
	}
	_ = readJSON(r, &in)
	if err := s.Svc.ResendReceipt(r.Context(), s.actor(r), id, in.Channel); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"message": "The receipt is on its way."})
}

func (s *Server) statement(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	if from.IsZero() {
		from = time.Now().UTC().Add(-30 * 24 * time.Hour)
	}
	if to.IsZero() {
		to = time.Now().UTC().Add(time.Second)
	}
	branch := parseBranchParam(r)
	format := r.URL.Query().Get("format")
	switch format {
	case "pdf":
		b, err := s.Svc.StatementPDFForBranch(r.Context(), s.actor(r), from, to, branch)
		if err != nil {
			s.fail(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		_, _ = w.Write(b)
	case "csv":
		b, err := s.Svc.StatementCSVForBranch(r.Context(), s.actor(r), from, to, branch)
		if err != nil {
			s.fail(w, err)
			return
		}
		w.Header().Set("Content-Type", "text/csv")
		_, _ = w.Write([]byte(b))
	default:
		st, recs, err := s.Svc.StatementForBranch(r.Context(), s.actor(r), from, to, branch)
		if err != nil {
			s.fail(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"statement": st, "receipts": recs})
	}
}

func (s *Server) listStaff(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListStaff(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) saveStaff(w http.ResponseWriter, r *http.Request) {
	var in service.StaffInput
	_ = readJSON(r, &in)
	var id primitive.ObjectID
	if raw := chi.URLParam(r, "id"); raw != "" {
		var ok bool
		id, ok = oid(w, raw)
		if !ok {
			return
		}
	}
	out, err := s.Svc.SaveStaff(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) resendStaffInvite(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That team member")
	if !ok {
		return
	}
	out, err := s.Svc.ResendInvite(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) cancelStaffInvite(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That team member")
	if !ok {
		return
	}
	if err := s.Svc.CancelInvite(r.Context(), s.actor(r), id); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) sendStaffPasswordReset(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That team member")
	if !ok {
		return
	}
	out, err := s.Svc.SendPasswordReset(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) inviteDetails(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.InviteDetails(r.Context(), chi.URLParam(r, "token"))
	s.ok(w, out, err)
}

func (s *Server) acceptInvite(w http.ResponseWriter, r *http.Request) {
	var in service.AcceptInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.AcceptInvite(r.Context(), chi.URLParam(r, "token"), in)
	out = s.Svc.WithAccess(r.Context(), out, err)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) branches(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListBranches(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) saveBranch(w http.ResponseWriter, r *http.Request) {
	var in service.BranchInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read those branch details."})
		return
	}
	var id primitive.ObjectID
	if raw := chi.URLParam(r, "id"); raw != "" {
		var ok bool
		id, ok = oid(w, raw)
		if !ok {
			return
		}
	}
	out, err := s.Svc.SaveBranchDetails(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) deleteBranch(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	if err := s.Svc.DeleteBranch(r.Context(), s.actor(r), id); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	a := s.actor(r)
	if err := a.Need(rbac.SettingsView); err != nil {
		s.fail(w, err)
		return
	}
	rest, err := s.Svc.Restaurant(r.Context(), a.RestaurantID)
	s.ok(w, rest, err)
}

func (s *Server) putSettings(w http.ResponseWriter, r *http.Request) {
	var in model.Restaurant
	_ = readJSON(r, &in)
	out, err := s.Svc.UpdateSettings(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) getBilling(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.GetBilling(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) switchTrialPlan(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Plan     string `json:"plan"`
		Interval string `json:"interval"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that plan selection."})
		return
	}
	out, err := s.Svc.SwitchTrialPlan(r.Context(), s.actor(r), in.Plan, in.Interval)
	s.ok(w, out, err)
}

func (s *Server) startBillingCheckout(w http.ResponseWriter, r *http.Request) {
	var in service.BillingCheckoutInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that billing request."})
		return
	}
	out, err := s.Svc.StartSubscriptionCheckout(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) startExtraBranchesCheckout(w http.ResponseWriter, r *http.Request) {
	var in struct {
		AddBranches int    `json:"addBranches"`
		Channel     string `json:"channel"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that extra-branch request."})
		return
	}
	out, err := s.Svc.StartExtraBranchesCheckout(r.Context(), s.actor(r), in.AddBranches, in.Channel)
	s.ok(w, out, err)
}

func (s *Server) startMessagePackCheckout(w http.ResponseWriter, r *http.Request) {
	var in struct {
		PackID  string `json:"packId"`
		Channel string `json:"channel"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that message pack request."})
		return
	}
	out, err := s.Svc.StartMessagePackCheckout(r.Context(), s.actor(r), in.PackID, in.Channel)
	s.ok(w, out, err)
}

func (s *Server) messagesSummary(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.MessagingSummary(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) verifyBillingPayment(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reference string `json:"reference"`
		Mock      bool   `json:"mock"`
	}
	_ = readJSON(r, &in)
	if in.Reference == "" {
		in.Reference = r.URL.Query().Get("reference")
	}
	out, err := s.Svc.VerifyBillingPayment(r.Context(), s.actor(r), in.Reference, in.Mock)
	s.ok(w, out, err)
}

func (s *Server) patchProfile(w http.ResponseWriter, r *http.Request) {
	var in service.ProfileInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That didn't go through. Please try again."})
		return
	}
	out, err := s.Svc.UpdateProfile(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) brandImage(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, service.MaxBrandImage+(1<<20))
	if err := r.ParseMultipartForm(service.MaxBrandImage + (1 << 20)); err != nil {
		writeJSON(w, 400, map[string]string{"error": "That photo is over 8 MB. Try a smaller one."})
		return
	}
	f, _, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "Choose a photo to upload."})
		return
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, service.MaxBrandImage+1))
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "That photo didn't come through. Try again."})
		return
	}
	out, err := s.Svc.SetBrandImage(r.Context(), s.actor(r), chi.URLParam(r, "kind"), data)
	s.ok(w, out, err)
}

func (s *Server) removeBrandImage(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.RemoveBrandImage(r.Context(), s.actor(r), chi.URLParam(r, "kind"))
	s.ok(w, out, err)
}

func (s *Server) onboardingStep(w http.ResponseWriter, r *http.Request) {
	var in struct {
		State string `json:"state"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.MarkOnboarding(r.Context(), s.actor(r), chi.URLParam(r, "step"), in.State)
	s.ok(w, out, err)
}

func (s *Server) addTables(w http.ResponseWriter, r *http.Request) {
	var in struct {
		BranchID string   `json:"branchId"`
		Count    int      `json:"count"`
		Seats    int      `json:"seats"`
		Prefix   string   `json:"prefix"`
		Labels   []string `json:"labels"`
	}
	_ = readJSON(r, &in)
	var bid primitive.ObjectID
	if in.BranchID != "" {
		var err error
		if bid, err = primitive.ObjectIDFromHex(in.BranchID); err != nil {
			writeJSON(w, 400, map[string]string{"error": "Choose a branch."})
			return
		}
	}
	out, err := s.Svc.AddTablesWithOptions(r.Context(), s.actor(r), service.BulkTablesInput{
		BranchID: bid,
		Count:    in.Count,
		Seats:    in.Seats,
		Prefix:   in.Prefix,
		Labels:   in.Labels,
	})
	s.ok(w, out, err)
}

// receiptsByPhone lists receipts for the number proven by a lookup pass.
func (s *Server) receiptsByPhone(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ReceiptsForLookup(r.Context(), bearer(r))
	s.ok(w, out, err)
}

func (s *Server) receiptCode(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Phone string `json:"phone"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "Enter the phone number you gave the restaurant."})
		return
	}
	out, err := s.Svc.RequestReceiptCode(r.Context(), in.Phone)
	s.ok(w, out, err)
}

func (s *Server) receiptVerify(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Phone string `json:"phone"`
		Code  string `json:"code"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "Enter the code we texted you."})
		return
	}
	out, err := s.Svc.VerifyReceiptCode(r.Context(), in.Phone, in.Code)
	s.ok(w, out, err)
}

func (s *Server) publicReceipt(w http.ResponseWriter, r *http.Request) {
	rec, err := s.Svc.ReceiptByRef(r.Context(), chi.URLParam(r, "number"))
	s.ok(w, rec, err)
}

func (s *Server) publicReceiptPDF(w http.ResponseWriter, r *http.Request) {
	rec, err := s.Svc.ReceiptByRef(r.Context(), chi.URLParam(r, "number"))
	if err != nil {
		s.fail(w, err)
		return
	}
	b, err := s.Svc.EnsureReceiptPDF(r.Context(), &rec)
	if err != nil {
		s.fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", "inline; filename="+rec.Number+".pdf")
	_, _ = w.Write(b)
}

func (s *Server) verify(w http.ResponseWriter, r *http.Request) {
	rec, err := s.Svc.ReceiptByRef(r.Context(), chi.URLParam(r, "number"))
	if err != nil {
		writeJSON(w, 404, map[string]any{"genuine": false, "message": "We couldn't find that receipt."})
		return
	}
	writeJSON(w, 200, map[string]any{
		"genuine": true, "message": "This receipt is genuine.",
		"number": rec.Number, "restaurant": rec.RestaurantName, "total": rec.Total, "currency": rec.Currency,
		"createdAt": rec.CreatedAt, "table": rec.TableLabel,
	})
}

func (s *Server) publicCoupon(w http.ResponseWriter, r *http.Request) {
	code, rest, err := s.Svc.PublicCoupon(r.Context(), chi.URLParam(r, "code"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"coupon": code, "restaurant": rest.Name})
}

func (s *Server) unsub(w http.ResponseWriter, r *http.Request) {
	if err := s.Svc.Unsubscribe(r.Context(), chi.URLParam(r, "token")); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"message": "You're unsubscribed. We won't send more offers."})
}

func (s *Server) files(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(chi.URLParam(r, "*"), "/")
	body, ct, err := s.Svc.Store.Open(r.Context(), key)
	if err != nil {
		writeJSON(w, 404, map[string]string{"error": "We couldn't find that file."})
		return
	}
	defer body.Close()
	w.Header().Set("Content-Type", ct)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if strings.HasPrefix(ct, "image/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "public, max-age=3600")
	}
	_, _ = io.Copy(w, body)
}

func (s *Server) ws(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("token")
	if raw == "" {
		raw = bearer(r)
	}
	var restID, tableID string
	var staff *service.Actor // nil for guests
	tokens := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}
	if claims, err := tokens.Parse(raw); err == nil && claims.Kind == "staff" {
		a, ok := s.liveActor(r.Context(), claims)
		if !ok {
			writeJSON(w, 401, map[string]string{"error": "Sign in to continue."})
			return
		}
		restID = claims.RestaurantID
		staff = &a
	} else {
		tc, err := s.Svc.TableByToken(r.Context(), raw)
		if err != nil {
			writeJSON(w, 401, map[string]string{"error": "Sign in to continue."})
			return
		}
		restID = tc.Restaurant.ID.Hex()
		tableID = tc.Table.ID.Hex()
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{"*"}})
	if err != nil {
		return
	}
	defer conn.Close(websocket.StatusNormalClosure, "")
	if s.Hub == nil {
		return
	}
	ch, unsub := s.Hub.Subscribe(restID, tableID)
	defer unsub()
	ctx := r.Context()
	// Staff access is checked again every so often, so a removed permission,
	// deactivation or sign-out-everywhere also closes open live connections.
	recheck := time.NewTicker(30 * time.Second)
	defer recheck.Stop()
	go func() {
		for {
			if _, _, err := conn.Read(ctx); err != nil {
				return
			}
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return
		case <-recheck.C:
			if staff == nil {
				continue
			}
			claims, _ := tokens.Parse(raw)
			a, ok := s.liveActor(ctx, claims)
			if !ok {
				conn.Close(websocket.StatusPolicyViolation, "signed out")
				return
			}
			staff = &a
		case ev, ok := <-ch:
			if !ok {
				return
			}
			if staff != nil && !wsAllowed(*staff, ev.Type) {
				continue
			}
			if staff == nil && ev.Type == "feedback.created" {
				continue
			}
			b, _ := json.Marshal(ev)
			if err := conn.Write(ctx, websocket.MessageText, b); err != nil {
				return
			}
		}
	}
}

func (s *Server) ok(w http.ResponseWriter, v any, err error) {
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) fail(w http.ResponseWriter, err error) {
	var op *service.OpError
	if errors.As(err, &op) {
		body := map[string]string{"error": op.Msg}
		if op.Reason != "" {
			body["code"] = op.Reason
		} else if op.Code == 403 {
			body["code"] = "forbidden"
		}
		if op.Perm != "" {
			body["permission"] = op.Perm
		}
		writeJSON(w, op.Code, body)
		return
	}
	if errors.Is(err, mongo.ErrNoDocuments) {
		writeJSON(w, 404, map[string]string{"error": "We couldn't find that."})
		return
	}
	reportError(w, err)
	writeJSON(w, 500, map[string]string{"error": "That didn't go through. Please try again."})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func readJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	return dec.Decode(dst)
}

func bearer(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if strings.HasPrefix(h, "Bearer ") {
		return strings.TrimPrefix(h, "Bearer ")
	}
	return ""
}

func oid(w http.ResponseWriter, raw string) (primitive.ObjectID, bool) {
	id, err := primitive.ObjectIDFromHex(raw)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "That link doesn't look right."})
		return id, false
	}
	return id, true
}

func allowedOrigins(raw string) []string {
	seen := map[string]bool{}
	out := []string{}
	add := func(o string) {
		o = strings.TrimRight(strings.TrimSpace(o), "/")
		if o != "" && !seen[o] {
			seen[o] = true
			out = append(out, o)
		}
	}
	for _, part := range strings.Split(raw, ",") {
		add(part)
	}
	add("http://localhost:3000")
	add("http://127.0.0.1:3000")
	add("http://localhost:3100")
	add("http://127.0.0.1:3100")
	return out
}

func parseRange(r *http.Request) (time.Time, time.Time) {
	from, _ := time.Parse(time.RFC3339, r.URL.Query().Get("from"))
	to, _ := time.Parse(time.RFC3339, r.URL.Query().Get("to"))
	return from, to
}

func parseBranchParam(r *http.Request) primitive.ObjectID {
	b := strings.TrimSpace(r.URL.Query().Get("branchId"))
	if b == "" || b == "all" {
		return primitive.NilObjectID
	}
	id, _ := primitive.ObjectIDFromHex(b)
	return id
}
