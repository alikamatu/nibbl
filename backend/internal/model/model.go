package model

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

const (
	RoleOwner   = "owner"
	RoleManager = "manager"
	RoleWaiter  = "waiter"
	RoleKitchen = "kitchen"

	PlanStarter = "starter"
	PlanGrowth  = "growth"
	PlanPro     = "pro"

	OrderAwaitingPayment = "awaiting_payment"
	OrderNew             = "new"
	OrderPreparing       = "preparing"
	OrderReady           = "ready"
	OrderServed          = "served"
	OrderCancelled       = "cancelled"

	PayUnpaid  = "unpaid"
	PayPending = "pending"
	PayLater   = "pay_later"
	PayPartial = "partial"
	PayPaid    = "paid"

	CouponIssued   = "issued"
	CouponReserved = "reserved"
	CouponRedeemed = "redeemed"
	CouponRevoked  = "revoked"

	CallOpen = "open"
	CallAck  = "acknowledged"
	CallDone = "done"

	ReasonWater = "water"
	ReasonBill  = "bill"
	ReasonHelp  = "help"
)

func PlanRank(plan string) int {
	switch plan {
	case PlanGrowth:
		return 2
	case PlanPro:
		return 3
	default:
		return 1
	}
}

func PlanAtLeast(have, need string) bool {
	return PlanRank(have) >= PlanRank(need)
}

type QuietWindow struct {
	Weekday  int    `bson:"weekday" json:"weekday"`
	StartMin int    `bson:"startMin" json:"startMin"`
	EndMin   int    `bson:"endMin" json:"endMin"`
	Label    string `bson:"label,omitempty" json:"label,omitempty"`
}

// MenuSchedule defines a named meal period (e.g. Breakfast, Lunch, Dinner) in the restaurant's local time.
// Days uses Go's time.Weekday numbering (0 = Sunday .. 6 = Saturday); empty means every day.
// When EndMin < StartMin, the window spans midnight (e.g. 20:00–02:00).
type MenuSchedule struct {
	ID       string `bson:"id" json:"id"`
	Name     string `bson:"name" json:"name"`
	StartMin int    `bson:"startMin" json:"startMin"`
	EndMin   int    `bson:"endMin" json:"endMin"`
	Days     []int  `bson:"days,omitempty" json:"days"`
	Active   bool   `bson:"active" json:"active"`
}

// StockResetSchedule configures automatic daily stock replenishment in the restaurant's local timezone.
type StockResetSchedule struct {
	Enabled       bool   `bson:"enabled" json:"enabled"`
	TimeMin       int    `bson:"timeMin" json:"timeMin"`
	Days          []int  `bson:"days,omitempty" json:"days"`
	LastResetDate string `bson:"lastResetDate,omitempty" json:"lastResetDate,omitempty"`
}

