package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/nibbl-menu/nibbl/internal/config"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"github.com/nibbl-menu/nibbl/internal/service"
)

// selfRoutes are the only staff routes open to everyone signed in. Adding to
// this list is a security decision: review it.
var selfRoutes = map[string]bool{
	"GET /api/me": true, "GET /api/account": true, "POST /api/auth/verify/resend": true,
	"PATCH /api/auth/email": true, "POST /api/auth/password": true, "POST /api/auth/logout-all": true,
	"PUT /api/account/newsletter": true, "GET /api/branches": true, "GET /api/permissions": true,
}

func TestEveryStaffRouteDeclaresAccess(t *testing.T) {
	srv := &Server{}
	seen := map[string]bool{}
	for _, rt := range srv.staffRoutes() {
		key := rt.method + " " + rt.path
		if seen[key] {
			t.Errorf("%s is declared twice", key)
		}
		seen[key] = true
		if rt.access.self {
			if !selfRoutes[key] {
				t.Errorf("%s is open to everyone signed in; give it a permission or add it to selfRoutes on purpose", key)
			}
			continue
		}
		if len(rt.access.any) == 0 {
			t.Errorf("%s declares no permission", key)
		}
		for _, p := range rt.access.any {
			if !rbac.Known(p) {
				t.Errorf("%s uses unknown permission %q", key, p)
			}
		}
	}
}

// Every /api route is either public on purpose or a declared staff route.
func TestNoUndeclaredAPIRoutes(t *testing.T) {
	srv := &Server{Cfg: config.Config{JWTSecret: "x"}}
	declared := map[string]bool{}
	for _, rt := range srv.staffRoutes() {
		declared[rt.method+" "+rt.path] = true
	}
	public := []string{
		"/api/auth/login", "/api/auth/signup", "/api/auth/verify", "/api/auth/forgot", "/api/auth/reset",
		"/api/invites/", "/api/s/",
		"/api/ws", "/api/webhooks/", "/api/files/", "/api/payments/", "/api/guest/", "/api/r/",
		"/api/verify/", "/api/c/", "/api/unsubscribe/", "/api/t/", "/api/support",
	}
	isPublic := func(p string) bool {
		for _, pre := range public {
			if p == pre || strings.HasPrefix(p, pre) {
				return true
			}
		}
		return false
	}
	err := chi.Walk(srv.Handler().(chi.Routes), func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		route = strings.TrimSuffix(route, "/")
		if !strings.HasPrefix(route, "/api/") || isPublic(route) {
			return nil
		}
		if !declared[method+" "+route] {
			t.Errorf("%s %s is neither public nor in staffRoutes", method, route)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestRequirePermAnswers403WithPermission(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
	kitchen, _ := rbac.System(rbac.KeyKitchen)
	chef := service.Actor{Role: rbac.KeyKitchen, Perms: kitchen.Perms()}
	call := func(ps []rbac.Perm, a *service.Actor) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", "/", nil)
		if a != nil {
			req = req.WithContext(withActor(req.Context(), *a))
		}
		rec := httptest.NewRecorder()
		requirePerm(ps, ok).ServeHTTP(rec, req)
		return rec
	}
	if rec := call([]rbac.Perm{rbac.MenuView}, &chef); rec.Code != 204 {
		t.Fatalf("chef reading the menu: %d", rec.Code)
	}
	rec := call([]rbac.Perm{rbac.MenuDelete}, &chef)
	var body map[string]string
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if rec.Code != 403 || body["code"] != "forbidden" || body["permission"] != "menu.delete" || !strings.Contains(body["error"], "delete from the menu") {
		t.Fatalf("chef deleting: %d %v", rec.Code, body)
	}
	if rec := call(nil, &chef); rec.Code != 403 {
		t.Fatal("an empty permission list must refuse")
	}
	if rec := call([]rbac.Perm{rbac.MenuView}, nil); rec.Code != 401 {
		t.Fatal("no actor must be 401")
	}
}

func TestRealtimeEventsFollowPermissions(t *testing.T) {
	kitchen, _ := rbac.System(rbac.KeyKitchen)
	chef := service.Actor{Perms: kitchen.Perms()}
	if !wsAllowed(chef, "orders.changed") || wsAllowed(chef, "calls.changed") || wsAllowed(chef, "feedback.created") || wsAllowed(chef, "cart.updated") {
		t.Fatal("kitchen should get order events only")
	}
}
