package model

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

// MonthlyReport is one calendar month of a restaurant (or one branch), in
// the restaurant's time zone. Reports for finished months are kept, so the
// numbers sent stay the numbers shown.
type MonthlyReport struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	// BranchID is empty for the whole restaurant.
	BranchID       primitive.ObjectID `bson:"branchId,omitempty" json:"branchId,omitempty"`
	Month          string             `bson:"month" json:"month"` // "2026-11"
	From           time.Time          `bson:"from" json:"from"`
	To             time.Time          `bson:"to" json:"to"`
	RestaurantName string             `bson:"restaurantName" json:"restaurantName"`
	BranchName     string             `bson:"branchName,omitempty" json:"branchName,omitempty"`
	Currency       string             `bson:"currency" json:"currency"`
	Timezone       string             `bson:"timezone" json:"timezone"`
	// Detailed reports (Pro) add branch, guest and delivery-rider detail.
	Detailed bool `bson:"detailed" json:"detailed"`
	// Partial is true for the month in progress, which is never stored.
	Partial bool `bson:"-" json:"partial"`

	Sales     ReportSales    `bson:"sales" json:"sales"`
	Prev      ReportSales    `bson:"prev" json:"prev"`
	ByType    []ReportSlice  `bson:"byType" json:"byType"`
	ByPayment []ReportSlice  `bson:"byPayment" json:"byPayment"`
	ByBranch  []ReportSlice  `bson:"byBranch,omitempty" json:"byBranch,omitempty"`
	TopItems  []ReportSlice  `bson:"topItems" json:"topItems"`
	Weekdays  []ReportSlice  `bson:"weekdays" json:"weekdays"` // Monday first
	Hours     []ReportSlice  `bson:"hours" json:"hours"`       // 24, midnight first
	Days      []ReportSlice  `bson:"days" json:"days"`         // each day of the month
	Guests    ReportGuests   `bson:"guests" json:"guests"`
	Coupons   ReportCoupons  `bson:"coupons" json:"coupons"`
	Feedback  ReportFeedback `bson:"feedback" json:"feedback"`
	Delivery  ReportDelivery `bson:"delivery" json:"delivery"`

	GeneratedAt time.Time  `bson:"generatedAt" json:"generatedAt"`
	SentAt      *time.Time `bson:"sentAt,omitempty" json:"sentAt,omitempty"`
	SentTo      int        `bson:"sentTo,omitempty" json:"sentTo,omitempty"`
}

// ReportSales are the money figures of a period. Refunds count in the month
// they were given; Net is Gross minus Refunds.
type ReportSales struct {
	Orders        int   `bson:"orders" json:"orders"`
	Gross         int64 `bson:"gross" json:"gross"`
	Refunds       int64 `bson:"refunds" json:"refunds"`
	RefundCount   int   `bson:"refundCount" json:"refundCount"`
	Net           int64 `bson:"net" json:"net"`
	AverageOrder  int64 `bson:"averageOrder" json:"averageOrder"`
	Tips          int64 `bson:"tips" json:"tips"`
	Discounts     int64 `bson:"discounts" json:"discounts"`
	Tax           int64 `bson:"tax" json:"tax"`
	ServiceCharge int64 `bson:"serviceCharge" json:"serviceCharge"`
	DeliveryFees  int64 `bson:"deliveryFees" json:"deliveryFees"`
}

// ReportSlice is one row of a breakdown: a dish, a day, an hour, a branch.
type ReportSlice struct {
	Key    string `bson:"key" json:"key"`
	Label  string `bson:"label" json:"label"`
	Orders int    `bson:"orders" json:"orders"` // or quantity, for dishes
	Sales  int64  `bson:"sales" json:"sales"`
}

// ReportGuests counts guests who left their number or email.
type ReportGuests struct {
	Identified int `bson:"identified" json:"identified"`
	New        int `bson:"new" json:"new"`
	Returning  int `bson:"returning" json:"returning"`
}

type ReportCoupons struct {
	Issued   int   `bson:"issued" json:"issued"`
	Redeemed int   `bson:"redeemed" json:"redeemed"`
	Discount int64 `bson:"discount" json:"discount"`
}

type ReportFeedback struct {
	Count   int     `bson:"count" json:"count"`
	Average float64 `bson:"average" json:"average"`
	// Low is ratings of 2 or less.
	Low int `bson:"low" json:"low"`
}

type ReportDelivery struct {
	Count int `bson:"count" json:"count"`
	// AverageMinutes is from payment to handover.
	AverageMinutes int           `bson:"averageMinutes" json:"averageMinutes"`
	AverageKm      float64       `bson:"averageKm" json:"averageKm"`
	Fees           int64         `bson:"fees" json:"fees"`
	Riders         []ReportSlice `bson:"riders,omitempty" json:"riders,omitempty"`
}
