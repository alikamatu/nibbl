package service

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const maxCustomRoles = 50

// Forbidden is the error for a missing permission. The API returns the
// permission too, so the dashboard can explain what's missing.
func Forbidden(p rbac.Perm) error {
	return &OpError{Code: 403, Msg: rbac.DeniedMessage(p), Reason: "forbidden", Perm: string(p)}
}

// perms is the actor's permission set. Actors built without one (jobs, tests)
// fall back to their built-in role, so nothing is ever granted by accident.
func (a Actor) perms() rbac.Set {
	if a.Perms != nil {
		return a.Perms
	}
	if r, ok := rbac.System(a.Role); ok {
		return r.Perms()
	}
	return rbac.Set{}
}

// Can reports whether the actor holds p.
func (a Actor) Can(p rbac.Perm) bool { return a.perms().Has(p) }

// Need returns a 403 unless the actor holds p.
func (a Actor) Need(p rbac.Perm) error {
	if a.Can(p) {
		return nil
	}
	return Forbidden(p)
}

// NeedAny returns a 403 unless the actor holds at least one of ps.
func (a Actor) NeedAny(ps ...rbac.Perm) error {
	if a.perms().HasAny(ps...) {
		return nil
	}
	return Forbidden(ps[0])
}

// IsOwner reports whether the actor has the owner role.
func (a Actor) IsOwner() bool { return a.Role == rbac.KeyOwner }

// Branch returns the branch a list should be limited to. Anyone assigned to a
// branch, other than owners, only ever sees that branch, whatever they ask for.
func (a Actor) Branch(requested primitive.ObjectID) primitive.ObjectID {
	if !a.BranchID.IsZero() && !a.IsOwner() {
		return a.BranchID
	}
	return requested
}

// PermissionsFor resolves what a staff member can do. A custom role that no
// longer exists grants nothing (fail closed).
func (s *Service) PermissionsFor(ctx context.Context, st model.Staff) (rbac.Set, error) {
	if r, ok := rbac.System(st.Role); ok {
		return r.Perms(), nil
	}
	if st.Role != rbac.KeyCustom || st.RoleID.IsZero() {
		return rbac.Set{}, nil
	}
	if cached, ok := cache.GetJSON[cachedRolePerms](ctx, s.Cache, keyRolePerms(st.RestaurantID, st.RoleID)); ok {
		if cached.Missing {
			return rbac.Set{}, nil
		}
		set, _ := rbac.Normalize(cached.Perms)
		return set, nil
	}
	var role model.Role
	err := s.c("roles").FindOne(ctx, bson.M{"_id": st.RoleID, "restaurantId": st.RestaurantID},
		options.FindOne().SetProjection(bson.M{"permissions": 1})).Decode(&role)
	if errors.Is(err, mongo.ErrNoDocuments) {
		cache.SetJSON(ctx, s.Cache, keyRolePerms(st.RestaurantID, st.RoleID), cachedRolePerms{Missing: true}, roleCacheTTL)
		return rbac.Set{}, nil
	}
	if err != nil {
		return nil, err
	}
	set, _ := rbac.Normalize(role.Permissions)
	cache.SetJSON(ctx, s.Cache, keyRolePerms(st.RestaurantID, st.RoleID), cachedRolePerms{Perms: set.Strings()}, roleCacheTTL)
	return set, nil
}

// ActorFor builds the actor for a signed-in staff member.
func (s *Service) ActorFor(ctx context.Context, st model.Staff) (Actor, error) {
	set, err := s.PermissionsFor(ctx, st)
	if err != nil {
		return Actor{}, err
	}
	return Actor{RestaurantID: st.RestaurantID, BranchID: st.BranchID, StaffID: st.ID, Role: st.Role, Perms: set}, nil
}