type Restaurant struct {
	ID   primitive.ObjectID `bson:"_id" json:"id"`
	Name string             `bson:"name" json:"name"`
	Slug string             `bson:"slug" json:"slug"`
	// ReceiptPrefix starts every receipt number, so numbers are unique across restaurants.
	ReceiptPrefix       string             `bson:"receiptPrefix,omitempty" json:"receiptPrefix,omitempty"`
	Plan                string             `bson:"plan" json:"plan"`
	Address             string             `bson:"address" json:"address"`
	Phone               string             `bson:"phone" json:"phone"`
	Timezone            string             `bson:"timezone" json:"timezone"`
	Currency            string             `bson:"currency" json:"currency"`
	ServiceChargeBps    int                `bson:"serviceChargeBps" json:"serviceChargeBps"`
	TaxBps              int                `bson:"taxBps" json:"taxBps"`
	TaxLabel            string             `bson:"taxLabel" json:"taxLabel"`
	GoogleReviewURL     string             `bson:"googleReviewUrl" json:"googleReviewUrl"`
	QuietHours          []QuietWindow      `bson:"quietHours" json:"quietHours"`
	WelcomeQuiet        bool               `bson:"welcomeQuiet" json:"welcomeQuiet"`
	ReceiptQR           bool               `bson:"receiptQr" json:"receiptQr"`
	MessageCredits      int                `bson:"messageCredits" json:"messageCredits"`
	MessageUsageMonth   string             `bson:"messageUsageMonth,omitempty" json:"messageUsageMonth,omitempty"`
	MessagesUsedMonth   int                `bson:"messagesUsedMonth" json:"messagesUsedMonth"`
	ExtraMessageCredits int                `bson:"extraMessageCredits" json:"extraMessageCredits"`
	OnlineFeeBps        int                `bson:"onlineFeeBps" json:"onlineFeeBps"`
	WelcomeDisabled     bool               `bson:"welcomeDisabled" json:"welcomeDisabled"`
	WelcomePercent      int                `bson:"welcomePercent" json:"welcomePercent"`
	WelcomeMinSpend     int64              `bson:"welcomeMinSpend" json:"welcomeMinSpend"`
	WelcomeMaxDiscount  int64              `bson:"welcomeMaxDiscount" json:"welcomeMaxDiscount"`
	WelcomeDays         int                `bson:"welcomeDays" json:"welcomeDays"`
	StreakPercent       int                `bson:"streakPercent" json:"streakPercent"`
	StreakVisits        int                `bson:"streakVisits" json:"streakVisits"`
	KitchenWarnMin      int                `bson:"kitchenWarnMin,omitempty" json:"kitchenWarnMin"`
	KitchenLateMin      int                `bson:"kitchenLateMin,omitempty" json:"kitchenLateMin"`
	MenuSchedules       []MenuSchedule     `bson:"menuSchedules,omitempty" json:"menuSchedules"`
	StockReset          StockResetSchedule `bson:"stockReset,omitempty" json:"stockReset"`
	ShowSoldOut         bool               `bson:"showSoldOut,omitempty" json:"showSoldOut"`
	CreatedAt           time.Time          `bson:"createdAt" json:"createdAt"`

	// Profile, filled in during onboarding and editable in Settings.
	LogoURL      string     `bson:"logoUrl,omitempty" json:"logoUrl,omitempty"`
	LogoKey      string     `bson:"logoKey,omitempty" json:"-"`
	CoverURL     string     `bson:"coverUrl,omitempty" json:"coverUrl,omitempty"`
	CoverKey     string     `bson:"coverKey,omitempty" json:"-"`
	BrandColor   string     `bson:"brandColor,omitempty" json:"brandColor,omitempty"`
	BrandAccent  string     `bson:"brandAccent,omitempty" json:"brandAccent,omitempty"`
	BrandSurface string     `bson:"brandSurface,omitempty" json:"brandSurface,omitempty"`
	Description  string     `bson:"description,omitempty" json:"description,omitempty"`
	ContactEmail string     `bson:"contactEmail,omitempty" json:"contactEmail,omitempty"`
	WhatsApp     string     `bson:"whatsapp,omitempty" json:"whatsapp,omitempty"`
	Website      string     `bson:"website,omitempty" json:"website,omitempty"`
	MapsURL      string     `bson:"mapsUrl,omitempty" json:"mapsUrl,omitempty"`
	Socials      Socials    `bson:"socials" json:"socials"`
	Hours        []DayHours `bson:"hours" json:"hours"`
	Onboarding   Onboarding `bson:"onboarding" json:"onboarding"`

	// Payouts: restaurant settlement bank / mobile money account & Paystack subaccount.
	PayoutCountry          string     `bson:"payoutCountry,omitempty" json:"payoutCountry,omitempty"`
	PayoutType             string     `bson:"payoutType,omitempty" json:"payoutType,omitempty"`
	PayoutBankCode         string     `bson:"payoutBankCode,omitempty" json:"payoutBankCode,omitempty"`
	PayoutBankName         string     `bson:"payoutBankName,omitempty" json:"payoutBankName,omitempty"`
	PayoutAccountNumber    string     `bson:"payoutAccountNumber,omitempty" json:"-"`
	PayoutAccountName      string     `bson:"payoutAccountName,omitempty" json:"payoutAccountName,omitempty"`
	PaystackSubaccountCode string     `bson:"paystackSubaccountCode,omitempty" json:"paystackSubaccountCode,omitempty"`
	PaystackSubaccountLive bool       `bson:"paystackSubaccountLive,omitempty" json:"paystackSubaccountLive,omitempty"`
	PayoutUpdatedAt        *time.Time `bson:"payoutUpdatedAt,omitempty" json:"payoutUpdatedAt,omitempty"`

	// Subscription billing & 30-day free trial.
	BillingStatus    string     `bson:"billingStatus,omitempty" json:"billingStatus,omitempty"`
	BillingInterval  string     `bson:"billingInterval,omitempty" json:"billingInterval,omitempty"`
	TrialEndsAt      *time.Time `bson:"trialEndsAt,omitempty" json:"trialEndsAt,omitempty"`
	CurrentPeriodEnd *time.Time `bson:"currentPeriodEnd,omitempty" json:"currentPeriodEnd,omitempty"`
	ExtraBranches    int        `bson:"extraBranches,omitempty" json:"extraBranches"`

	// Online is the public ordering page: pickup and delivery.
	Online OnlineOrdering `bson:"online" json:"online"`
	// ReportSentFor is the last month ("2026-11") whose report was sent.
	ReportSentFor        string `bson:"reportSentFor,omitempty" json:"-"`
	PaystackCustomerCode string `bson:"paystackCustomerCode,omitempty" json:"-"`
	PaystackAuthCode     string `bson:"paystackAuthCode,omitempty" json:"-"`
	PaystackCardBrand    string `bson:"paystackCardBrand,omitempty" json:"paystackCardBrand,omitempty"`
	PaystackCardLast4    string `bson:"paystackCardLast4,omitempty" json:"paystackCardLast4,omitempty"`
}

// Socials holds full profile links, normalised from handles or URLs.
type Socials struct {
	Instagram string `bson:"instagram,omitempty" json:"instagram,omitempty"`
	Facebook  string `bson:"facebook,omitempty" json:"facebook,omitempty"`
	TikTok    string `bson:"tiktok,omitempty" json:"tiktok,omitempty"`
	X         string `bson:"x,omitempty" json:"x,omitempty"`
}

// DayHours is one day of the week. Day 0 is Monday. Close earlier than Open
// means the restaurant closes after midnight.
type DayHours struct {
	Day    int    `bson:"day" json:"day"`
	Closed bool   `bson:"closed" json:"closed"`
	Open   string `bson:"open,omitempty" json:"open,omitempty"`
	Close  string `bson:"close,omitempty" json:"close,omitempty"`
}

// OnboardingSteps are the setup screens shown after signup, in order.
var OnboardingSteps = []string{
	"plan", "brand", "cover", "contact", "online", "hours", "bills", "tables", "menu", "staff",
}

// Onboarding records each setup step as "done" or "skipped".
type Onboarding struct {
	Steps       map[string]string `bson:"steps" json:"steps"`
	CompletedAt *time.Time        `bson:"completedAt,omitempty" json:"completedAt,omitempty"`
}

