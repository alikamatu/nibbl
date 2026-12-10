package rbac

import "testing"

func TestCatalogAndSystemRoles(t *testing.T) {
	owner, _ := System(KeyOwner)
	if len(owner.Perms()) != len(All()) || len(All()) < 40 {
		t.Fatalf("owner must hold every permission: %d of %d", len(owner.Perms()), len(All()))
	}
	kitchen, _ := System(KeyKitchen)
	if !kitchen.Perms().Has(MenuView) || kitchen.Perms().Has(MenuUpdate) || kitchen.Perms().Has(OrdersCancel) || kitchen.Perms().Has(CustomersView) {
		t.Errorf("kitchen should see the menu and kitchen board only: %v", kitchen.Perms().List())
	}
	manager, _ := System(KeyManager)
	if manager.Perms().HasAny(StaffCreate, StaffUpdate, RolesCreate, RolesUpdate, SettingsUpdate) {
		t.Error("managers must not manage the team, roles or settings")
	}
	// Every system role's view permissions cover its other actions.
	for _, r := range SystemRoles {
		for p := range r.Perms() {
			if !r.Perms().Has(Perm(p.Module() + ".view")) {
				t.Errorf("%s has %s without %s.view", r.Key, p, p.Module())
			}
		}
	}
}

func TestNormalize(t *testing.T) {
	s, unknown := Normalize([]string{"menu.update", " ORDERS.cancel ", "menu.fly", "nope"})
	if len(unknown) != 2 {
		t.Fatalf("unknown permissions must be reported: %v", unknown)
	}
	for _, p := range []Perm{MenuUpdate, MenuView, OrdersCancel, OrdersView} {
		if !s.Has(p) {
			t.Errorf("expected %s (views are implied)", p)
		}
	}
	if len(s) != 4 {
		t.Errorf("got %v", s.List())
	}
}

func TestCovers(t *testing.T) {
	mine := NewSet(MenuView, MenuUpdate)
	ok, missing := mine.Covers(NewSet(MenuView, MenuDelete, StaffUpdate))
	if ok || len(missing) != 2 || missing[0] != MenuDelete {
		t.Fatalf("covers: %v %v", ok, missing)
	}
	if DeniedMessage(MenuDelete) != "You don't have permission to delete from the menu. Ask the restaurant owner for access." {
		t.Error(DeniedMessage(MenuDelete))
	}
}
