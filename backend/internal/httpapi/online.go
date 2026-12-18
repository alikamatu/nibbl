package httpapi

import (
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/service"
)

// Online ordering: the public ordering page, and the staff side (settings,
// deliveries, riders, refunds). Staff routes are declared in access.go.

// mountStorefront registers the public ordering routes, keyed by the
// restaurant's slug. Reads are free; writes and address search are limited.
func (s *Server) mountStorefront(r chi.Router) {
	search := newSharedRateLimiter(s.Cache, "geo-search", 60, time.Minute)
	checkout := newSharedRateLimiter(s.Cache, "online-checkout", 20, 10*time.Minute)
	quotes := newSharedRateLimiter(s.Cache, "online-quote", 120, time.Minute)
	lookup := newSharedRateLimiter(s.Cache, "online-track-phone", 30, time.Minute)
	r.Route("/api/s/{slug}", func(r chi.Router) {
		r.Get("/", s.storefront)
		r.With(search.middleware).Get("/places", s.storePlaces)
		r.With(search.middleware).Get("/places/reverse", s.storeReverse)
		r.With(quotes.middleware).Post("/quote", s.storeQuote)
		r.With(checkout.middleware).Post("/orders", s.storeCheckout)
		r.With(lookup.middleware).Post("/orders/lookup", s.storeTrackByPhone)
		r.With(checkout.middleware).Post("/orders/{id}/pay", s.storePay)
		r.Get("/orders/{id}", s.storeTrack)
	})
}

func (s *Server) storefront(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.Storefront(r.Context(), chi.URLParam(r, "slug"))
	s.ok(w, out, err)
}

func (s *Server) storePlaces(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.PlacesForStore(r.Context(), chi.URLParam(r, "slug"), r.URL.Query().Get("q"))
	s.ok(w, out, err)
}

func (s *Server) storeReverse(w http.ResponseWriter, r *http.Request) {
	lat, lng, ok := latLng(w, r)
	if !ok {
		return
	}
	out, err := s.Svc.ReversePlace(r.Context(), lat, lng)
	s.ok(w, out, err)
}

func (s *Server) storeQuote(w http.ResponseWriter, r *http.Request) {
	var in service.CheckoutInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read your basket. Refresh the page and try again."})
		return
	}
	out, err := s.Svc.QuoteOnline(r.Context(), chi.URLParam(r, "slug"), in)
	s.ok(w, out, err)
}

func (s *Server) storeCheckout(w http.ResponseWriter, r *http.Request) {
	var in service.CheckoutInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read your order. Refresh the page and try again."})
		return
	}
	out, err := s.Svc.PlaceOnlineOrder(r.Context(), chi.URLParam(r, "slug"), in)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 201, out)
}

func (s *Server) storePay(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var in struct {
		Key     string `json:"key"`
		Channel string `json:"channel"`
		Email   string `json:"email"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.PayOnlineOrder(r.Context(), chi.URLParam(r, "slug"), id, in.Key, in.Channel, in.Email)
	s.ok(w, out, err)
}

func (s *Server) storeTrack(w http.ResponseWriter, r *http.Request) {
	id, ok := oid(w, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	out, err := s.Svc.TrackOnlineOrder(r.Context(), chi.URLParam(r, "slug"), id, r.URL.Query().Get("key"))
	s.ok(w, out, err)
}

func (s *Server) storeTrackByPhone(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Phone string `json:"phone"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "Enter the phone number you used for your order."})
		return
	}
	out, err := s.Svc.LookupOnlineOrdersByPhone(r.Context(), chi.URLParam(r, "slug"), in.Phone)
	s.ok(w, out, err)
}

func latLng(w http.ResponseWriter, r *http.Request) (float64, float64, bool) {
	lat, err1 := strconv.ParseFloat(r.URL.Query().Get("lat"), 64)
	lng, err2 := strconv.ParseFloat(r.URL.Query().Get("lng"), 64)
	if err1 != nil || err2 != nil {
		writeJSON(w, 400, map[string]string{"error": "That location doesn't look right. Try again."})
		return 0, 0, false
	}
	return lat, lng, true
}

// ---------- Staff ----------

func (s *Server) onlineSettings(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.OnlineSettings(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) saveOnlineSettings(w http.ResponseWriter, r *http.Request) {
	var in model.OnlineOrdering
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read those settings. Try again."})
		return
	}
	out, err := s.Svc.SaveOnlineSettings(r.Context(), s.actor(r), in)
	s.ok(w, out, err)
}

func (s *Server) pauseOnline(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Paused  bool `json:"paused"`
		Minutes int  `json:"minutes"`
	}
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "Say whether to pause or resume."})
		return
	}
	out, err := s.Svc.PauseOnline(r.Context(), s.actor(r), in.Paused, in.Minutes)
	s.ok(w, out, err)
}

func (s *Server) saveBranchDelivery(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That branch")
	if !ok {
		return
	}
	var in service.BranchDeliveryInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read the delivery settings. Try again."})
		return
	}
	out, err := s.Svc.SaveBranchDelivery(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) staffPlaces(w http.ResponseWriter, r *http.Request) {
	var bias *model.GeoPoint
	if lat, err := strconv.ParseFloat(r.URL.Query().Get("lat"), 64); err == nil {
		if lng, err := strconv.ParseFloat(r.URL.Query().Get("lng"), 64); err == nil {
			bias = &model.GeoPoint{Lat: lat, Lng: lng}
		}
	}
	out, err := s.Svc.SearchPlaces(r.Context(), r.URL.Query().Get("q"), bias)
	s.ok(w, out, err)
}

func (s *Server) staffReverse(w http.ResponseWriter, r *http.Request) {
	lat, lng, ok := latLng(w, r)
	if !ok {
		return
	}
	out, err := s.Svc.ReversePlace(r.Context(), lat, lng)
	s.ok(w, out, err)
}

func (s *Server) listDeliveries(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListDeliveries(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) listRiders(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ListRiders(r.Context(), s.actor(r))
	s.ok(w, out, err)
}

func (s *Server) assignRider(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That delivery")
	if !ok {
		return
	}
	var in struct {
		RiderID string `json:"riderId"`
	}
	_ = readJSON(r, &in)
	out, err := s.Svc.AssignRider(r.Context(), s.actor(r), id, in.RiderID)
	s.ok(w, out, err)
}

func (s *Server) pickUpDelivery(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That delivery")
	if !ok {
		return
	}
	out, err := s.Svc.PickUpDelivery(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) completeDelivery(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That delivery")
	if !ok {
		return
	}
	out, err := s.Svc.CompleteDelivery(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}

func (s *Server) refundOrder(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That order")
	if !ok {
		return
	}
	var in service.RefundInput
	if err := readJSON(r, &in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "We couldn't read the refund. Try again."})
		return
	}
	out, err := s.Svc.RefundOrder(r.Context(), s.actor(r), id, in)
	s.ok(w, out, err)
}

func (s *Server) orderRefunds(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "That order")
	if !ok {
		return
	}
	out, err := s.Svc.ListRefunds(r.Context(), s.actor(r), id)
	s.ok(w, out, err)
}