type Branch struct {
	ID              primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID    primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	Name            string             `bson:"name" json:"name"`
	Address         string             `bson:"address" json:"address"`
	City            string             `bson:"city,omitempty" json:"city,omitempty"`
	Landmark        string             `bson:"landmark,omitempty" json:"landmark,omitempty"`
	Phone           string             `bson:"phone,omitempty" json:"phone,omitempty"`
	WhatsApp        string             `bson:"whatsapp,omitempty" json:"whatsapp,omitempty"`
	Email           string             `bson:"email,omitempty" json:"email,omitempty"`
	ManagerName     string             `bson:"managerName,omitempty" json:"managerName,omitempty"`
	MapsURL         string             `bson:"mapsUrl,omitempty" json:"mapsUrl,omitempty"`
	GoogleReviewURL string             `bson:"googleReviewUrl,omitempty" json:"googleReviewUrl,omitempty"`
	Timezone        string             `bson:"timezone,omitempty" json:"timezone,omitempty"`
	Hours           []DayHours         `bson:"hours,omitempty" json:"hours,omitempty"`
	Paused          bool               `bson:"paused,omitempty" json:"paused,omitempty"`
	IsPrimary       bool               `bson:"isPrimary,omitempty" json:"isPrimary,omitempty"`
	// Location is the branch on the map: deliveries go to the nearest branch.
	Location  *GeoPoint      `bson:"location,omitempty" json:"location,omitempty"`
	Delivery  BranchDelivery `bson:"delivery" json:"delivery"`
	CreatedAt time.Time      `bson:"createdAt" json:"createdAt"`
}

func (b *Branch) Normalize() {
	if b.Hours == nil {
		b.Hours = []DayHours{}
	}
	if b.Delivery.Bands == nil {
		b.Delivery.Bands = []FeeBand{}
	}
}

type Staff struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	BranchID     primitive.ObjectID `bson:"branchId,omitempty" json:"branchId,omitempty"`
	Name         string             `bson:"name" json:"name"`
	Email        string             `bson:"email" json:"email"`
	PasswordHash string             `bson:"passwordHash" json:"-"`
	// Role is a built-in role key (owner, manager, waiter, kitchen) or "custom",
	// in which case RoleID names the restaurant's custom role.
	Role      string             `bson:"role" json:"role"`
	RoleID    primitive.ObjectID `bson:"roleId,omitempty" json:"roleId,omitempty"`
	Active    bool               `bson:"active" json:"active"`
	CreatedAt time.Time          `bson:"createdAt" json:"createdAt"`

	// Account security and consent.
	EmailVerified     bool       `bson:"emailVerified" json:"emailVerified"`
	EmailVerifiedAt   *time.Time `bson:"emailVerifiedAt,omitempty" json:"emailVerifiedAt,omitempty"`
	TermsAcceptedAt   *time.Time `bson:"termsAcceptedAt,omitempty" json:"termsAcceptedAt,omitempty"`
	TermsVersion      string     `bson:"termsVersion,omitempty" json:"termsVersion,omitempty"`
	Newsletter        bool       `bson:"newsletter" json:"newsletter"`
	NewsletterAt      *time.Time `bson:"newsletterAt,omitempty" json:"newsletterAt,omitempty"`
	PasswordChangedAt *time.Time `bson:"passwordChangedAt,omitempty" json:"passwordChangedAt,omitempty"`
	// SessionVersion is in every sign-in token; raising it signs out every device.
	SessionVersion int        `bson:"sessionVersion" json:"-"`
	FailedLogins   int        `bson:"failedLogins,omitempty" json:"-"`
	LockedUntil    *time.Time `bson:"lockedUntil,omitempty" json:"-"`

	// Invitation lifecycle: new teammates choose their own password from an email link.
	InvitePending bool               `bson:"invitePending,omitempty" json:"invitePending,omitempty"`
	InvitedAt     *time.Time         `bson:"invitedAt,omitempty" json:"invitedAt,omitempty"`
	InvitedBy     primitive.ObjectID `bson:"invitedBy,omitempty" json:"-"`
	JoinedAt      *time.Time         `bson:"joinedAt,omitempty" json:"joinedAt,omitempty"`
}

// Role is a restaurant's custom role: a named set of permissions.
type Role struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	Name         string             `bson:"name" json:"name"`
	NameKey      string             `bson:"nameKey" json:"-"` // lower-case name, unique per restaurant
	Description  string             `bson:"description" json:"description"`
	Permissions  []string           `bson:"permissions" json:"permissions"`
	CreatedBy    primitive.ObjectID `bson:"createdBy" json:"createdBy"`
	UpdatedBy    primitive.ObjectID `bson:"updatedBy,omitempty" json:"updatedBy,omitempty"`
	CreatedAt    time.Time          `bson:"createdAt" json:"createdAt"`
	UpdatedAt    time.Time          `bson:"updatedAt" json:"updatedAt"`
	// Version rises on every edit, so concurrent edits can't overwrite each other.
	Version int `bson:"version" json:"version"`
}

type Table struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	BranchID     primitive.ObjectID `bson:"branchId" json:"branchId"`
	Label        string             `bson:"label" json:"label"`
	Token        string             `bson:"token" json:"token"`
	Seats        int                `bson:"seats" json:"seats"`
	Status       string             `bson:"status" json:"status"`
	FloorX       int                `bson:"floorX,omitempty" json:"floorX"`
	FloorY       int                `bson:"floorY,omitempty" json:"floorY"`
	Zone         string             `bson:"zone,omitempty" json:"zone,omitempty"`
	Shape        string             `bson:"shape,omitempty" json:"shape,omitempty"`
	CreatedAt    time.Time          `bson:"createdAt" json:"createdAt"`
}

