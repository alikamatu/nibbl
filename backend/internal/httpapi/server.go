package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/realtime"
	"github.com/nibbl-menu/nibbl/internal/service"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

type Server struct {
	Svc *service.Service
	Cfg config.Config
	Hub *realtime.Hub
}

type ctxKey int

const keyClaims ctxKey = 1

func (s *Server) Handler() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.RealIP, middleware.Recoverer)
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
	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]string{"status": "ok"})
	})
	r.Get("/api/ws", s.ws)
	r.Get("/api/files/*", s.files)

	r.Group(func(r chi.Router) {
		r.Use(newRateLimiter(10, time.Minute).middleware)
		r.Post("/api/auth/login", s.login)
		r.Post("/api/auth/signup", s.signup)
		r.Post("/api/auth/forgot", s.forgotPassword)
		r.Post("/api/auth/reset", s.resetPassword)
	})
	r.Post("/api/webhooks/paystack", s.webhook)
	r.Post("/api/payments/mock/complete", s.mockPay)
	r.Get("/api/payments/status", s.payStatus)
	r.Get("/api/guest/receipts", s.receiptsByPhone)
	r.Get("/api/r/{number}", s.publicReceipt)
	r.Get("/api/r/{number}/pdf", s.publicReceiptPDF)
	r.Get("/api/verify/{number}", s.verify)
	r.Get("/api/c/{code}", s.publicCoupon)
	r.Post("/api/unsubscribe/{token}", s.unsub)
	r.Get("/api/unsubscribe/{token}", s.unsub)

	r.Route("/api/t/{token}", func(r chi.Router) {
		r.Get("/", s.menu)
		r.Post("/recognise", s.recognise)
		r.Post("/otp", s.otp)
		r.Post("/otp/verify", s.verifyOTP)
		r.Post("/cart/lines", s.addLine)
		r.Patch("/cart/lines/{lineID}", s.updateLine)
		r.Delete("/cart/lines/{lineID}", s.deleteLine)
		r.Post("/cart/usual", s.usual)
		r.Post("/orders", s.place)
		r.Get("/orders/{id}", s.guestOrder)
		r.Post("/orders/{id}/pay", s.pay)
		r.Post("/orders/{id}/split", s.split)
		r.Post("/calls", s.call)
		r.Post("/feedback", s.feedback)
	})

	r.Group(func(r chi.Router) {
		r.Use(s.withStaff)
		r.Get("/api/me", s.me)
		r.Get("/api/orders", s.listOrders)
		r.Patch("/api/orders/{id}/status", s.orderStatus)
		r.Post("/api/orders/{id}/mark-paid", s.markPaid)
		r.Post("/api/orders/{id}/cancel", s.cancelOrder)
		r.Get("/api/categories", s.listCategories)
		r.Post("/api/categories", s.saveCategory)
		r.Patch("/api/categories/{id}", s.saveCategory)
		r.Delete("/api/categories/{id}", s.deleteCategory)
		r.Get("/api/items", s.listItems)
		r.Post("/api/items", s.saveItem)
		r.Patch("/api/items/{id}", s.saveItem)
		r.Post("/api/items/{id}/photo", s.itemPhoto)
		r.Post("/api/items/{id}/photos", s.addItemPhoto)
		r.Delete("/api/items/{id}/photos/{photoID}", s.deleteItemPhoto)
		r.Post("/api/items/{id}/photos/{photoID}/primary", s.setPrimaryItemPhoto)
		r.Post("/api/items/{id}/modifiers/{groupID}/options/{optionID}/photo", s.setOptionPhoto)
		r.Delete("/api/items/{id}/modifiers/{groupID}/options/{optionID}/photo", s.deleteOptionPhoto)
		r.Get("/api/tables", s.listTables)
		r.Post("/api/tables", s.saveTable)
		r.Patch("/api/tables/{id}", s.saveTable)
		r.Get("/api/tables/{id}/qr.png", s.tableQR)
		r.Get("/api/tables/{id}/card.pdf", s.tableCard)
		r.Get("/api/calls", s.listCalls)
		r.Post("/api/calls/{id}/ack", s.ackCall)
		r.Post("/api/calls/{id}/done", s.doneCall)
		r.Get("/api/coupons", s.listCoupons)
		r.Post("/api/coupons", s.createCoupon)
		r.Patch("/api/coupons/{id}", s.updateCoupon)
		r.Post("/api/coupons/{id}/issue", s.issueCoupon)
		r.Get("/api/coupon-codes", s.listCodes)
		r.Post("/api/quiet-hours/detect", s.detectQuiet)
		r.Put("/api/quiet-hours", s.setQuiet)
		r.Get("/api/customers", s.customers)
		r.Get("/api/customers/{id}", s.customer)
		r.Patch("/api/customers/{id}", s.patchCustomer)
		r.Get("/api/campaigns", s.campaigns)
		r.Post("/api/campaigns", s.sendCampaign)
		r.Get("/api/messages", s.messages)
		r.Get("/api/analytics", s.analytics)
		r.Get("/api/feedback", s.listFeedback)
		r.Post("/api/feedback/{id}/seen", s.seeFeedback)
		r.Get("/api/receipts", s.searchReceipts)
		r.Post("/api/receipts/{id}/resend", s.resend)
		r.Get("/api/statements", s.statement)
		r.Get("/api/staff", s.listStaff)
		r.Post("/api/staff", s.saveStaff)
		r.Patch("/api/staff/{id}", s.saveStaff)
		r.Get("/api/branches", s.branches)
		r.Post("/api/branches", s.saveBranch)
		r.Patch("/api/branches/{id}", s.saveBranch)
		r.Get("/api/settings", s.getSettings)
		r.Put("/api/settings", s.putSettings)
		r.Patch("/api/profile", s.patchProfile)
		r.Post("/api/profile/{kind}", s.brandImage)
		r.Delete("/api/profile/{kind}", s.removeBrandImage)
		r.Put("/api/onboarding/{step}", s.onboardingStep)
		r.Post("/api/tables/bulk", s.addTables)
	})
	return r
}

