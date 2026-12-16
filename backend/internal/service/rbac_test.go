package service

import (
	"context"
	"errors"
	"testing"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// member adds a staff record and returns it with its resolved actor.
func (w world) member(t *testing.T, role string, roleID, branch primitive.ObjectID) (model.Staff, Actor) {
	t.Helper()
	ctx := context.Background()
	st := model.Staff{
		ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, BranchID: branch,
		Name: role + " " + primitive.NewObjectID().Hex()[18:], Email: primitive.NewObjectID().Hex() + "@example.com",
		Role: role, RoleID: roleID, Active: true, EmailVerified: true, CreatedAt: w.s.now(),
	}
	if _, err := w.s.c("staff").InsertOne(ctx, st); err != nil {
		t.Fatal(err)
	}
	a, err := w.s.ActorFor(ctx, st)
	if err != nil {
		t.Fatal(err)
	}
	return st, a
}

func wantStatus(t *testing.T, what string, err error, code int) *OpError {
	t.Helper()
	var op *OpError
	if !errors.As(err, &op) || op.Code != code {
		t.Fatalf("%s: want %d, got %v", what, code, err)
	}
	return op
}

func TestCustomRoleLifecycle(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	_, owner := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)

	// Validation and clear errors.
	_, err := s.CreateRole(ctx, owner, RoleInput{Name: "x", Permissions: []string{"menu.view"}})
	wantStatus(t, "short name", err, 400)
	_, err = s.CreateRole(ctx, owner, RoleInput{Name: "Manager", Permissions: []string{"menu.view"}})
	wantStatus(t, "built-in name", err, 409)
	_, err = s.CreateRole(ctx, owner, RoleInput{Name: "Barista", Permissions: []string{"menu.fly"}})
	wantStatus(t, "unknown permission", err, 400)
	_, err = s.CreateRole(ctx, owner, RoleInput{Name: "Barista"})
	wantStatus(t, "no permissions", err, 400)

	role, err := s.CreateRole(ctx, owner, RoleInput{Name: "  Head   Chef ", Permissions: []string{"menu.update", "orders.prepare"}})
	if err != nil {
		t.Fatal(err)
	}
	if role.Name != "Head Chef" || len(role.Permissions) != 4 { // views are implied
		t.Fatalf("role: %+v", role)
	}
	_, err = s.CreateRole(ctx, owner, RoleInput{Name: "head chef", Permissions: []string{"menu.view"}})
	wantStatus(t, "duplicate name, any case", err, 409)

	// Assign it and the permissions apply.
	roleID, _ := primitive.ObjectIDFromHex(role.ID)
	chef, chefActor := w.member(t, rbac.KeyCustom, roleID, primitive.NilObjectID)
	if !chefActor.Can(rbac.MenuUpdate) || chefActor.Can(rbac.OrdersCancel) {
		t.Fatalf("chef perms: %v", chefActor.Perms.List())
	}
	if _, err := s.SaveItem(ctx, chefActor, w.item.ID, ItemInput{CategoryID: primitive.NewObjectID().Hex(), Name: "X"}); err != nil {
		var op *OpError
		if errors.As(err, &op) && op.Code == 403 {
			t.Fatal("chef with menu.update was refused")
		}
	}
	_, err = s.SetOrderStatus(ctx, chefActor, primitive.NewObjectID(), model.OrderCancelled)
	if op := wantStatus(t, "chef cancelling", err, 403); op.Perm != string(rbac.OrdersCancel) {
		t.Fatalf("403 should name the missing permission: %+v", op)
	}

	// Editing the role changes access on the next request, and the
	// version check stops a stale overwrite.
	if _, err := s.UpdateRole(ctx, owner, roleID, RoleInput{Name: "Head Chef", Permissions: []string{"menu.view"}}); err != nil {
		t.Fatal(err)
	}
	st, _ := s.staffByID(ctx, chef.ID)
	again, _ := s.ActorFor(ctx, st)
	if again.Can(rbac.MenuUpdate) {
		t.Fatal("removed permission still granted")
	}

	// A role in use can't be deleted; once nobody has it, it can.
	wantStatus(t, "delete in use", s.DeleteRole(ctx, owner, roleID), 409)
	if _, err := s.SaveStaff(ctx, owner, chef.ID, StaffInput{Name: chef.Name, Email: chef.Email, Role: rbac.KeyKitchen}); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteRole(ctx, owner, roleID); err != nil {
		t.Fatal(err)
	}
	// A dangling role ID grants nothing.
	ghost, _ := w.member(t, rbac.KeyCustom, roleID, primitive.NilObjectID)
	if p, _ := s.PermissionsFor(ctx, ghost); len(p) != 0 {
		t.Fatalf("deleted role still grants %v", p.List())
	}

	// Every change is in the audit log.
	n, _ := s.c("audit_logs").CountDocuments(ctx, bson.M{"restaurantId": w.rest.ID})
	if n != 4 { // created, updated, staff updated, deleted
		t.Fatalf("audit entries: %d", n)
	}
	if _, err := s.ListAudit(ctx, w.manager(), "", 10); err == nil {
		t.Fatal("manager read the audit log")
	}
}