type Category struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	Name         string             `bson:"name" json:"name"`
	Sort         int                `bson:"sort" json:"sort"`
	Active       bool               `bson:"active" json:"active"`
	ScheduleIDs  []string           `bson:"scheduleIds,omitempty" json:"scheduleIds"`
}

func (c *Category) Normalize() {
	if c.ScheduleIDs == nil {
		c.ScheduleIDs = []string{}
	}
}

type ModOption struct {
	ID       string `bson:"id" json:"id"`
	Name     string `bson:"name" json:"name"`
	Price    int64  `bson:"price" json:"price"`
	PhotoURL string `bson:"photoUrl,omitempty" json:"photoUrl,omitempty"`
	PhotoKey string `bson:"photoKey,omitempty" json:"-"`
	SoldOut  bool   `bson:"soldOut,omitempty" json:"soldOut,omitempty"`
}

type ModGroup struct {
	ID       string      `bson:"id" json:"id"`
	Name     string      `bson:"name" json:"name"`
	Required bool        `bson:"required" json:"required"`
	Max      int         `bson:"max" json:"max"`
	Options  []ModOption `bson:"options" json:"options"`
}

// ItemPhoto is one gallery image for a menu item (first photo is the cover).
type ItemPhoto struct {
	ID  string `bson:"id" json:"id"`
	URL string `bson:"url" json:"url"`
	Key string `bson:"key,omitempty" json:"-"`
}

type Item struct {
	ID             primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID   primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	CategoryID     primitive.ObjectID `bson:"categoryId" json:"categoryId"`
	Name           string             `bson:"name" json:"name"`
	Description    string             `bson:"description" json:"description"`
	Price          int64              `bson:"price" json:"price"`
	PhotoURL       string             `bson:"photoUrl" json:"photoUrl"`
	PhotoKey       string             `bson:"photoKey,omitempty" json:"-"`
	Photos         []ItemPhoto        `bson:"photos" json:"photos"`
	SoldOut        bool               `bson:"soldOut" json:"soldOut"`
	TrackStock     bool               `bson:"trackStock,omitempty" json:"trackStock"`
	DailyStock     int                `bson:"dailyStock,omitempty" json:"dailyStock"`
	StockRemaining int                `bson:"stockRemaining,omitempty" json:"stockRemaining"`
	LowStockAt     int                `bson:"lowStockAt,omitempty" json:"lowStockAt"`
	ScheduleIDs    []string           `bson:"scheduleIds,omitempty" json:"scheduleIds"`
	Modifiers      []ModGroup         `bson:"modifiers" json:"modifiers"`
	Sort           int                `bson:"sort" json:"sort"`
	Active         bool               `bson:"active" json:"active"`
}

type Modifier struct {
	GroupID  string `bson:"groupId" json:"groupId"`
	Group    string `bson:"group" json:"group"`
	OptionID string `bson:"optionId" json:"optionId"`
	Name     string `bson:"name" json:"name"`
	Price    int64  `bson:"price" json:"price"`
}

type OrderLine struct {
	ID        string             `bson:"id" json:"id"`
	ItemID    primitive.ObjectID `bson:"itemId" json:"itemId"`
	Name      string             `bson:"name" json:"name"`
	PhotoURL  string             `bson:"photoUrl,omitempty" json:"photoUrl,omitempty"`
	Qty       int                `bson:"qty" json:"qty"`
	UnitPrice int64              `bson:"unitPrice" json:"unitPrice"`
	Modifiers []Modifier         `bson:"modifiers" json:"modifiers"`
	LineTotal int64              `bson:"lineTotal" json:"lineTotal"`
	Notes     string             `bson:"notes,omitempty" json:"notes,omitempty"`
	Done      bool               `bson:"done,omitempty" json:"done"`
	DoneAt    *time.Time         `bson:"doneAt,omitempty" json:"doneAt,omitempty"`
}

type Cart struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	BranchID     primitive.ObjectID `bson:"branchId" json:"branchId"`
	TableID      primitive.ObjectID `bson:"tableId" json:"tableId"`
	Lines        []OrderLine        `bson:"lines" json:"lines"`
	UpdatedAt    time.Time          `bson:"updatedAt" json:"updatedAt"`
}

type Split struct {
	ID        string `bson:"id" json:"id"`
	Label     string `bson:"label" json:"label"`
	Amount    int64  `bson:"amount" json:"amount"`
	Status    string `bson:"status" json:"status"`
	Method    string `bson:"method,omitempty" json:"method,omitempty"`
	Reference string `bson:"reference,omitempty" json:"reference,omitempty"`
}

