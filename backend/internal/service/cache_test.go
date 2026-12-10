package service

import (
	"context"
	"testing"

	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestSharedCacheAcrossServiceInstances(t *testing.T) {
	ctx := context.Background()
	shared := cache.NewMemory("svc-test")

	// Two separate API instances pointing at the same shared cache.Store.
	s1 := &Service{Cache: shared}
	s2 := &Service{Cache: shared}

	restID := primitive.NewObjectID()
	rest := model.Restaurant{
		ID:         restID,
		Name:       "Olive & Oak",
		BrandColor: "#2F6F4E",
		LogoURL:    "/api/files/brand/logo.webp",
		LogoKey:    "brand/logo.webp",
		CoverKey:   "brand/cover.webp",
	}
	s1.cachedRestaurantSet(ctx, rest)

	// Instance 2 reads the cached restaurant including internal S3 object keys.
	got, ok := s2.cachedRestaurantGet(ctx, restID)
	if !ok || got.Name != "Olive & Oak" || got.BrandColor != "#2F6F4E" || got.LogoKey != "brand/logo.webp" || got.CoverKey != "brand/cover.webp" {
		t.Fatalf("instance 2 restaurant cache read failed: ok=%v got=%+v", ok, got)
	}

	// Instance 1 invalidates; instance 2 immediately observes a cache miss.
	s1.invalidateRestaurant(ctx, restID)
	if _, ok := s2.cachedRestaurantGet(ctx, restID); ok {
		t.Fatal("instance 2 should miss after instance 1 invalidates restaurant")
	}

	// Custom role permissions cached and invalidated across instances.
	roleID := primitive.NewObjectID()
	cache.SetJSON(ctx, shared, keyRolePerms(restID, roleID), cachedRolePerms{
		Perms: []string{string(rbac.OrdersView), string(rbac.TablesView)},
	}, roleCacheTTL)
	st := model.Staff{RestaurantID: restID, Role: rbac.KeyCustom, RoleID: roleID}
	perms, err := s2.PermissionsFor(ctx, st)
	if err != nil || !perms.Has(rbac.OrdersView) || !perms.Has(rbac.TablesView) || perms.Has(rbac.MenuUpdate) {
		t.Fatalf("unexpected cached permissions: perms=%v err=%v", perms, err)
	}
	s1.invalidateRole(ctx, restID, roleID)
	if _, ok := cache.GetJSON[cachedRolePerms](ctx, shared, keyRolePerms(restID, roleID)); ok {
		t.Fatal("role permissions should be evicted after invalidation")
	}

	// Menu catalog cached and invalidated across instances.
	cache.SetJSON(ctx, shared, keyMenu(restID), cachedMenu{
		Categories: []model.Category{{ID: primitive.NewObjectID(), Name: "Grills"}},
		Items:      []model.Item{{ID: primitive.NewObjectID(), Name: "Jollof"}},
	}, menuCacheTTL)
	if menu, ok := cache.GetJSON[cachedMenu](ctx, shared, keyMenu(restID)); !ok || len(menu.Items) != 1 || menu.Items[0].Name != "Jollof" {
		t.Fatalf("unexpected cached menu: ok=%v menu=%+v", ok, menu)
	}
	s1.invalidateMenu(ctx, restID)
	if _, ok := cache.GetJSON[cachedMenu](ctx, shared, keyMenu(restID)); ok {
		t.Fatal("menu cache should be evicted after invalidation")
	}
}
