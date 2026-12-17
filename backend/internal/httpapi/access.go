package httpapi

import (
	"context"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"github.com/nibbl-menu/nibbl/internal/service"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// access is who may call a staff route. Every staff route declares one:
// either permissions (any one of them is enough at the door; the service
// checks the exact one) or self, for the signed-in person's own account.
type access struct {
	any  []rbac.Perm
	self bool
}

func need(ps ...rbac.Perm) access { return access{any: ps} }

// self is for routes about the caller's own account, open to everyone signed in.
var self = access{self: true}

type staffRoute struct {
	method, path string
	access       access
	handler      http.HandlerFunc
}

// staffRoutes is every route behind sign-in, with what it requires.
// Deny by default: a route without permissions or self fails TestEveryStaffRouteDeclaresAccess.
func (s *Server) staffRoutes() []staffRoute {
	return []staffRoute{
		// The caller's own account.
		{"GET", "/api/me", self, s.me},
		{"GET", "/api/account", self, s.account},
		{"POST", "/api/auth/verify/resend", self, s.resendVerification},
		{"PATCH", "/api/auth/email", self, s.changeEmail},
		{"POST", "/api/auth/password", self, s.changePassword},
		{"POST", "/api/auth/logout-all", self, s.logoutAll},
		{"PUT", "/api/account/newsletter", self, s.newsletter},
		{"GET", "/api/branches", self, s.branches}, // names only, for pickers
		{"GET", "/api/permissions", self, s.permissionCatalog},

		{"GET", "/api/overview", need(rbac.AnalyticsView, rbac.ReceiptsStatements), s.businessOverview},
		{"GET", "/api/orders", need(rbac.OrdersView), s.listOrders},
		{"GET", "/api/orders/stats", need(rbac.OrdersView), s.orderStats},
		{"POST", "/api/pos/orders", need(rbac.OrdersServe, rbac.OrdersPrepare, rbac.OrdersPayment), s.createStaffOrder},
		{"POST", "/api/pos/momo/otp", need(rbac.OrdersPayment), s.submitPosMoMoOTP},
		{"POST", "/api/pos/momo/verify", need(rbac.OrdersPayment), s.verifyPosMoMo},
		{"POST", "/api/pos/momo/simulate", need(rbac.OrdersPayment), s.simulatePosMoMo},
		{"PATCH", "/api/orders/{id}/status", need(rbac.OrdersPrepare, rbac.OrdersServe, rbac.OrdersCancel), s.orderStatus},
		{"POST", "/api/orders/{id}/move", need(rbac.OrdersServe, rbac.TablesUpdate), s.moveOrder},
		{"PATCH", "/api/orders/{id}/lines/{lineID}", need(rbac.OrdersPrepare), s.toggleOrderLine},
		{"POST", "/api/orders/{id}/recall", need(rbac.OrdersPrepare), s.recallOrder},
		{"POST", "/api/orders/{id}/printed", need(rbac.OrdersPrepare, rbac.OrdersView), s.markOrderPrinted},
		{"GET", "/api/orders/{id}/receipt", need(rbac.OrdersView, rbac.ReceiptsView), s.orderReceipt},
		{"POST", "/api/orders/{id}/mark-paid", need(rbac.OrdersPayment), s.markPaid},
		{"POST", "/api/orders/{id}/momo-prompt", need(rbac.OrdersPayment), s.startOrderMoMoPrompt},
		{"POST", "/api/orders/{id}/settle-cash", need(rbac.OrdersPayment), s.settleOrderCash},
		{"POST", "/api/orders/{id}/open-tab", need(rbac.OrdersServe, rbac.OrdersPayment), s.releaseOrderOpenTab},
		{"POST", "/api/orders/{id}/send-receipt", need(rbac.ReceiptsSend, rbac.OrdersPayment), s.sendOrderReceiptPhone},
		{"POST", "/api/orders/{id}/cancel", need(rbac.OrdersCancel), s.cancelOrder},
		{"POST", "/api/orders/{id}/refund", need(rbac.OrdersRefund), s.refundOrder},
		{"GET", "/api/orders/{id}/refunds", need(rbac.OrdersView), s.orderRefunds},

		{"GET", "/api/online", need(rbac.OnlineView), s.onlineSettings},
		{"PUT", "/api/online", need(rbac.OnlineUpdate), s.saveOnlineSettings},
		{"PUT", "/api/online/pause", need(rbac.OnlinePause), s.pauseOnline},
		{"PUT", "/api/online/branches/{id}", need(rbac.OnlineUpdate), s.saveBranchDelivery},
		{"GET", "/api/geo/search", need(rbac.OnlineUpdate, rbac.BranchesUpdate), s.staffPlaces},
		{"GET", "/api/geo/reverse", need(rbac.OnlineUpdate, rbac.BranchesUpdate), s.staffReverse},

		{"GET", "/api/reports", need(rbac.AnalyticsView, rbac.ReceiptsStatements), s.reportMonths},
		{"GET", "/api/reports/{month}", need(rbac.AnalyticsView, rbac.ReceiptsStatements), s.report},
		{"GET", "/api/reports/{month}/pdf", need(rbac.AnalyticsView, rbac.ReceiptsStatements), s.reportPDF},
		{"POST", "/api/reports/{month}/email", need(rbac.AnalyticsView, rbac.ReceiptsStatements), s.emailReport},

		{"GET", "/api/deliveries", need(rbac.DeliveriesView), s.listDeliveries},
		{"GET", "/api/riders", need(rbac.DeliveriesDispatch), s.listRiders},
		{"POST", "/api/orders/{id}/assign", need(rbac.DeliveriesDispatch), s.assignRider},
		{"POST", "/api/orders/{id}/pickup", need(rbac.DeliveriesDeliver), s.pickUpDelivery},
		{"POST", "/api/orders/{id}/delivered", need(rbac.DeliveriesDeliver), s.completeDelivery},
		{"PUT", "/api/kitchen/settings", need(rbac.SettingsUpdate, rbac.OrdersPrepare), s.updateKitchenSettings},

		{"GET", "/api/floor", need(rbac.OrdersView, rbac.TablesView), s.floorSnapshot},
		{"PUT", "/api/floor/layout", need(rbac.TablesUpdate), s.saveFloorLayout},
		{"POST", "/api/tables/merge", need(rbac.OrdersServe, rbac.TablesUpdate), s.mergeTables},

		{"GET", "/api/calls", need(rbac.CallsView), s.listCalls},
		{"POST", "/api/calls/{id}/ack", need(rbac.CallsUpdate), s.ackCall},
		{"POST", "/api/calls/{id}/done", need(rbac.CallsUpdate), s.doneCall},

		{"GET", "/api/tables", need(rbac.TablesView), s.listTables},
		{"POST", "/api/tables", need(rbac.TablesCreate), s.saveTable},
		{"POST", "/api/tables/bulk", need(rbac.TablesCreate), s.addTables},
		{"PATCH", "/api/tables/{id}", need(rbac.TablesUpdate), s.saveTable},
		{"GET", "/api/tables/{id}/qr.png", need(rbac.TablesView), s.tableQR},
		{"GET", "/api/tables/{id}/card.pdf", need(rbac.TablesView), s.tableCard},

		{"GET", "/api/receipts", need(rbac.ReceiptsView), s.searchReceipts},
		{"POST", "/api/receipts/{id}/resend", need(rbac.ReceiptsSend), s.resend},
		{"GET", "/api/statements", need(rbac.ReceiptsStatements), s.statement},

		{"GET", "/api/categories", need(rbac.MenuView, rbac.MenuAvailability), s.listCategories},
		{"POST", "/api/categories", need(rbac.MenuCreate), s.saveCategory},
		{"PATCH", "/api/categories/{id}", need(rbac.MenuUpdate), s.saveCategory},
		{"DELETE", "/api/categories/{id}", need(rbac.MenuDelete), s.deleteCategory},
		{"GET", "/api/items", need(rbac.MenuView, rbac.MenuAvailability), s.listItems},
		{"POST", "/api/items", need(rbac.MenuCreate), s.saveItem},
		{"PATCH", "/api/items/{id}", need(rbac.MenuUpdate), s.saveItem},
		{"PUT", "/api/items/{id}/availability", need(rbac.MenuAvailability, rbac.MenuUpdate), s.itemAvailability},
		{"PUT", "/api/items/{id}/stock", need(rbac.MenuAvailability, rbac.MenuUpdate), s.adjustItemStock},
		{"GET", "/api/menu/control", need(rbac.MenuView, rbac.MenuAvailability), s.getMenuControl},
		{"PUT", "/api/menu/control", need(rbac.MenuUpdate), s.updateMenuControl},
		{"POST", "/api/menu/stock/reset", need(rbac.MenuAvailability, rbac.MenuUpdate), s.resetMenuStock},
		{"POST", "/api/items/{id}/photo", need(rbac.MenuUpdate), s.itemPhoto},
		{"POST", "/api/items/{id}/photos", need(rbac.MenuUpdate), s.addItemPhoto},
		{"DELETE", "/api/items/{id}/photos/{photoID}", need(rbac.MenuDelete), s.deleteItemPhoto},
		{"POST", "/api/items/{id}/photos/{photoID}/primary", need(rbac.MenuUpdate), s.setPrimaryItemPhoto},
		{"POST", "/api/items/{id}/modifiers/{groupID}/options/{optionID}/photo", need(rbac.MenuUpdate), s.setOptionPhoto},
		{"DELETE", "/api/items/{id}/modifiers/{groupID}/options/{optionID}/photo", need(rbac.MenuDelete), s.deleteOptionPhoto},

		{"GET", "/api/coupons/overview", need(rbac.CouponsView), s.couponOverview},
		{"PUT", "/api/coupons/auto-rewards", need(rbac.CouponsUpdate), s.updateAutoRewards},
		{"GET", "/api/coupons", need(rbac.CouponsView), s.listCoupons},
		{"POST", "/api/coupons", need(rbac.CouponsCreate), s.createCoupon},
		{"PATCH", "/api/coupons/{id}", need(rbac.CouponsUpdate), s.updateCoupon},
		{"POST", "/api/coupons/{id}/issue", need(rbac.CouponsIssue), s.issueCoupon},
		{"GET", "/api/coupon-codes", need(rbac.CouponsView), s.listCodes},
		{"POST", "/api/coupon-codes/{id}/revoke", need(rbac.CouponsUpdate), s.revokeCouponCode},
		{"POST", "/api/quiet-hours/detect", need(rbac.CouponsUpdate), s.detectQuiet},
		{"PUT", "/api/quiet-hours", need(rbac.CouponsUpdate), s.setQuiet},

		{"GET", "/api/customers", need(rbac.CustomersView), s.customers},
		{"GET", "/api/customers/{id}", need(rbac.CustomersView), s.customer},
		{"PATCH", "/api/customers/{id}", need(rbac.CustomersUpdate), s.patchCustomer},
		{"GET", "/api/campaigns", need(rbac.CampaignsView), s.campaigns},
		{"POST", "/api/campaigns", need(rbac.CampaignsSend), s.sendCampaign},
		{"GET", "/api/messages", need(rbac.CampaignsView), s.messages},
		{"GET", "/api/messages/summary", need(rbac.CampaignsView, rbac.SettingsView), s.messagesSummary},
		{"GET", "/api/feedback", need(rbac.FeedbackView), s.listFeedback},
		{"PATCH", "/api/feedback/{id}", need(rbac.FeedbackUpdate), s.updateFeedback},
		{"POST", "/api/feedback/{id}/seen", need(rbac.FeedbackUpdate), s.seeFeedback},
		{"POST", "/api/feedback/{id}/recover", need(rbac.FeedbackUpdate, rbac.CouponsIssue), s.recoverFeedback},
		{"GET", "/api/analytics", need(rbac.AnalyticsView), s.analytics},

		{"POST", "/api/branches", need(rbac.BranchesCreate), s.saveBranch},
		{"PATCH", "/api/branches/{id}", need(rbac.BranchesUpdate), s.saveBranch},
		{"DELETE", "/api/branches/{id}", need(rbac.BranchesUpdate), s.deleteBranch},

		{"GET", "/api/staff", need(rbac.StaffView), s.listStaff},
		{"POST", "/api/staff", need(rbac.StaffCreate), s.saveStaff},
		{"PATCH", "/api/staff/{id}", need(rbac.StaffUpdate), s.saveStaff},
		{"POST", "/api/staff/{id}/resend-invite", need(rbac.StaffCreate), s.resendStaffInvite},
		{"DELETE", "/api/staff/{id}/invite", need(rbac.StaffUpdate), s.cancelStaffInvite},
		{"POST", "/api/staff/{id}/reset-password", need(rbac.StaffUpdate), s.sendStaffPasswordReset},

		{"GET", "/api/roles", need(rbac.RolesView, rbac.StaffView), s.listRoles},
		{"POST", "/api/roles", need(rbac.RolesCreate), s.createRole},
		{"PATCH", "/api/roles/{id}", need(rbac.RolesUpdate), s.updateRole},
		{"DELETE", "/api/roles/{id}", need(rbac.RolesDelete), s.deleteRole},
		{"GET", "/api/audit", need(rbac.AuditView), s.listAudit},

		{"GET", "/api/settings", need(rbac.SettingsView), s.getSettings},
		{"PUT", "/api/settings", need(rbac.SettingsUpdate), s.putSettings},
		{"GET", "/api/billing", need(rbac.SettingsView, rbac.TablesView, rbac.StaffView, rbac.BranchesView), s.getBilling},
		{"POST", "/api/billing/trial-plan", need(rbac.SettingsUpdate), s.switchTrialPlan},
		{"POST", "/api/billing/checkout", need(rbac.SettingsUpdate), s.startBillingCheckout},
		{"POST", "/api/billing/extra-branches", need(rbac.SettingsUpdate), s.startExtraBranchesCheckout},
		{"POST", "/api/billing/message-pack", need(rbac.SettingsUpdate, rbac.CampaignsSend), s.startMessagePackCheckout},
		{"POST", "/api/billing/verify", need(rbac.SettingsView, rbac.CampaignsView), s.verifyBillingPayment},
		{"GET", "/api/payouts", need(rbac.SettingsView), s.getPayouts},
		{"GET", "/api/payouts/banks", need(rbac.SettingsView), s.listPayoutBanks},
		{"POST", "/api/payouts/resolve", need(rbac.SettingsUpdate), s.resolvePayoutAccount},
		{"PUT", "/api/payouts", need(rbac.SettingsUpdate), s.savePayoutAccount},
		{"DELETE", "/api/payouts", need(rbac.SettingsUpdate), s.removePayoutAccount},
		{"PATCH", "/api/profile", need(rbac.SettingsUpdate), s.patchProfile},
		{"POST", "/api/profile/{kind}", need(rbac.SettingsUpdate), s.brandImage},
		{"DELETE", "/api/profile/{kind}", need(rbac.SettingsUpdate), s.removeBrandImage},
		{"PUT", "/api/onboarding/{step}", need(rbac.SettingsUpdate), s.onboardingStep},
	}
}

func (s *Server) mountStaffRoutes(r chi.Router) {
	for _, rt := range s.staffRoutes() {
		h := http.Handler(rt.handler)
		if !rt.access.self {
			h = requirePerm(rt.access.any, h)
		}
		r.Method(rt.method, rt.path, h)
	}
}

// requirePerm refuses the request unless the caller holds one of ps.
// An empty list refuses everyone, so a mistake fails closed.
func requirePerm(ps []rbac.Perm, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		a, ok := r.Context().Value(keyActor).(service.Actor)
		if !ok {
			writeJSON(w, 401, map[string]string{"error": "Sign in to continue."})
			return
		}
		if len(ps) == 0 {
			writeForbidden(w, "")
			return
		}
		if err := a.NeedAny(ps...); err != nil {
			writeForbidden(w, ps[0])
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeForbidden(w http.ResponseWriter, p rbac.Perm) {
	body := map[string]string{"error": rbac.DeniedMessage(p), "code": "forbidden"}
	if p != "" {
		body["permission"] = string(p)
	}
	writeJSON(w, 403, body)
}

type ctxActorKey struct{}

var keyActor = ctxActorKey{}

func withActor(ctx context.Context, a service.Actor) context.Context {
	return context.WithValue(ctx, keyActor, a)
}

// wsAllowed says whether a staff member may receive a realtime event.
// Events are named "<module>.<change>"; seeing one needs that module's view.
func wsAllowed(a service.Actor, eventType string) bool {
	switch eventType {
	case "orders.changed":
		return a.Can(rbac.OrdersView)
	case "calls.changed":
		return a.Can(rbac.CallsView)
	case "feedback.created":
		return a.Can(rbac.FeedbackView)
	case "menu.changed":
		return a.Can(rbac.MenuView) || a.Can(rbac.MenuAvailability) || a.Can(rbac.OrdersView)
	default:
		return false // guest-only or unknown events never reach staff
	}
}

// Roles and permissions.

func (s *Server) permissionCatalog(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, s.Svc.PermissionCatalog())
}

func (s *Server) listRoles(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListRoles(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) createRole(w http.ResponseWriter, r *http.Request) {
	var in service.RoleInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that. Check the role and try again."})
		return
	}
	out, err := s.Svc.CreateRole(r.Context(), s.actor(r), in)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) updateRole(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That role")
	if !ok {
		return
	}
	var in service.RoleInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read that. Check the role and try again."})
		return
	}
	out, err := s.Svc.UpdateRole(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) deleteRole(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That role")
	if !ok {
		return
	}
	if err := s.Svc.DeleteRole(r.Context(), s.actor(r), id); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listAudit(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	out, err := s.Svc.ListAudit(r.Context(), s.actor(r), r.URL.Query().Get("before"), limit)
	s.ok(w, out, err)
}

// pathID reads the {id} in the path, answering 404 when it isn't an ID.
func pathID(w http.ResponseWriter, r *http.Request, what string) (primitive.ObjectID, bool) {
	id, err := primitive.ObjectIDFromHex(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, 404, map[string]string{"error": what + " doesn't exist."})
		return id, false
	}
	return id, true
}

// liveActor checks a staff token against the database and returns who it is
// now. It fails for signed-out, deactivated or unverified accounts.
func (s *Server) liveActor(ctx context.Context, c *auth.Claims) (service.Actor, bool) {
	if c == nil {
		return service.Actor{}, false
	}
	sid, err := primitive.ObjectIDFromHex(c.StaffID)
	if err != nil {
		return service.Actor{}, false
	}
	st, err := s.Svc.CheckSession(ctx, sid, c.SessionVersion)
	if err != nil || !st.EmailVerified || st.RestaurantID.Hex() != c.RestaurantID {
		return service.Actor{}, false
	}
	a, err := s.Svc.ActorFor(ctx, st)
	return a, err == nil
}

func (s *Server) itemAvailability(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That dish")
	if !ok {
		return
	}
	var in struct {
		SoldOut *bool `json:"soldOut"`
	}
	if err := readJSON(r, &in); err != nil || in.SoldOut == nil {
		writeJSON(w, 400, map[string]string{"error": "Say whether the dish is sold out."})
		return
	}
	out, err := s.Svc.SetItemAvailability(r.Context(), s.actor(r), id, *in.SoldOut)
	s.ok(w, out, err)
}