type Order struct {
	ID               primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID     primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	BranchID         primitive.ObjectID `bson:"branchId" json:"branchId"`
	TableID          primitive.ObjectID `bson:"tableId,omitempty" json:"tableId,omitempty"`
	TableLabel       string             `bson:"tableLabel" json:"tableLabel"`
	MergedFromTables []string           `bson:"mergedFromTables,omitempty" json:"mergedFromTables,omitempty"`
	Channel          string             `bson:"channel,omitempty" json:"channel,omitempty"`
	// Type is dine_in (or empty, for older orders), pickup or delivery.
	Type       string      `bson:"type,omitempty" json:"type,omitempty"`
	Fulfilment *Fulfilment `bson:"fulfilment,omitempty" json:"fulfilment,omitempty"`
	// AccessHash is the SHA-256 of the key that lets an online customer track the order.
	AccessHash        string             `bson:"accessHash,omitempty" json:"-"`
	RefundedAmount    int64              `bson:"refundedAmount,omitempty" json:"refundedAmount,omitempty"`
	Number            string             `bson:"number" json:"number"`
	GuestProfileID    primitive.ObjectID `bson:"guestProfileId,omitempty" json:"guestProfileId,omitempty"`
	GuestName         string             `bson:"guestName" json:"guestName"`
	GuestPhone        string             `bson:"guestPhone,omitempty" json:"guestPhone,omitempty"`
	Lines             []OrderLine        `bson:"lines" json:"lines"`
	Status            string             `bson:"status" json:"status"`
	PaymentStatus     string             `bson:"paymentStatus" json:"paymentStatus"`
	Subtotal          int64              `bson:"subtotal" json:"subtotal"`
	Discount          int64              `bson:"discount" json:"discount"`
	CouponCode        string             `bson:"couponCode,omitempty" json:"couponCode,omitempty"`
	CouponCodeID      primitive.ObjectID `bson:"couponCodeId,omitempty" json:"couponCodeId,omitempty"`
	CouponLabel       string             `bson:"couponLabel,omitempty" json:"couponLabel,omitempty"`
	ServiceCharge     int64              `bson:"serviceCharge" json:"serviceCharge"`
	Tax               int64              `bson:"tax" json:"tax"`
	Tip               int64              `bson:"tip" json:"tip"`
	Total             int64              `bson:"total" json:"total"`
	PaymentMethod     string             `bson:"paymentMethod,omitempty" json:"paymentMethod,omitempty"`
	CashTendered      int64              `bson:"cashTendered,omitempty" json:"cashTendered,omitempty"`
	CashChange        int64              `bson:"cashChange,omitempty" json:"cashChange,omitempty"`
	Splits            []Split            `bson:"splits" json:"splits"`
	CreatedAt         time.Time          `bson:"createdAt" json:"createdAt"`
	AcceptedAt        *time.Time         `bson:"acceptedAt,omitempty" json:"acceptedAt,omitempty"`
	ReadyAt           *time.Time         `bson:"readyAt,omitempty" json:"readyAt,omitempty"`
	KitchenPrintedAt  *time.Time         `bson:"kitchenPrintedAt,omitempty" json:"kitchenPrintedAt,omitempty"`
	KitchenPrintCount int                `bson:"kitchenPrintCount,omitempty" json:"kitchenPrintCount"`
	PaidAt            *time.Time         `bson:"paidAt,omitempty" json:"paidAt,omitempty"`
	UpdatedAt         time.Time          `bson:"updatedAt" json:"updatedAt"`
}

type Payment struct {
	ID              primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID    primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	OrderID         primitive.ObjectID `bson:"orderId" json:"orderId"`
	SplitID         string             `bson:"splitId,omitempty" json:"splitId,omitempty"`
	Reference       string             `bson:"reference" json:"reference"`
	Provider        string             `bson:"provider" json:"provider"`
	Method          string             `bson:"method" json:"method"`
	MoMoPhone       string             `bson:"momoPhone,omitempty" json:"momoPhone,omitempty"`
	MoMoProvider    string             `bson:"momoProvider,omitempty" json:"momoProvider,omitempty"`
	AutoSendReceipt bool               `bson:"autoSendReceipt,omitempty" json:"autoSendReceipt,omitempty"`
	Amount          int64              `bson:"amount" json:"amount"`
	PlatformFee     int64              `bson:"platformFee" json:"platformFee"`
	Status          string             `bson:"status" json:"status"`
	CreatedAt       time.Time          `bson:"createdAt" json:"createdAt"`
	PaidAt          *time.Time         `bson:"paidAt,omitempty" json:"paidAt,omitempty"`
}

// BillingPayment tracks a Paystack subscription, extra-branch, or message-pack purchase.
type BillingPayment struct {
	ID             primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID   primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	Reference      string             `bson:"reference" json:"reference"`
	Kind           string             `bson:"kind" json:"kind"` // "subscription" | "extra_branches" | "message_pack"
	Plan           string             `bson:"plan" json:"plan"`
	Interval       string             `bson:"interval" json:"interval"`
	ExtraBranches  int                `bson:"extraBranches" json:"extraBranches"`
	AddedBranches  int                `bson:"addedBranches,omitempty" json:"addedBranches,omitempty"`
	MessageCredits int                `bson:"messageCredits,omitempty" json:"messageCredits,omitempty"`
	PackID         string             `bson:"packId,omitempty" json:"packId,omitempty"`
	Amount         int64              `bson:"amount" json:"amount"`
	Currency       string             `bson:"currency" json:"currency"`
	Status         string             `bson:"status" json:"status"`
	Channel        string             `bson:"channel,omitempty" json:"channel,omitempty"`
	CreatedAt      time.Time          `bson:"createdAt" json:"createdAt"`
	PaidAt         *time.Time         `bson:"paidAt,omitempty" json:"paidAt,omitempty"`
}

