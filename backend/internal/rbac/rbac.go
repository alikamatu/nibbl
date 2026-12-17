// Package rbac is Nibbl's permission catalog: every dashboard area (module),
// what can be done in it (actions), and the built-in roles. It is the single
// source of truth for the API, the role editor and the dashboard.
//
// A permission is "module.action", e.g. "menu.update". Access is deny-by-default:
// a staff member can do only what their role lists. Owners hold every permission.
package rbac

import (
	"sort"
	"strings"
)

// Perm is one permission, e.g. "orders.view".
type Perm string

// Module.view is implied by any other action in the same module: you can't
// edit a menu you can't see.
const viewAction = "view"

// Action is one thing that can be done in a module.
type Action struct {
	Key   string `json:"key"`
	Label string `json:"label"` // shown in the role editor
	// Denied completes "You don't have permission to …" in error messages.
	Denied string `json:"-"`
	// Sensitive marks actions that move money, remove data or change access.
	Sensitive bool `json:"sensitive,omitempty"`
}

// Module is one dashboard area, usually one tab.
type Module struct {
	Key     string   `json:"key"`
	Label   string   `json:"label"`
	Group   string   `json:"group"`
	Help    string   `json:"help"`
	Actions []Action `json:"actions"`
}

// Modules lists every area, in dashboard order.
var Modules = []Module{
	{Key: "orders", Label: "Orders", Group: "Service", Help: "The live order board.", Actions: []Action{
		{Key: "view", Label: "See orders", Denied: "see orders"},
		{Key: "prepare", Label: "Move orders through the kitchen (preparing, ready)", Denied: "update orders in the kitchen"},
		{Key: "serve", Label: "Mark orders served", Denied: "mark orders served"},
		{Key: "payment", Label: "Record cash or card payments", Denied: "record payments", Sensitive: true},
		{Key: "cancel", Label: "Cancel orders", Denied: "cancel orders", Sensitive: true},
		{Key: "refund", Label: "Refund paid orders", Denied: "refund orders", Sensitive: true},
	}},
	{Key: "online", Label: "Online ordering", Group: "Service", Help: "The public page for pickup and delivery orders.", Actions: []Action{
		{Key: "view", Label: "See online ordering and its link", Denied: "see online ordering"},
		{Key: "pause", Label: "Pause and resume online orders", Denied: "pause online orders"},
		{Key: "update", Label: "Change hours, prep time, delivery areas and fees", Denied: "change online ordering", Sensitive: true},
	}},
	{Key: "deliveries", Label: "Deliveries", Group: "Service", Help: "Delivery orders and riders.", Actions: []Action{
		{Key: "view", Label: "See deliveries", Denied: "see deliveries"},
		{Key: "dispatch", Label: "Assign deliveries to riders", Denied: "assign deliveries"},
		{Key: "deliver", Label: "Take deliveries and mark them delivered", Denied: "take deliveries"},
	}},
	{Key: "calls", Label: "Calls", Group: "Service", Help: "Guests calling a waiter or asking for the bill.", Actions: []Action{
		{Key: "view", Label: "See table calls", Denied: "see table calls"},
		{Key: "update", Label: "Answer and close calls", Denied: "answer table calls"},
	}},
	{Key: "tables", Label: "Tables", Group: "Service", Help: "Tables and their QR codes.", Actions: []Action{
		{Key: "view", Label: "See tables and download QR codes", Denied: "see tables"},
		{Key: "create", Label: "Add tables", Denied: "add tables"},
		{Key: "update", Label: "Rename, move or switch off tables", Denied: "change tables"},
	}},
	{Key: "receipts", Label: "Receipts", Group: "Service", Help: "Receipts and statements.", Actions: []Action{
		{Key: "view", Label: "Find receipts and download statements", Denied: "see receipts"},
		{Key: "send", Label: "Resend receipts to guests", Denied: "resend receipts"},
		{Key: "statements", Label: "Download sales statements", Denied: "download sales statements", Sensitive: true},
	}},
	{Key: "menu", Label: "Menu", Group: "Menu & offers", Help: "Categories, dishes, prices and photos.", Actions: []Action{
		{Key: "view", Label: "See the menu", Denied: "see the menu"},
		{Key: "availability", Label: "Mark dishes sold out or back in stock", Denied: "mark dishes sold out"},
		{Key: "create", Label: "Add categories and dishes", Denied: "add to the menu"},
		{Key: "update", Label: "Edit dishes, prices and photos", Denied: "edit the menu"},
		{Key: "delete", Label: "Delete categories and photos", Denied: "delete from the menu", Sensitive: true},
	}},
	{Key: "coupons", Label: "Coupons", Group: "Menu & offers", Help: "Offers, codes and quiet-hour deals.", Actions: []Action{
		{Key: "view", Label: "See coupons and codes", Denied: "see coupons"},
		{Key: "create", Label: "Create coupons", Denied: "create coupons"},
		{Key: "update", Label: "Edit coupons and quiet hours", Denied: "edit coupons"},
		{Key: "issue", Label: "Send coupon codes to guests", Denied: "send coupon codes", Sensitive: true},
	}},
	{Key: "customers", Label: "Customers", Group: "Guests", Help: "Guest profiles, visits and spend.", Actions: []Action{
		{Key: "view", Label: "See customers and their history", Denied: "see customers", Sensitive: true},
		{Key: "update", Label: "Edit notes and tags", Denied: "edit customers"},
	}},
	{Key: "campaigns", Label: "Campaigns", Group: "Guests", Help: "SMS campaigns to guests.", Actions: []Action{
		{Key: "view", Label: "See campaigns and sent messages", Denied: "see campaigns"},
		{Key: "send", Label: "Send campaigns", Denied: "send campaigns", Sensitive: true},
	}},
	{Key: "feedback", Label: "Feedback", Group: "Guests", Help: "Ratings and comments from guests.", Actions: []Action{
		{Key: "view", Label: "See feedback", Denied: "see feedback"},
		{Key: "update", Label: "Mark feedback as read", Denied: "mark feedback as read"},
	}},
	{Key: "analytics", Label: "Analytics", Group: "Guests", Help: "Sales and guest reports.", Actions: []Action{
		{Key: "view", Label: "See reports", Denied: "see reports", Sensitive: true},
	}},
	{Key: "branches", Label: "Branches", Group: "Business", Help: "Locations of the restaurant.", Actions: []Action{
		{Key: "view", Label: "See branches", Denied: "see branches"},
		{Key: "create", Label: "Add branches", Denied: "add branches"},
		{Key: "update", Label: "Edit branches", Denied: "edit branches"},
	}},
	{Key: "staff", Label: "Staff", Group: "Business", Help: "Team members and their logins.", Actions: []Action{
		{Key: "view", Label: "See the team", Denied: "see the team"},
		{Key: "create", Label: "Add team members", Denied: "add team members", Sensitive: true},
		{Key: "update", Label: "Edit, deactivate or change someone's role", Denied: "change team members", Sensitive: true},
	}},
	{Key: "roles", Label: "Roles & permissions", Group: "Business", Help: "Who can see and do what.", Actions: []Action{
		{Key: "view", Label: "See roles", Denied: "see roles"},
		{Key: "create", Label: "Create roles", Denied: "create roles", Sensitive: true},
		{Key: "update", Label: "Change what a role can do", Denied: "change roles", Sensitive: true},
		{Key: "delete", Label: "Delete roles", Denied: "delete roles", Sensitive: true},
	}},
	{Key: "settings", Label: "Settings", Group: "Business", Help: "Restaurant profile, brand, hours and payments.", Actions: []Action{
		{Key: "view", Label: "See settings", Denied: "see settings"},
		{Key: "update", Label: "Change settings, brand and profile", Denied: "change settings", Sensitive: true},
	}},
	{Key: "audit", Label: "Activity log", Group: "Business", Help: "Who changed access, and when.", Actions: []Action{
		{Key: "view", Label: "See the activity log", Denied: "see the activity log", Sensitive: true},
	}},
}