// RoleView is a role as the dashboard shows it, built-in or custom.
type RoleView struct {
	ID          string    `json:"id"` // the system key, or the custom role's ID
	Key         string    `json:"key"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Permissions []string  `json:"permissions"`
	System      bool      `json:"system"`
	Members     int       `json:"members"`
	UpdatedAt   time.Time `json:"updatedAt,omitempty"`
	// Assignable is whether the caller may give this role to someone.
	Assignable bool `json:"assignable"`
}

// Catalog is what the role editor needs.
type Catalog struct {
	Modules []rbac.Module `json:"modules"`
}

func (s *Service) PermissionCatalog() Catalog { return Catalog{Modules: rbac.Modules} }

// ListRoles returns the built-in roles, then custom ones, with member counts.
func (s *Service) ListRoles(ctx context.Context, actor Actor) ([]RoleView, error) {
	if err := actor.NeedAny(rbac.RolesView, rbac.StaffView); err != nil {
		return nil, err
	}
	counts, err := s.roleCounts(ctx, actor.RestaurantID)
	if err != nil {
		return nil, err
	}
	out := []RoleView{}
	for _, r := range rbac.SystemRoles {
		p := r.Perms()
		out = append(out, RoleView{
			ID: r.Key, Key: r.Key, Name: r.Name, Description: r.Description, Permissions: p.Strings(),
			System: true, Members: counts[r.Key], Assignable: s.canAssign(actor, r.Key, p) == nil,
		})
	}
	roles, err := listAll[model.Role](ctx, s.c("roles"), bson.M{"restaurantId": actor.RestaurantID},
		options.Find().SetSort(bson.D{{Key: "nameKey", Value: 1}}))
	if err != nil {
		return nil, err
	}
	for _, r := range roles {
		p, _ := rbac.Normalize(r.Permissions)
		out = append(out, RoleView{
			ID: r.ID.Hex(), Key: rbac.KeyCustom, Name: r.Name, Description: r.Description, Permissions: p.Strings(),
			Members: counts[r.ID.Hex()], UpdatedAt: r.UpdatedAt, Assignable: s.canAssign(actor, rbac.KeyCustom, p) == nil,
		})
	}
	return out, nil
}

// roleCounts counts active and inactive staff per role key or custom role ID.
func (s *Service) roleCounts(ctx context.Context, restaurantID primitive.ObjectID) (map[string]int, error) {
	cur, err := s.c("staff").Aggregate(ctx, mongo.Pipeline{
		{{Key: "$match", Value: bson.M{"restaurantId": restaurantID}}},
		{{Key: "$group", Value: bson.M{"_id": bson.M{"role": "$role", "roleId": "$roleId"}, "n": bson.M{"$sum": 1}}}},
	})
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	out := map[string]int{}
	for cur.Next(ctx) {
		var row struct {
			ID struct {
				Role   string             `bson:"role"`
				RoleID primitive.ObjectID `bson:"roleId"`
			} `bson:"_id"`
			N int `bson:"n"`
		}
		if err := cur.Decode(&row); err != nil {
			return nil, err
		}
		if row.ID.Role == rbac.KeyCustom {
			out[row.ID.RoleID.Hex()] += row.N
		} else {
			out[row.ID.Role] += row.N
		}
	}
	return out, cur.Err()
}

// RoleInput creates or edits a custom role.
type RoleInput struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Permissions []string `json:"permissions"`
}

func (s *Service) checkRoleInput(ctx context.Context, actor Actor, id primitive.ObjectID, in *RoleInput) (rbac.Set, error) {
	in.Name = strings.Join(strings.Fields(in.Name), " ")
	in.Description = strings.TrimSpace(in.Description)
	switch n := utf8.RuneCountInString(in.Name); {
	case n < 2:
		return nil, E(400, "Give the role a name of at least 2 characters.")
	case n > 40:
		return nil, E(400, "Keep the role name under 40 characters.")
	case utf8.RuneCountInString(in.Description) > 200:
		return nil, E(400, "Keep the description under 200 characters.")
	}
	key := strings.ToLower(in.Name)
	for _, r := range rbac.SystemRoles {
		if key == strings.ToLower(r.Name) || key == r.Key {
			return nil, E(409, fmt.Sprintf("%q is a built-in role. Choose another name.", r.Name))
		}
	}
	set, unknown := rbac.Normalize(in.Permissions)
	if len(unknown) > 0 {
		return nil, E(400, "These permissions don't exist: "+strings.Join(unknown, ", ")+".")
	}
	if len(set) == 0 {
		return nil, E(400, "Choose at least one thing this role can do.")
	}
	// No one can hand out access they don't have themselves.
	if ok, missing := actor.perms().Covers(set); !ok {
		return nil, E(403, "You can't give a role permissions you don't have yourself: "+joinPerms(missing)+".")
	}
	filter := bson.M{"restaurantId": actor.RestaurantID, "nameKey": key}
	if !id.IsZero() {
		filter["_id"] = bson.M{"$ne": id}
	}
	if n, err := s.c("roles").CountDocuments(ctx, filter); err != nil {
		return nil, err
	} else if n > 0 {
		return nil, E(409, fmt.Sprintf("There's already a role called %q.", in.Name))
	}
	return set, nil
}

// CreateRole adds a custom role.
func (s *Service) CreateRole(ctx context.Context, actor Actor, in RoleInput) (RoleView, error) {
	if err := actor.Need(rbac.RolesCreate); err != nil {
		return RoleView{}, err
	}
	set, err := s.checkRoleInput(ctx, actor, primitive.NilObjectID, &in)
	if err != nil {
		return RoleView{}, err
	}
	if n, err := s.c("roles").CountDocuments(ctx, bson.M{"restaurantId": actor.RestaurantID}); err != nil {
		return RoleView{}, err
	} else if n >= maxCustomRoles {
		return RoleView{}, E(409, fmt.Sprintf("You can have up to %d custom roles. Delete one you no longer use first.", maxCustomRoles))
	}
	now := s.now()
	role := model.Role{
		ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, Name: in.Name, NameKey: strings.ToLower(in.Name),
		Description: in.Description, Permissions: set.Strings(), CreatedBy: actor.StaffID, CreatedAt: now, UpdatedAt: now, Version: 1,
	}
	if _, err := s.c("roles").InsertOne(ctx, role); err != nil {
		if mongo.IsDuplicateKeyError(err) {
			return RoleView{}, E(409, fmt.Sprintf("There's already a role called %q.", in.Name))
		}
		return RoleView{}, err
	}
	s.audit(ctx, actor, "role.created", "role", role.ID.Hex(), role.Name, nil, roleSnapshot(role))
	return RoleView{ID: role.ID.Hex(), Key: rbac.KeyCustom, Name: role.Name, Description: role.Description,
		Permissions: role.Permissions, UpdatedAt: now, Assignable: true}, nil
}

// UpdateRole changes a custom role. Changes apply to everyone with it on their next request.
func (s *Service) UpdateRole(ctx context.Context, actor Actor, id primitive.ObjectID, in RoleInput) (RoleView, error) {
	if err := actor.Need(rbac.RolesUpdate); err != nil {
		return RoleView{}, err
	}
	before, err := s.customRole(ctx, actor, id)
	if err != nil {
		return RoleView{}, err
	}
	if s.staffHasRole(ctx, actor.StaffID, id) {
		return RoleView{}, E(403, "You can't change your own role. Ask the owner or another admin.")
	}
	// Editing a role that holds access you lack could take it away from others
	// or reshape it, so it's limited to people who hold all of it.
	current, _ := rbac.Normalize(before.Permissions)
	if ok, _ := actor.perms().Covers(current); !ok {
		return RoleView{}, E(403, "This role has permissions you don't have, so you can't change it.")
	}
	set, err := s.checkRoleInput(ctx, actor, id, &in)
	if err != nil {
		return RoleView{}, err
	}
	now := s.now()
	var after model.Role
	err = s.c("roles").FindOneAndUpdate(ctx,
		// The version check stops two people's edits silently overwriting each other.
		bson.M{"_id": id, "restaurantId": actor.RestaurantID, "version": before.Version},
		bson.M{"$set": bson.M{"name": in.Name, "nameKey": strings.ToLower(in.Name), "description": in.Description,
			"permissions": set.Strings(), "updatedAt": now, "updatedBy": actor.StaffID}, "$inc": bson.M{"version": 1}},
		returnAfter(),
	).Decode(&after)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return RoleView{}, E(409, "Someone else changed this role just now. Reload and try again.")
	}
	if mongo.IsDuplicateKeyError(err) {
		return RoleView{}, E(409, fmt.Sprintf("There's already a role called %q.", in.Name))
	}
	if err != nil {
		return RoleView{}, err
	}
	s.invalidateRole(ctx, actor.RestaurantID, id)
	s.audit(ctx, actor, "role.updated", "role", id.Hex(), after.Name, roleSnapshot(before), roleSnapshot(after))
	counts, _ := s.roleCounts(ctx, actor.RestaurantID)
	return RoleView{ID: id.Hex(), Key: rbac.KeyCustom, Name: after.Name, Description: after.Description,
		Permissions: after.Permissions, Members: counts[id.Hex()], UpdatedAt: now, Assignable: true}, nil
}

// DeleteRole removes a custom role nobody has.
func (s *Service) DeleteRole(ctx context.Context, actor Actor, id primitive.ObjectID) error {
	if err := actor.Need(rbac.RolesDelete); err != nil {
		return err
	}
	role, err := s.customRole(ctx, actor, id)
	if err != nil {
		return err
	}
	current, _ := rbac.Normalize(role.Permissions)
	if ok, _ := actor.perms().Covers(current); !ok {
		return E(403, "This role has permissions you don't have, so you can't delete it.")
	}
	n, err := s.c("staff").CountDocuments(ctx, bson.M{"restaurantId": actor.RestaurantID, "role": rbac.KeyCustom, "roleId": id})
	if err != nil {
		return err
	}
	if n > 0 {
		return E(409, fmt.Sprintf("%s still %s this role. Give %s another role first.", people(n), pick(n, "has", "have"), pick(n, "them", "them")))
	}
	if _, err := s.c("roles").DeleteOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}); err != nil {
		return err
	}
	s.invalidateRole(ctx, actor.RestaurantID, id)
	s.audit(ctx, actor, "role.deleted", "role", id.Hex(), role.Name, roleSnapshot(role), nil)
	return nil
}

func (s *Service) customRole(ctx context.Context, actor Actor, id primitive.ObjectID) (model.Role, error) {
	var role model.Role
	err := s.c("roles").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&role)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return role, E(404, "We couldn't find that role. It may have been deleted.")
	}
	return role, err
}

func (s *Service) staffHasRole(ctx context.Context, staffID, roleID primitive.ObjectID) bool {
	n, _ := s.c("staff").CountDocuments(ctx, bson.M{"_id": staffID, "role": rbac.KeyCustom, "roleId": roleID})
	return n > 0
}

// resolveRole turns a staff form's role choice into a key, an ID and its permissions.
func (s *Service) resolveRole(ctx context.Context, actor Actor, key, roleID string) (string, primitive.ObjectID, rbac.Set, error) {
	if r, ok := rbac.System(key); ok {
		return r.Key, primitive.NilObjectID, r.Perms(), nil
	}
	if key != rbac.KeyCustom {
		return "", primitive.NilObjectID, nil, E(400, "Choose a role for this person.")
	}
	id, err := primitive.ObjectIDFromHex(roleID)
	if err != nil {
		return "", primitive.NilObjectID, nil, E(400, "Choose a role for this person.")
	}
	role, err := s.customRole(ctx, actor, id)
	if err != nil {
		return "", primitive.NilObjectID, nil, err
	}
	set, _ := rbac.Normalize(role.Permissions)
	return rbac.KeyCustom, id, set, nil
}

// canAssign says whether actor may give a role with these permissions to someone.
func (s *Service) canAssign(actor Actor, key string, set rbac.Set) error {
	if key == rbac.KeyOwner && !actor.IsOwner() {
		return E(403, "Only an owner can make someone an owner.")
	}
	if ok, missing := actor.perms().Covers(set); !ok {
		return E(403, "You can't give someone permissions you don't have yourself: "+joinPerms(missing)+".")
	}
	return nil
}

// activeOwners counts active owners, optionally leaving one person out.
func (s *Service) activeOwners(ctx context.Context, restaurantID, except primitive.ObjectID) (int64, error) {
	return s.c("staff").CountDocuments(ctx, bson.M{"restaurantId": restaurantID, "role": rbac.KeyOwner, "active": true, "_id": bson.M{"$ne": except}})
}

// AuditEntry is one access change, kept for a year.
type AuditEntry struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"-"`
	ActorID      primitive.ObjectID `bson:"actorId" json:"actorId"`
	ActorName    string             `bson:"actorName" json:"actorName"`
	Action       string             `bson:"action" json:"action"`
	TargetType   string             `bson:"targetType" json:"targetType"`
	TargetID     string             `bson:"targetId" json:"targetId"`
	TargetName   string             `bson:"targetName" json:"targetName"`
	Before       bson.M             `bson:"before,omitempty" json:"before,omitempty"`
	After        bson.M             `bson:"after,omitempty" json:"after,omitempty"`
	IP           string             `bson:"ip,omitempty" json:"ip,omitempty"`
	Device       string             `bson:"device,omitempty" json:"device,omitempty"`
	At           time.Time          `bson:"at" json:"at"`
}