type Receipt struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	BranchID     primitive.ObjectID `bson:"branchId" json:"branchId"`
	OrderID      primitive.ObjectID `bson:"orderId" json:"orderId"`
	// Number is printed on the receipt: the restaurant's prefix and a running count.
	Number string `bson:"number" json:"number"`
	// LinkToken is the unguessable part of the receipt's public link (/r/{token}).
	LinkToken string `bson:"linkToken,omitempty" json:"linkToken,omitempty"`
	// LegacyNumberLink marks receipts issued before link tokens, whose links
	// (/r/{number}) were already sent to guests and keep working.
	LegacyNumberLink bool               `bson:"legacyNumberLink,omitempty" json:"-"`
	GuestName        string             `bson:"guestName" json:"guestName"`
	GuestProfileID   primitive.ObjectID `bson:"guestProfileId,omitempty" json:"guestProfileId,omitempty"`
	TableLabel       string             `bson:"tableLabel" json:"tableLabel"`
	Lines            []OrderLine        `bson:"lines" json:"lines"`
	Subtotal         int64              `bson:"subtotal" json:"subtotal"`
	Discount         int64              `bson:"discount" json:"discount"`
	CouponLabel      string             `bson:"couponLabel,omitempty" json:"couponLabel,omitempty"`
	ServiceCharge    int64              `bson:"serviceCharge" json:"serviceCharge"`
	ServiceBps       int                `bson:"serviceBps" json:"serviceBps"`
	Tax              int64              `bson:"tax" json:"tax"`
	TaxLabel         string             `bson:"taxLabel" json:"taxLabel"`
	DeliveryFee      int64              `bson:"deliveryFee,omitempty" json:"deliveryFee,omitempty"`
	OrderType        string             `bson:"orderType,omitempty" json:"orderType,omitempty"`
	RefundedAmount   int64              `bson:"refundedAmount,omitempty" json:"refundedAmount,omitempty"`
	Tip              int64              `bson:"tip" json:"tip"`
	Total            int64              `bson:"total" json:"total"`
	PaymentMethod    string             `bson:"paymentMethod" json:"paymentMethod"`
	CashTendered     int64              `bson:"cashTendered,omitempty" json:"cashTendered,omitempty"`
	CashChange       int64              `bson:"cashChange,omitempty" json:"cashChange,omitempty"`
	Currency         string             `bson:"currency" json:"currency"`
	CouponCode       string             `bson:"couponCode,omitempty" json:"couponCode,omitempty"`
	CouponOffer      string             `bson:"couponOffer,omitempty" json:"couponOffer,omitempty"`
	CouponTerms      string             `bson:"couponTerms,omitempty" json:"couponTerms,omitempty"`
	VerifyURL        string             `bson:"verifyUrl,omitempty" json:"verifyUrl,omitempty"`
	PDFKey           string             `bson:"pdfKey,omitempty" json:"pdfKey,omitempty"`
	CreatedAt        time.Time          `bson:"createdAt" json:"createdAt"`
	RestaurantName   string             `bson:"restaurantName" json:"restaurantName"`
	BranchName       string             `bson:"branchName,omitempty" json:"branchName,omitempty"`
	Address          string             `bson:"address" json:"address"`
	Phone            string             `bson:"phone,omitempty" json:"phone,omitempty"`
	ContactEmail     string             `bson:"contactEmail,omitempty" json:"contactEmail,omitempty"`
	Website          string             `bson:"website,omitempty" json:"website,omitempty"`
	LogoURL          string             `bson:"logoUrl,omitempty" json:"logoUrl,omitempty"`
	LogoKey          string             `bson:"logoKey,omitempty" json:"-"`
}

type Coupon struct {
	ID            primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID  primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	Name          string             `bson:"name" json:"name"`
	Kind          string             `bson:"kind" json:"kind"`
	Value         int64              `bson:"value" json:"value"`
	MinSpend      int64              `bson:"minSpend" json:"minSpend"`
	MaxDiscount   int64              `bson:"maxDiscount" json:"maxDiscount"`
	PublicCode    string             `bson:"publicCode,omitempty" json:"publicCode,omitempty"`
	MaxUses       int                `bson:"maxUses,omitempty" json:"maxUses,omitempty"`
	UsedCount     int                `bson:"usedCount" json:"usedCount"`
	PerGuestLimit int                `bson:"perGuestLimit,omitempty" json:"perGuestLimit,omitempty"`
	ExpiresAt     *time.Time         `bson:"expiresAt,omitempty" json:"expiresAt,omitempty"`
	OneTime       bool               `bson:"oneTime" json:"oneTime"`
	QuietOnly     bool               `bson:"quietOnly" json:"quietOnly"`
	Active        bool               `bson:"active" json:"active"`
	Source        string             `bson:"source" json:"source"`
	CreatedAt     time.Time          `bson:"createdAt" json:"createdAt"`
}

type CouponCode struct {
	ID              primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID    primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	CouponID        primitive.ObjectID `bson:"couponId,omitempty" json:"couponId,omitempty"`
	Code            string             `bson:"code" json:"code"`
	GuestProfileID  primitive.ObjectID `bson:"guestProfileId,omitempty" json:"guestProfileId,omitempty"`
	GuestName       string             `bson:"guestName,omitempty" json:"guestName,omitempty"`
	Kind            string             `bson:"kind" json:"kind"`
	Value           int64              `bson:"value" json:"value"`
	MinSpend        int64              `bson:"minSpend" json:"minSpend"`
	MaxDiscount     int64              `bson:"maxDiscount" json:"maxDiscount"`
	MaxUses         int                `bson:"maxUses,omitempty" json:"maxUses,omitempty"`
	UsedCount       int                `bson:"usedCount" json:"usedCount"`
	PerGuestLimit   int                `bson:"perGuestLimit,omitempty" json:"perGuestLimit,omitempty"`
	QuietOnly       bool               `bson:"quietOnly" json:"quietOnly"`
	OneTime         bool               `bson:"oneTime" json:"oneTime"`
	Offer           string             `bson:"offer" json:"offer"`
	Terms           string             `bson:"terms" json:"terms"`
	Status          string             `bson:"status" json:"status"`
	ReservedOrderID primitive.ObjectID `bson:"reservedOrderId,omitempty" json:"reservedOrderId,omitempty"`
	RedeemedOrderID primitive.ObjectID `bson:"redeemedOrderId,omitempty" json:"redeemedOrderId,omitempty"`
	Discount        int64              `bson:"discount,omitempty" json:"discount,omitempty"`
	OrderTotal      int64              `bson:"orderTotal,omitempty" json:"orderTotal,omitempty"`
	TotalDiscount   int64              `bson:"totalDiscount,omitempty" json:"totalDiscount,omitempty"`
	TotalRevenue    int64              `bson:"totalRevenue,omitempty" json:"totalRevenue,omitempty"`
	ExpiresAt       time.Time          `bson:"expiresAt" json:"expiresAt"`
	CreatedAt       time.Time          `bson:"createdAt" json:"createdAt"`
	RedeemedAt      *time.Time         `bson:"redeemedAt,omitempty" json:"redeemedAt,omitempty"`
	RevokedAt       *time.Time         `bson:"revokedAt,omitempty" json:"revokedAt,omitempty"`
	Source          string             `bson:"source" json:"source"`
}

