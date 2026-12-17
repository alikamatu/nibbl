package model

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

// Order types. Orders from before online ordering have no type: dine-in.
const (
	OrderTypeDineIn   = "dine_in"
	OrderTypePickup   = "pickup"
	OrderTypeDelivery = "delivery"

	// OrderOutForDelivery sits between ready and served for deliveries.
	// Served means delivered (or collected, for pickup).
	OrderOutForDelivery = "out_for_delivery"
)

// OrderType returns the order's type, treating older orders as dine-in.
func (o Order) OrderType() string {
	if o.Type == "" {
		return OrderTypeDineIn
	}
	return o.Type
}

// Fulfilment is how an online order reaches the customer.
type Fulfilment struct {
	// ScheduledFor is set when the customer chose a later time today.
	ScheduledFor *time.Time `bson:"scheduledFor,omitempty" json:"scheduledFor,omitempty"`
	// ReadyBy is when the customer was told to expect it.
	ReadyBy  time.Time `bson:"readyBy" json:"readyBy"`
	Phone    string    `bson:"phone" json:"phone"`
	Email    string    `bson:"email,omitempty" json:"email,omitempty"`
	Notes    string    `bson:"notes,omitempty" json:"notes,omitempty"`
	Address  string    `bson:"address,omitempty" json:"address,omitempty"`
	Landmark string    `bson:"landmark,omitempty" json:"landmark,omitempty"`
	// Location is where the rider goes: the customer's chosen place or their
	// phone's location. The address and landmark help with the last metres.
	Location    *GeoPoint `bson:"location,omitempty" json:"location,omitempty"`
	DistanceKm  float64   `bson:"distanceKm,omitempty" json:"distanceKm,omitempty"`
	DeliveryFee int64     `bson:"deliveryFee,omitempty" json:"deliveryFee,omitempty"`

	RiderID     primitive.ObjectID `bson:"riderId,omitempty" json:"riderId,omitempty"`
	RiderName   string             `bson:"riderName,omitempty" json:"riderName,omitempty"`
	AssignedAt  *time.Time         `bson:"assignedAt,omitempty" json:"assignedAt,omitempty"`
	OutAt       *time.Time         `bson:"outAt,omitempty" json:"outAt,omitempty"`
	CompletedAt *time.Time         `bson:"completedAt,omitempty" json:"completedAt,omitempty"`
}

// OnlineOrdering is a restaurant's public ordering page settings.
type OnlineOrdering struct {
	Enabled  bool `bson:"enabled" json:"enabled"`
	Pickup   bool `bson:"pickup" json:"pickup"`
	Delivery bool `bson:"delivery" json:"delivery"` // Growth and Pro only
	// PrepMinutes is the usual time from paying to ready.
	PrepMinutes int   `bson:"prepMinutes" json:"prepMinutes"`
	MinOrder    int64 `bson:"minOrder" json:"minOrder"`
	// MaxActiveOrders stops new online orders while the kitchen has this many
	// orders waiting or cooking. 0 means no limit.
	MaxActiveOrders int `bson:"maxActiveOrders" json:"maxActiveOrders"`
	// AllowLater lets customers pick a time later today.
	AllowLater   bool       `bson:"allowLater" json:"allowLater"`
	Paused       bool       `bson:"paused" json:"paused"`
	PausedUntil  *time.Time `bson:"pausedUntil,omitempty" json:"pausedUntil,omitempty"`
	Instructions string     `bson:"instructions,omitempty" json:"instructions,omitempty"`
	// RoadFactor turns straight-line distance into an estimate of road
	// distance. 1.3 suits most towns.
	RoadFactor float64    `bson:"roadFactor,omitempty" json:"roadFactor"`
	UpdatedAt  *time.Time `bson:"updatedAt,omitempty" json:"updatedAt,omitempty"`
}

// GeoPoint is a place on the map, in WGS 84 degrees.
type GeoPoint struct {
	Lat float64 `bson:"lat" json:"lat"`
	Lng float64 `bson:"lng" json:"lng"`
}

// Valid reports whether the point is a real coordinate (and not 0,0).
func (p *GeoPoint) Valid() bool {
	return p != nil && p.Lat >= -90 && p.Lat <= 90 && p.Lng >= -180 && p.Lng <= 180 && (p.Lat != 0 || p.Lng != 0)
}

// BranchDelivery is how far a branch delivers and what it charges.
type BranchDelivery struct {
	Enabled bool `bson:"enabled" json:"enabled"`
	// Bands are fee steps by road distance, nearest first. The last band's
	// UpToKm is the furthest the branch delivers.
	Bands []FeeBand `bson:"bands" json:"bands"`
}

// FeeBand prices deliveries up to a distance.
type FeeBand struct {
	UpToKm     float64 `bson:"upToKm" json:"upToKm"`
	Fee        int64   `bson:"fee" json:"fee"`
	MinOrder   int64   `bson:"minOrder" json:"minOrder"`
	EtaMinutes int     `bson:"etaMinutes" json:"etaMinutes"`
}

// MaxKm is the furthest the branch delivers.
func (d BranchDelivery) MaxKm() float64 {
	if len(d.Bands) == 0 {
		return 0
	}
	return d.Bands[len(d.Bands)-1].UpToKm
}

// BandFor returns the band covering km, if the branch delivers that far.
func (d BranchDelivery) BandFor(km float64) (FeeBand, bool) {
	for _, b := range d.Bands {
		if km <= b.UpToKm {
			return b, true
		}
	}
	return FeeBand{}, false
}

// PausedAt reports whether online orders are paused at now.
func (o OnlineOrdering) PausedAt(now time.Time) bool {
	if !o.Paused {
		return false
	}
	return o.PausedUntil == nil || now.Before(*o.PausedUntil)
}

// Refund is money given back on a paid order.
type Refund struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	BranchID     primitive.ObjectID `bson:"branchId,omitempty" json:"branchId,omitempty"`
	OrderID      primitive.ObjectID `bson:"orderId" json:"orderId"`
	OrderNumber  string             `bson:"orderNumber" json:"orderNumber"`
	// PaymentRef is the payment refunded; empty for money handed back in person.
	PaymentRef string `bson:"paymentRef,omitempty" json:"paymentRef,omitempty"`
	Amount     int64  `bson:"amount" json:"amount"`
	Reason     string `bson:"reason" json:"reason"`
	// Method is "paystack" (back to the card or wallet) or "manual" (cash or transfer by staff).
	Method        string             `bson:"method" json:"method"`
	Status        string             `bson:"status" json:"status"` // pending, processed, failed
	ProviderRef   string             `bson:"providerRef,omitempty" json:"providerRef,omitempty"`
	Error         string             `bson:"error,omitempty" json:"error,omitempty"`
	CreatedBy     primitive.ObjectID `bson:"createdBy" json:"createdBy"`
	CreatedByName string             `bson:"createdByName" json:"createdByName"`
	CreatedAt     time.Time          `bson:"createdAt" json:"createdAt"`
	ProcessedAt   *time.Time         `bson:"processedAt,omitempty" json:"processedAt,omitempty"`
}

const (
	RefundPending   = "pending"
	RefundProcessed = "processed"
	RefundFailed    = "failed"
)