func (s *Server) withStaff(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, err := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.Parse(bearer(r))
		if err != nil || claims.Kind != "staff" {
			writeJSON(w, 401, map[string]string{"error": "Sign in to continue."})
			return
		}
		ctx := context.WithValue(r.Context(), keyClaims, claims)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (s *Server) actor(r *http.Request) service.Actor {
	c := r.Context().Value(keyClaims).(*auth.Claims)
	rid, _ := primitive.ObjectIDFromHex(c.RestaurantID)
	sid, _ := primitive.ObjectIDFromHex(c.StaffID)
	var bid primitive.ObjectID
	if c.BranchID != "" {
		bid, _ = primitive.ObjectIDFromHex(c.BranchID)
	}
	return service.Actor{RestaurantID: rid, StaffID: sid, BranchID: bid, Role: c.Role}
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
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	a := s.actor(r)
	rest, err := s.Svc.Restaurant(r.Context(), a.RestaurantID)
	if err != nil {
		s.fail(w, err)
		return
	}
	branches, _ := s.Svc.ListBranches(r.Context(), a)
	writeJSON(w, 200, map[string]any{"restaurant": rest, "branches": branches, "role": a.Role})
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

func (s *Server) place(w http.ResponseWriter, r *http.Request) {
	var in struct {
		CouponCode string `json:"couponCode"`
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
	}
	order, err := s.Svc.PlaceOrder(r.Context(), chi.URLParam(r, "token"), in.CouponCode, gid)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, order)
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
	writeJSON(w, 200, map[string]any{"order": order, "receipt": rec})
}

func (s *Server) pay(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Method  string `json:"method"`
		Channel string `json:"channel"`
		SplitID string `json:"splitId"`
		Email   string `json:"email"`
	}
	_ = readJSON(r, &in)
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.StartPayment(r.Context(), chi.URLParam(r, "token"), id, in.Method, in.Channel, in.SplitID, in.Email)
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
		OrderID string `json:"orderId"`
		Rating  int    `json:"rating"`
		Comment string `json:"comment"`
	}
	_ = readJSON(r, &in)
	id, err := primitive.ObjectIDFromHex(in.OrderID)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't find that order."})
		return
	}
	out, err := s.Svc.LeaveFeedback(r.Context(), chi.URLParam(r, "token"), id, in.Rating, in.Comment)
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