type GuestProfile struct {
	ID              primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID    primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	Name            string             `bson:"name" json:"name"`
	Phone           string             `bson:"phone" json:"phone"`
	Email           string             `bson:"email" json:"email"`
	Consent         bool               `bson:"consent" json:"consent"`
	ConsentAt       *time.Time         `bson:"consentAt,omitempty" json:"consentAt,omitempty"`
	UnsubToken      string             `bson:"unsubToken" json:"-"`
	Tags            []string           `bson:"tags" json:"tags"`
	VisitCount      int                `bson:"visitCount" json:"visitCount"`
	TotalSpend      int64              `bson:"totalSpend" json:"totalSpend"`
	LastVisit       *time.Time         `bson:"lastVisit,omitempty" json:"lastVisit,omitempty"`
	FavouriteItemID primitive.ObjectID `bson:"favouriteItemId,omitempty" json:"favouriteItemId,omitempty"`
	FavouriteName   string             `bson:"favouriteName" json:"favouriteName"`
	CreatedAt       time.Time          `bson:"createdAt" json:"createdAt"`
}

type OTP struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	TableID      primitive.ObjectID `bson:"tableId,omitempty" json:"-"`
	// Purpose is empty for table codes and "receipts" for receipt lookup.
	Purpose     string     `bson:"purpose,omitempty" json:"-"`
	UsedAt      *time.Time `bson:"usedAt,omitempty" json:"-"`
	Destination string     `bson:"destination" json:"destination"`
	CodeHash    string     `bson:"codeHash" json:"-"`
	ExpiresAt   time.Time  `bson:"expiresAt" json:"expiresAt"`
	Attempts    int        `bson:"attempts" json:"attempts"`
	CreatedAt   time.Time  `bson:"createdAt" json:"createdAt"`
}

type WaiterCall struct {
	ID              primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID    primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	BranchID        primitive.ObjectID `bson:"branchId" json:"branchId"`
	TableID         primitive.ObjectID `bson:"tableId" json:"tableId"`
	TableLabel      string             `bson:"tableLabel" json:"tableLabel"`
	Reason          string             `bson:"reason" json:"reason"`
	Status          string             `bson:"status" json:"status"`
	CreatedAt       time.Time          `bson:"createdAt" json:"createdAt"`
	AcknowledgedAt  *time.Time         `bson:"acknowledgedAt,omitempty" json:"acknowledgedAt,omitempty"`
	DoneAt          *time.Time         `bson:"doneAt,omitempty" json:"doneAt,omitempty"`
	ResponseSeconds int                `bson:"responseSeconds" json:"responseSeconds"`
}

type Feedback struct {
	ID                 primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID       primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	BranchID           primitive.ObjectID `bson:"branchId" json:"branchId"`
	OrderID            primitive.ObjectID `bson:"orderId" json:"orderId"`
	OrderNumber        string             `bson:"orderNumber,omitempty" json:"orderNumber,omitempty"`
	GuestProfileID     primitive.ObjectID `bson:"guestProfileId,omitempty" json:"guestProfileId,omitempty"`
	TableLabel         string             `bson:"tableLabel" json:"tableLabel"`
	GuestName          string             `bson:"guestName" json:"guestName"`
	Rating             int                `bson:"rating" json:"rating"`
	Tags               []string           `bson:"tags,omitempty" json:"tags"`
	Comment            string             `bson:"comment" json:"comment"`
	Private            bool               `bson:"private" json:"private"`
	Status             string             `bson:"status" json:"status"`
	StaffNote          string             `bson:"staffNote,omitempty" json:"staffNote,omitempty"`
	RecoveryCouponCode string             `bson:"recoveryCouponCode,omitempty" json:"recoveryCouponCode,omitempty"`
	CreatedAt          time.Time          `bson:"createdAt" json:"createdAt"`
	UpdatedAt          *time.Time         `bson:"updatedAt,omitempty" json:"updatedAt,omitempty"`
	ResolvedAt         *time.Time         `bson:"resolvedAt,omitempty" json:"resolvedAt,omitempty"`
}

func (f *Feedback) Normalize() {
	if f.Tags == nil {
		f.Tags = []string{}
	}
}

type Campaign struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	Name         string             `bson:"name" json:"name"`
	Channel      string             `bson:"channel" json:"channel"`
	Audience     string             `bson:"audience" json:"audience"`
	Body         string             `bson:"body" json:"body"`
	Status       string             `bson:"status" json:"status"`
	Sent         int                `bson:"sent" json:"sent"`
	CreatedAt    time.Time          `bson:"createdAt" json:"createdAt"`
}