// Every permission, as constants so a typo is a compile error.
const (
	OrdersView, OrdersPrepare, OrdersServe, OrdersPayment, OrdersCancel Perm = "orders.view", "orders.prepare", "orders.serve", "orders.payment", "orders.cancel"
	OrdersRefund                                                        Perm = "orders.refund"
	OnlineView, OnlinePause, OnlineUpdate                               Perm = "online.view", "online.pause", "online.update"
	DeliveriesView, DeliveriesDispatch, DeliveriesDeliver               Perm = "deliveries.view", "deliveries.dispatch", "deliveries.deliver"
	CallsView, CallsUpdate                                              Perm = "calls.view", "calls.update"
	TablesView, TablesCreate, TablesUpdate                              Perm = "tables.view", "tables.create", "tables.update"
	ReceiptsView, ReceiptsSend, ReceiptsStatements                      Perm = "receipts.view", "receipts.send", "receipts.statements"
	MenuView, MenuAvailability, MenuCreate, MenuUpdate, MenuDelete      Perm = "menu.view", "menu.availability", "menu.create", "menu.update", "menu.delete"
	CouponsView, CouponsCreate, CouponsUpdate, CouponsIssue             Perm = "coupons.view", "coupons.create", "coupons.update", "coupons.issue"
	CustomersView, CustomersUpdate                                      Perm = "customers.view", "customers.update"
	CampaignsView, CampaignsSend                                        Perm = "campaigns.view", "campaigns.send"
	FeedbackView, FeedbackUpdate                                        Perm = "feedback.view", "feedback.update"
	AnalyticsView                                                       Perm = "analytics.view"
	BranchesView, BranchesCreate, BranchesUpdate                        Perm = "branches.view", "branches.create", "branches.update"
	StaffView, StaffCreate, StaffUpdate                                 Perm = "staff.view", "staff.create", "staff.update"
	RolesView, RolesCreate, RolesUpdate, RolesDelete                    Perm = "roles.view", "roles.create", "roles.update", "roles.delete"
	SettingsView, SettingsUpdate                                        Perm = "settings.view", "settings.update"
	AuditView                                                           Perm = "audit.view"
)