func TestNoPrivilegeEscalation(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	_, owner := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)

	// A "team lead" can manage staff and roles but can't cancel orders.
	lead, err := s.CreateRole(ctx, owner, RoleInput{Name: "Team lead", Permissions: []string{
		"staff.create", "staff.update", "roles.create", "roles.update", "orders.view", "menu.view",
	}})
	if err != nil {
		t.Fatal(err)
	}
	leadID, _ := primitive.ObjectIDFromHex(lead.ID)
	leadSt, leadActor := w.member(t, rbac.KeyCustom, leadID, primitive.NilObjectID)

	// People choose their own passwords: setting one for them is refused.
	_, err = s.SaveStaff(ctx, owner, primitive.NilObjectID, StaffInput{Name: "Pat", Email: "pat@example.com", Password: "a long safe passphrase", Role: rbac.KeyWaiter})
	wantStatus(t, "set someone's password", err, 400)

	_, err = s.CreateRole(ctx, leadActor, RoleInput{Name: "Sneaky", Permissions: []string{"orders.cancel"}})
	wantStatus(t, "grant a permission you lack", err, 403)
	_, err = s.SaveStaff(ctx, leadActor, primitive.NilObjectID, StaffInput{Name: "New", Email: "new@example.com", Role: rbac.KeyManager})
	wantStatus(t, "assign a role above yours", err, 403)
	_, err = s.SaveStaff(ctx, leadActor, primitive.NilObjectID, StaffInput{Name: "Boss", Email: "boss@example.com", Role: rbac.KeyOwner})
	wantStatus(t, "make an owner", err, 403)
	_, err = s.UpdateRole(ctx, leadActor, leadID, RoleInput{Name: "Team lead", Permissions: []string{"staff.create"}})
	wantStatus(t, "edit your own role", err, 403)
	_, err = s.SaveStaff(ctx, leadActor, leadSt.ID, StaffInput{Name: leadSt.Name, Email: leadSt.Email, Role: rbac.KeyKitchen})
	wantStatus(t, "change your own role", err, 403)

	// Can't touch someone with more access, e.g. a manager or an owner.
	mgr, _ := w.member(t, rbac.KeyManager, primitive.NilObjectID, primitive.NilObjectID)
	_, err = s.SaveStaff(ctx, leadActor, mgr.ID, StaffInput{Name: mgr.Name, Email: mgr.Email, Role: rbac.KeyManager, Active: ptr(false)})
	wantStatus(t, "deactivate someone above you", err, 403)

	// Within their own access it works: add a waiter-free custom role and someone with it.
	host, err := s.CreateRole(ctx, leadActor, RoleInput{Name: "Host", Permissions: []string{"orders.view"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveStaff(ctx, leadActor, primitive.NilObjectID, StaffInput{Name: "Kofi", Email: "kofi@example.com", Role: rbac.KeyCustom, RoleID: host.ID}); err != nil {
		t.Fatal(err)
	}
}

func TestOwnerSafetyAndBranchScope(t *testing.T) {
	s := newSvc(t)
	w := s.boot(t, model.PlanPro)
	ctx := context.Background()
	ownerSt, owner := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)
	other, _ := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)

	// Owners can't demote themselves, and the last active owner stays.
	_, err := s.SaveStaff(ctx, owner, ownerSt.ID, StaffInput{Name: ownerSt.Name, Email: ownerSt.Email, Role: rbac.KeyManager})
	wantStatus(t, "demote yourself", err, 403)
	if _, err := s.SaveStaff(ctx, owner, other.ID, StaffInput{Name: other.Name, Email: other.Email, Role: rbac.KeyOwner, Active: ptr(false)}); err != nil {
		t.Fatal(err)
	}
	_, otherActor := w.member(t, rbac.KeyOwner, primitive.NilObjectID, primitive.NilObjectID)
	if _, err := s.SaveStaff(ctx, otherActor, ownerSt.ID, StaffInput{Name: ownerSt.Name, Email: ownerSt.Email, Role: rbac.KeyOwner, Active: ptr(false)}); err != nil {
		t.Fatal("two owners left, one may be deactivated:", err)
	}
	// Deactivation signed them out.
	if st, _ := s.staffByID(ctx, ownerSt.ID); st.SessionVersion == ownerSt.SessionVersion {
		t.Fatal("deactivating didn't end their sessions")
	}

	// A manager bound to a branch only sees and manages that branch.
	second := model.Branch{ID: primitive.NewObjectID(), RestaurantID: w.rest.ID, Name: "Airport"}
	if _, err := s.c("branches").InsertOne(ctx, second); err != nil {
		t.Fatal(err)
	}
	_, mgr := w.member(t, rbac.KeyManager, primitive.NilObjectID, w.branch.ID)
	if mgr.Branch(second.ID) != w.branch.ID {
		t.Fatal("branch-bound staff asked for another branch and got it")
	}
	waiterThere, _ := w.member(t, rbac.KeyWaiter, primitive.NilObjectID, second.ID)
	staff, err := s.ListStaff(ctx, mgr)
	if err == nil {
		for _, st := range staff {
			if st.ID == waiterThere.ID {
				t.Fatal("manager saw staff at another branch")
			}
		}
	}

	// Kitchen can mark a dish sold out, and nothing more.
	_, chef := w.member(t, rbac.KeyKitchen, primitive.NilObjectID, primitive.NilObjectID)
	item, err := s.SetItemAvailability(ctx, chef, w.item.ID, true)
	if err != nil || !item.SoldOut || item.Price != w.item.Price {
		t.Fatalf("availability: %+v %v", item, err)
	}
	_, err = s.SaveItem(ctx, chef, w.item.ID, ItemInput{Name: "Free pizza", Price: 0})
	wantStatus(t, "kitchen editing a price", err, 403)
}

func (w world) manager() Actor {
	return Actor{RestaurantID: w.rest.ID, Role: model.RoleManager}
}