type Message struct {
	ID                primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID      primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	CampaignID        primitive.ObjectID `bson:"campaignId,omitempty" json:"campaignId,omitempty"`
	GuestProfileID    primitive.ObjectID `bson:"guestProfileId,omitempty" json:"guestProfileId,omitempty"`
	OrderID           primitive.ObjectID `bson:"orderId,omitempty" json:"orderId,omitempty"`
	Channel           string             `bson:"channel" json:"channel"`
	To                string             `bson:"to" json:"to"`
	Body              string             `bson:"body" json:"body"`
	Status            string             `bson:"status" json:"status"`
	Kind              string             `bson:"kind" json:"kind"`
	Provider          string             `bson:"provider,omitempty" json:"provider,omitempty"`
	ProviderRef       string             `bson:"providerRef,omitempty" json:"providerRef,omitempty"`
	FallbackFrom      string             `bson:"fallbackFrom,omitempty" json:"fallbackFrom,omitempty"`
	FallbackError     string             `bson:"fallbackError,omitempty" json:"fallbackError,omitempty"`
	FallbackMessageID primitive.ObjectID `bson:"fallbackMessageId,omitempty" json:"fallbackMessageId,omitempty"`
	Error             string             `bson:"error,omitempty" json:"error,omitempty"`
	CreatedAt         time.Time          `bson:"createdAt" json:"createdAt"`
	DeliveredAt       *time.Time         `bson:"deliveredAt,omitempty" json:"deliveredAt,omitempty"`
	ReadAt            *time.Time         `bson:"readAt,omitempty" json:"readAt,omitempty"`
	UpdatedAt         *time.Time         `bson:"updatedAt,omitempty" json:"updatedAt,omitempty"`
}

type Job struct {
	ID           primitive.ObjectID `bson:"_id" json:"id"`
	RestaurantID primitive.ObjectID `bson:"restaurantId" json:"restaurantId"`
	Type         string             `bson:"type" json:"type"`
	RunAt        time.Time          `bson:"runAt" json:"runAt"`
	Payload      map[string]string  `bson:"payload" json:"payload"`
	Status       string             `bson:"status" json:"status"`
	Attempts     int                `bson:"attempts" json:"attempts"`
	LastError    string             `bson:"lastError,omitempty" json:"lastError,omitempty"`
	CreatedAt    time.Time          `bson:"createdAt" json:"createdAt"`
}

func (o *Order) Normalize() {
	if o.Lines == nil {
		o.Lines = []OrderLine{}
	}
	if o.Splits == nil {
		o.Splits = []Split{}
	}
	for i := range o.Lines {
		if o.Lines[i].Modifiers == nil {
			o.Lines[i].Modifiers = []Modifier{}
		}
	}
}

func (c *Cart) Normalize() {
	if c.Lines == nil {
		c.Lines = []OrderLine{}
	}
	for i := range c.Lines {
		if c.Lines[i].Modifiers == nil {
			c.Lines[i].Modifiers = []Modifier{}
		}
	}
}

func (i *Item) Normalize() {
	if i.Photos == nil {
		i.Photos = []ItemPhoto{}
	}
	if len(i.Photos) == 0 && i.PhotoURL != "" {
		i.Photos = []ItemPhoto{{ID: "primary", URL: i.PhotoURL, Key: i.PhotoKey}}
	}
	if len(i.Photos) > 0 {
		i.PhotoURL = i.Photos[0].URL
		i.PhotoKey = i.Photos[0].Key
	} else {
		i.PhotoURL = ""
		i.PhotoKey = ""
	}
	if i.Modifiers == nil {
		i.Modifiers = []ModGroup{}
	}
	if i.ScheduleIDs == nil {
		i.ScheduleIDs = []string{}
	}
	if i.TrackStock && i.LowStockAt <= 0 {
		i.LowStockAt = 3
	}
	for g := range i.Modifiers {
		if i.Modifiers[g].Options == nil {
			i.Modifiers[g].Options = []ModOption{}
		}
	}
}

func (r *Restaurant) Normalize() {
	if !ValidPlan(r.Plan) {
		r.Plan = PlanStarter
	}

	r.OnlineFeeBps = PlanSpecFor(r.Plan).OnlineFeeBps
	if r.BillingInterval == "" {
		r.BillingInterval = IntervalMonthly
	}
	if r.QuietHours == nil {
		r.QuietHours = []QuietWindow{}
	}
	if r.Hours == nil {
		r.Hours = []DayHours{}
	}
	if r.Onboarding.Steps == nil {
		r.Onboarding.Steps = map[string]string{}
	}
	if r.KitchenWarnMin <= 0 {
		r.KitchenWarnMin = 10
	}
	if r.KitchenLateMin <= r.KitchenWarnMin {
		r.KitchenLateMin = r.KitchenWarnMin + 8
	}
	if r.MenuSchedules == nil {
		r.MenuSchedules = []MenuSchedule{}
	}
	for i := range r.MenuSchedules {
		if r.MenuSchedules[i].Days == nil {
			r.MenuSchedules[i].Days = []int{}
		}
	}
	if r.StockReset.Days == nil {
		r.StockReset.Days = []int{}
	}
	if r.StockReset.TimeMin <= 0 && !r.StockReset.Enabled {
		r.StockReset.TimeMin = 5 * 60 // default 05:00 local time
	}
}

func (g *GuestProfile) Normalize() {
	if g.Tags == nil {
		g.Tags = []string{}
	}
}