// audit records an access change. It never blocks the change itself.
func (s *Service) audit(ctx context.Context, actor Actor, action, targetType, targetID, targetName string, before, after bson.M) {
	o := s.origin(ctx)
	name := ""
	if st, err := s.staffByID(ctx, actor.StaffID); err == nil {
		name = st.Name
	}
	entry := AuditEntry{
		ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, ActorID: actor.StaffID, ActorName: name,
		Action: action, TargetType: targetType, TargetID: targetID, TargetName: targetName,
		Before: before, After: after, IP: o.IP, Device: messaging.Device(o.UserAgent), At: s.now(),
	}
	if _, err := s.c("audit_logs").InsertOne(ctx, entry); err != nil {
		log.Printf("audit log: %v", err)
	}
}

// ListAudit returns access changes, newest first. Pass the last entry's ID as
// before to page back.
func (s *Service) ListAudit(ctx context.Context, actor Actor, before string, limit int) ([]AuditEntry, error) {
	if err := actor.Need(rbac.AuditView); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	filter := bson.M{"restaurantId": actor.RestaurantID}
	if id, err := primitive.ObjectIDFromHex(before); err == nil {
		filter["_id"] = bson.M{"$lt": id}
	}
	return listAll[AuditEntry](ctx, s.c("audit_logs"), filter,
		options.Find().SetSort(bson.D{{Key: "_id", Value: -1}}).SetLimit(int64(limit)))
}

