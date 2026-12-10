package service

import (
	"context"
	"time"

	"github.com/nibbl-menu/nibbl/internal/cache"
	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	restaurantCacheTTL = 5 * time.Minute
	branchCacheTTL     = 5 * time.Minute
	menuCacheTTL       = 5 * time.Minute
	roleCacheTTL       = 5 * time.Minute
)

// cachedRestaurant preserves internal S3 object keys (which are json:"-" on
// model.Restaurant) so cache hits still support brand image replacement cleanup.
type cachedRestaurant struct {
	Rest     model.Restaurant `json:"rest"`
	LogoKey  string           `json:"logoKey,omitempty"`
	CoverKey string           `json:"coverKey,omitempty"`
}

// cachedMenu holds the active, sorted categories and normalized active items
// shared by every table in a restaurant.
type cachedMenu struct {
	Categories []model.Category `json:"categories"`
	Items      []model.Item     `json:"items"`
}

// cachedRolePerms caches a custom role's resolved permissions (or its absence).
type cachedRolePerms struct {
	Missing bool     `json:"missing,omitempty"`
	Perms   []string `json:"perms,omitempty"`
}

func keyRestaurant(id primitive.ObjectID) string { return "rest:" + id.Hex() }
func keyBranch(id primitive.ObjectID) string     { return "branch:" + id.Hex() }
func keyMenu(restID primitive.ObjectID) string   { return "menu:" + restID.Hex() }
func keyRolePerms(restID, roleID primitive.ObjectID) string {
	return "role:" + restID.Hex() + ":" + roleID.Hex()
}

func (s *Service) invalidateRestaurant(ctx context.Context, restID primitive.ObjectID) {
	if s.Cache == nil || restID.IsZero() {
		return
	}
	_ = s.Cache.Delete(ctx, keyRestaurant(restID))
}

func (s *Service) invalidateBranch(ctx context.Context, branchID primitive.ObjectID) {
	if s.Cache == nil || branchID.IsZero() {
		return
	}
	_ = s.Cache.Delete(ctx, keyBranch(branchID))
}

func (s *Service) invalidateMenu(ctx context.Context, restID primitive.ObjectID) {
	if s.Cache == nil || restID.IsZero() {
		return
	}
	_ = s.Cache.Delete(ctx, keyMenu(restID))
}

func (s *Service) invalidateRole(ctx context.Context, restID, roleID primitive.ObjectID) {
	if s.Cache == nil || restID.IsZero() || roleID.IsZero() {
		return
	}
	_ = s.Cache.Delete(ctx, keyRolePerms(restID, roleID))
}

func (s *Service) cachedRestaurantGet(ctx context.Context, id primitive.ObjectID) (model.Restaurant, bool) {
	entry, ok := cache.GetJSON[cachedRestaurant](ctx, s.Cache, keyRestaurant(id))
	if !ok {
		return model.Restaurant{}, false
	}
	r := entry.Rest
	r.LogoKey = entry.LogoKey
	r.CoverKey = entry.CoverKey
	r.Normalize()
	return r, true
}

func (s *Service) cachedRestaurantSet(ctx context.Context, r model.Restaurant) {
	if s.Cache == nil || r.ID.IsZero() {
		return
	}
	cache.SetJSON(ctx, s.Cache, keyRestaurant(r.ID), cachedRestaurant{
		Rest:     r,
		LogoKey:  r.LogoKey,
		CoverKey: r.CoverKey,
	}, restaurantCacheTTL)
}