// known and ordered are built from Modules before anything else uses them
// (package variables initialise in dependency order, before init).
var known, ordered = buildCatalog()

func buildCatalog() (map[Perm]Action, []Perm) {
	k := map[Perm]Action{}
	var o []Perm
	for _, m := range Modules {
		if len(m.Actions) == 0 || m.Actions[0].Key != viewAction {
			panic("rbac: module " + m.Key + " must start with a view action")
		}
		for _, a := range m.Actions {
			p := Perm(m.Key + "." + a.Key)
			if _, dup := k[p]; dup {
				panic("rbac: duplicate permission " + string(p))
			}
			k[p] = a
			o = append(o, p)
		}
	}
	return k, o
}

func init() {
	for _, r := range SystemRoles {
		for p := range r.perms {
			if !Known(p) {
				panic("rbac: system role " + r.Key + " uses unknown permission " + string(p))
			}
		}
	}
}

// Known reports whether p is in the catalog.
func Known(p Perm) bool { _, ok := known[p]; return ok }

// All returns every permission in catalog order.
func All() []Perm { return append([]Perm(nil), ordered...) }

// Module returns the module part of p.
func (p Perm) Module() string { m, _, _ := strings.Cut(string(p), "."); return m }

// DeniedMessage is the error shown when someone lacks p.
func DeniedMessage(p Perm) string {
	if a, ok := known[p]; ok && a.Denied != "" {
		return "You don't have permission to " + a.Denied + ". Ask the restaurant owner for access."
	}
	return "You don't have permission to do that. Ask the restaurant owner for access."
}

// Set is a set of permissions.
type Set map[Perm]struct{}

// NewSet builds a set from permissions, dropping unknown ones.
func NewSet(perms ...Perm) Set {
	s := make(Set, len(perms))
	for _, p := range perms {
		if Known(p) {
			s[p] = struct{}{}
		}
	}
	return s
}

// Has reports whether the set grants p.
func (s Set) Has(p Perm) bool { _, ok := s[p]; return ok }

// HasAny reports whether the set grants any of ps.
func (s Set) HasAny(ps ...Perm) bool {
	for _, p := range ps {
		if s.Has(p) {
			return true
		}
	}
	return false
}