func roleSnapshot(r model.Role) bson.M {
	return bson.M{"name": r.Name, "description": r.Description, "permissions": r.Permissions}
}

func staffSnapshot(st model.Staff) bson.M {
	m := bson.M{"name": st.Name, "email": st.Email, "role": st.Role, "active": st.Active}
	if !st.RoleID.IsZero() {
		m["roleId"] = st.RoleID.Hex()
	}
	if !st.BranchID.IsZero() {
		m["branchId"] = st.BranchID.Hex()
	}
	return m
}

func joinPerms(ps []rbac.Perm) string {
	out := make([]string, len(ps))
	for i, p := range ps {
		out[i] = string(p)
	}
	return strings.Join(out, ", ")
}

func people(n int64) string {
	if n == 1 {
		return "1 person"
	}
	return fmt.Sprintf("%d people", n)
}

func pick(n int64, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

// createOr picks the create permission for a new record (no ID yet), else update.
func createOr(id primitive.ObjectID, create, update rbac.Perm) rbac.Perm {
	if id.IsZero() {
		return create
	}
	return update
}

// RoleName is the display name of a staff member's role.
func (s *Service) RoleName(ctx context.Context, st model.Staff) string { return s.roleName(ctx, st) }

// SetItemAvailability marks a dish sold out or back on, and changes nothing
// else, so kitchen staff can do it without being able to edit the menu.
func (s *Service) SetItemAvailability(ctx context.Context, actor Actor, id primitive.ObjectID, soldOut bool) (model.Item, error) {
	if err := actor.NeedAny(rbac.MenuAvailability, rbac.MenuUpdate); err != nil {
		return model.Item{}, err
	}
	var existing model.Item
	err := s.c("items").FindOne(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID}).Decode(&existing)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return existing, E(404, "We couldn't find that dish. It may have been deleted.")
	}
	if err != nil {
		return existing, err
	}
	set := bson.M{"soldOut": soldOut}
	if existing.TrackStock {
		if soldOut {
			set["stockRemaining"] = 0
		} else if existing.StockRemaining <= 0 {
			restock := existing.DailyStock
			if restock <= 0 {
				restock = 1
			}
			set["stockRemaining"] = restock
		}
	}
	var item model.Item
	err = s.c("items").FindOneAndUpdate(ctx, bson.M{"_id": id, "restaurantId": actor.RestaurantID},
		bson.M{"$set": set}, returnAfter()).Decode(&item)
	if err == nil {
		item.Normalize()
		s.invalidateMenu(ctx, actor.RestaurantID)
		s.emit(actor.RestaurantID, primitive.NilObjectID, "menu.changed", bson.M{"itemId": item.ID.Hex(), "soldOut": item.SoldOut})
	}
	return item, err
}

// WithAccess adds the signed-in person's permissions to a sign-in result.
func (s *Service) WithAccess(ctx context.Context, out LoginResult, err error) LoginResult {
	if err != nil || out.Staff.ID.IsZero() {
		return out
	}
	if set, perr := s.PermissionsFor(ctx, out.Staff); perr == nil {
		out.Permissions = set.Strings()
	}
	out.RoleName = s.roleName(ctx, out.Staff)
	return out
}

// scoped limits a single-record lookup to the actor's restaurant and, for
// branch-bound staff, their branch. Records elsewhere read as not found.
func (a Actor) scoped(filter bson.M) bson.M {
	filter["restaurantId"] = a.RestaurantID
	if b := a.Branch(primitive.NilObjectID); !b.IsZero() {
		filter["branchId"] = b
	}
	return filter
}