func (s *Server) listOrders(w http.ResponseWriter, r *http.Request) {
	var branch primitive.ObjectID
	if b := r.URL.Query().Get("branchId"); b != "" {
		branch, _ = primitive.ObjectIDFromHex(b)
	}
	orders, err := s.Svc.ListOrders(r.Context(), s.actor(r), branch)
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
		Name   string `json:"name"`
		Sort   int    `json:"sort"`
		Active *bool  `json:"active"`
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
	out, err := s.Svc.SaveCategory(r.Context(), s.actor(r), id, in.Name, in.Sort, active)
	s.ok(w, out, err)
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
	_ = readJSON(r, &in)
	bid, err := primitive.ObjectIDFromHex(in.BranchID)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "Choose a branch."})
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
	out, err := s.Svc.ListCalls(r.Context(), s.actor(r))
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

func (s *Server) listCoupons(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListCoupons(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) createCoupon(w http.ResponseWriter, r *http.Request) {
	var in service.CouponInput
	_ = readJSON(r, &in)
	in.Active = true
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
	}
	_ = readJSON(r, &in)
	var gid primitive.ObjectID
	if in.GuestID != "" {
		gid, _ = primitive.ObjectIDFromHex(in.GuestID)
	}
	out, err := s.Svc.IssueManualCode(r.Context(), s.actor(r), id, gid)
	s.ok(w, out, err)
}

func (s *Server) listCodes(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListCouponCodes(r.Context(), s.actor(r))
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
	out, err := s.Svc.ListCustomers(r.Context(), s.actor(r), r.URL.Query().Get("q"), r.URL.Query().Get("tag"))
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
	out, err := s.Svc.ListFeedback(r.Context(), s.actor(r))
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

func (s *Server) searchReceipts(w http.ResponseWriter, r *http.Request) {
	from, to := parseRange(r)
	out, err := s.Svc.SearchReceipts(r.Context(), s.actor(r), r.URL.Query().Get("q"), r.URL.Query().Get("table"), from, to)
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
	format := r.URL.Query().Get("format")
	switch format {
	case "pdf":
		b, err := s.Svc.StatementPDF(r.Context(), s.actor(r), from, to)
		if err != nil {
			s.fail(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		_, _ = w.Write(b)
	case "csv":
		b, err := s.Svc.StatementCSV(r.Context(), s.actor(r), from, to)
		if err != nil {
			s.fail(w, err)
			return
		}
		w.Header().Set("Content-Type", "text/csv")
		_, _ = w.Write([]byte(b))
	default:
		st, recs, err := s.Svc.Statement(r.Context(), s.actor(r), from, to)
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

func (s *Server) branches(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListBranches(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) saveBranch(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name    string `json:"name"`
		Address string `json:"address"`
	}
	_ = readJSON(r, &in)
	var id primitive.ObjectID
	if raw := chi.URLParam(r, "id"); raw != "" {
		var ok bool
		id, ok = oid(w, raw)
		if !ok {
			return
		}
	}
	out, err := s.Svc.SaveBranch(r.Context(), s.actor(r), id, in.Name, in.Address)
	s.ok(w, out, err)
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	a := s.actor(r)
	if a.Role != model.RoleOwner && a.Role != model.RoleManager {
		writeJSON(w, 403, map[string]string{"error": "You don't have access to that."})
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
		BranchID string `json:"branchId"`
		Count    int    `json:"count"`
		Seats    int    `json:"seats"`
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
	out, err := s.Svc.AddTables(r.Context(), s.actor(r), bid, in.Count, in.Seats)
	s.ok(w, out, err)
}

func (s *Server) receiptsByPhone(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ReceiptsByPhone(r.Context(), r.URL.Query().Get("phone"))
	s.ok(w, out, err)
}

func (s *Server) publicReceipt(w http.ResponseWriter, r *http.Request) {
	rec, err := s.Svc.ReceiptByNumber(r.Context(), chi.URLParam(r, "number"))
	s.ok(w, rec, err)
}

func (s *Server) publicReceiptPDF(w http.ResponseWriter, r *http.Request) {
	rec, err := s.Svc.ReceiptByNumber(r.Context(), chi.URLParam(r, "number"))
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
	rec, err := s.Svc.ReceiptByNumber(r.Context(), chi.URLParam(r, "number"))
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
	tokens := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}
	if claims, err := tokens.Parse(raw); err == nil && claims.Kind == "staff" {
		restID = claims.RestaurantID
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
		case ev, ok := <-ch:
			if !ok {
				return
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
		writeJSON(w, op.Code, map[string]string{"error": op.Msg})
		return
	}
	if errors.Is(err, mongo.ErrNoDocuments) {
		writeJSON(w, 404, map[string]string{"error": "We couldn't find that."})
		return
	}
	log.Printf("api: %v", err)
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