// Covers reports whether s grants everything in other, and returns what's missing.
func (s Set) Covers(other Set) (bool, []Perm) {
	var missing []Perm
	for p := range other {
		if !s.Has(p) {
			missing = append(missing, p)
		}
	}
	sort.Slice(missing, func(i, j int) bool { return missing[i] < missing[j] })
	return len(missing) == 0, missing
}

// List returns the permissions in catalog order.
func (s Set) List() []Perm {
	out := make([]Perm, 0, len(s))
	for _, p := range ordered {
		if s.Has(p) {
			out = append(out, p)
		}
	}
	return out
}

// Strings returns the permissions as strings, in catalog order.
func (s Set) Strings() []string {
	l := s.List()
	out := make([]string, len(l))
	for i, p := range l {
		out[i] = string(p)
	}
	return out
}

// Normalize checks raw permissions from a request: every one must exist, and
// each module's view is added when any of its other actions is granted.
// It returns the unknown ones separately so the caller can refuse them.
func Normalize(raw []string) (Set, []string) {
	s := Set{}
	var unknown []string
	for _, r := range raw {
		p := Perm(strings.TrimSpace(strings.ToLower(r)))
		if !Known(p) {
			unknown = append(unknown, r)
			continue
		}
		s[p] = struct{}{}
		s[Perm(p.Module()+"."+viewAction)] = struct{}{}
	}
	return s, unknown
}

// Role keys stored on staff. Custom roles use KeyCustom plus a role ID.
const (
	KeyOwner   = "owner"
	KeyManager = "manager"
	KeyWaiter  = "waiter"
	KeyKitchen = "kitchen"
	KeyRider   = "rider"
	KeyCustom  = "custom"
)

// SystemRole is a built-in role. They can't be edited or deleted, so they
// stay correct as new permissions ship; duplicate one to customise it.
type SystemRole struct {
	Key         string
	Name        string
	Description string
	perms       Set
}

// Perms returns a copy of the role's permissions.
func (r SystemRole) Perms() Set {
	out := make(Set, len(r.perms))
	for p := range r.perms {
		out[p] = struct{}{}
	}
	return out
}

// SystemRoles are the built-in roles, most powerful first.
var SystemRoles = []SystemRole{
	{Key: KeyOwner, Name: "Owner", Description: "Full access, including billing, roles and the team.", perms: NewSet(ordered...)},
	{Key: KeyManager, Name: "Manager", Description: "Runs the restaurant day to day: service, menu, offers and guests. No access to the team, roles or settings.", perms: NewSet(
		OrdersView, OrdersPrepare, OrdersServe, OrdersPayment, OrdersCancel, OrdersRefund,
		OnlineView, OnlinePause,
		DeliveriesView, DeliveriesDispatch, DeliveriesDeliver,
		CallsView, CallsUpdate,
		TablesView, TablesCreate, TablesUpdate,
		ReceiptsView, ReceiptsSend, ReceiptsStatements,
		MenuView, MenuAvailability, MenuCreate, MenuUpdate, MenuDelete,
		CouponsView, CouponsCreate, CouponsUpdate, CouponsIssue,
		CustomersView, CustomersUpdate,
		CampaignsView, CampaignsSend,
		FeedbackView, FeedbackUpdate,
		AnalyticsView,
		BranchesView, StaffView, RolesView,
	)},
	{Key: KeyWaiter, Name: "Waiter", Description: "Serves tables: orders, calls, payments and receipts.", perms: NewSet(
		OrdersView, OrdersServe, OrdersPayment,
		CallsView, CallsUpdate,
		TablesView,
		ReceiptsView, ReceiptsSend,
		MenuView,
	)},
	{Key: KeyKitchen, Name: "Chef / Kitchen", Description: "Cooks: sees the menu and the kitchen board, marks dishes ready or sold out.", perms: NewSet(
		OrdersView, OrdersPrepare,
		MenuView, MenuAvailability,
	)},
	{Key: KeyRider, Name: "Rider", Description: "Delivers online orders: sees their deliveries, marks them picked up and delivered.", perms: NewSet(
		DeliveriesView, DeliveriesDeliver,
	)},
}

// System returns the built-in role with key, if there is one.
func System(key string) (SystemRole, bool) {
	for _, r := range SystemRoles {
		if r.Key == key {
			return r, true
		}
	}
	return SystemRole{}, false
}
