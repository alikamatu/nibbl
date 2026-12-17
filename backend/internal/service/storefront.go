package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nibbl-menu/nibbl/internal/geo"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Online ordering: a public page per restaurant (/order/{slug}) for pickup
// on every plan and delivery by the restaurant's own riders on Growth and
// Pro. The cart lives in the customer's browser; the server re-prices every
// line at quote and checkout, so nothing the browser sends is trusted.
// Orders are paid before the kitchen sees them.
//
// Delivery goes to the nearest branch that delivers that far and is taking
// orders. Distance is the straight line times the restaurant's road factor.

const (
	defaultPrepMinutes  = 20
	maxOnlineLines      = 40
	unpaidOnlineExpiry  = 45 * time.Minute
	minutesPerQueued    = 2
	maxQueueMinutes     = 45
	defaultRideBase     = 10  // minutes to leave and arrive
	defaultRidePerKm    = 3.0 // minutes per km on the road
	maxDeliveryBranches = 50
)

// ---------- The public page ----------

// StoreBranch is what customers see of a branch.
type StoreBranch struct {
	ID       string           `json:"id"`
	Name     string           `json:"name"`
	Address  string           `json:"address"`
	Landmark string           `json:"landmark,omitempty"`
	Phone    string           `json:"phone,omitempty"`
	MapsURL  string           `json:"mapsUrl,omitempty"`
	Location *model.GeoPoint  `json:"location,omitempty"`
	Hours    []model.DayHours `json:"hours"`
	State    OpenState        `json:"state"`
	// Delivers is whether this branch delivers, and how far.
	Delivers bool    `json:"delivers"`
	MaxKm    float64 `json:"maxKm,omitempty"`
	// Accepting is whether an order placed now would be taken.
	Accepting bool   `json:"accepting"`
	Reason    string `json:"reason,omitempty"`
	// Slots are times later today a customer can choose.
	Slots []time.Time `json:"slots,omitempty"`
}

// Storefront is the public ordering page.
type Storefront struct {
	Restaurant    model.Restaurant `json:"restaurant"`
	Branches      []StoreBranch    `json:"branches"`
	Pickup        bool             `json:"pickup"`
	Delivery      bool             `json:"delivery"`
	PrepMinutes   int              `json:"prepMinutes"`
	MinOrder      int64            `json:"minOrder"`
	AllowLater    bool             `json:"allowLater"`
	Paused        bool             `json:"paused"`
	Instructions  string           `json:"instructions,omitempty"`
	AddressSearch bool             `json:"addressSearch"`
	Categories    []model.Category `json:"categories"`
	Items         []model.Item     `json:"items"`
	ServingLabel  string           `json:"servingLabel,omitempty"`
}

func errStoreClosed() error {
	return E(404, "This restaurant isn't taking online orders.")
}

// storeRestaurant loads a restaurant whose ordering page is switched on,
// with its branches.
func (s *Service) storeRestaurant(ctx context.Context, slug string) (model.Restaurant, []model.Branch, error) {
	slug = strings.ToLower(strings.TrimSpace(slug))
	if slug == "" || len(slug) > 80 {
		return model.Restaurant{}, nil, errStoreClosed()
	}
	var rest model.Restaurant
	err := s.c("restaurants").FindOne(ctx, bson.M{"slug": slug}).Decode(&rest)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return rest, nil, errStoreClosed()
	}
	if err != nil {
		return rest, nil, err
	}
	rest.Normalize()
	if !rest.Online.Enabled || s.requireActiveSubscription(rest) != nil {
		return rest, nil, errStoreClosed()
	}
	branches, err := s.storeBranches(ctx, rest.ID)
	if err != nil {
		return rest, nil, err
	}
	if !rest.Online.Pickup && !deliveryOn(rest, branches) {
		return rest, nil, errStoreClosed()
	}
	return rest, branches, nil
}

// branchDelivers is whether a branch is set up to deliver.
func branchDelivers(b model.Branch) bool {
	return b.Delivery.Enabled && b.Location.Valid() && len(b.Delivery.Bands) > 0
}

// deliveryOn is whether delivery is switched on, the plan includes it, and
// at least one branch delivers.
func deliveryOn(rest model.Restaurant, branches []model.Branch) bool {
	if !rest.Online.Delivery || !model.PlanAtLeast(rest.Plan, model.PlanGrowth) {
		return false
	}
	for _, b := range branches {
		if branchDelivers(b) {
			return true
		}
	}
	return false
}

func prepMinutes(rest model.Restaurant) int {
	if rest.Online.PrepMinutes > 0 {
		return rest.Online.PrepMinutes
	}
	return defaultPrepMinutes
}

func roadFactor(rest model.Restaurant) float64 {
	if rest.Online.RoadFactor >= 1 {
		return rest.Online.RoadFactor
	}
	return geo.DefaultRoadFactor
}

func (s *Service) storeBranches(ctx context.Context, restID primitive.ObjectID) ([]model.Branch, error) {
	branches, err := listAll[model.Branch](ctx, s.c("branches"), bson.M{"restaurantId": restID},
		options.Find().SetSort(bson.D{{Key: "isPrimary", Value: -1}, {Key: "createdAt", Value: 1}}).SetLimit(maxDeliveryBranches))
	if err != nil {
		return nil, err
	}
	if len(branches) == 0 {
		return nil, errStoreClosed()
	}
	for i := range branches {
		branches[i].Normalize()
	}
	return branches, nil
}

// activeKitchenOrders counts orders waiting or cooking at a branch.
func (s *Service) activeKitchenOrders(ctx context.Context, restID, branchID primitive.ObjectID) (int64, error) {
	return s.c("orders").CountDocuments(ctx, bson.M{
		"restaurantId": restID, "branchId": branchID,
		"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing}},
	})
}

// branchAcceptance says whether a branch takes an order now, and the times
// a customer could choose later today.
func (s *Service) branchAcceptance(ctx context.Context, rest model.Restaurant, br model.Branch) StoreBranch {
	now := s.now()
	state, wins := openStateAt(rest, br, now)
	sb := StoreBranch{
		ID: br.ID.Hex(), Name: br.Name, Address: br.Address, Landmark: br.Landmark,
		Phone: firstNonBlank(br.Phone, rest.Phone), MapsURL: firstNonBlank(br.MapsURL, rest.MapsURL),
		Location: br.Location, Hours: br.Hours, State: state,
	}
	if branchDelivers(br) {
		sb.Delivers, sb.MaxKm = true, br.Delivery.MaxKm()
	}
	if len(sb.Hours) == 0 {
		sb.Hours = rest.Hours
	}
	_, loc := hoursFor(rest, br)
	earliest := now.Add(time.Duration(prepMinutes(rest)) * time.Minute)
	if rest.Online.AllowLater && !rest.Online.PausedAt(now) && !br.Paused {
		sb.Slots = laterSlots(wins, earliest, now, loc)
	}
	switch {
	case rest.Online.PausedAt(now):
		sb.Reason = "Online orders are paused for a little while. Try again soon."
	case br.Paused:
		sb.Reason = br.Name + " isn't taking orders right now."
	case !state.Open:
		sb.Reason = "Closed now."
		if state.OpensAt != nil {
			sb.Reason = "Closed now. Opens " + state.OpensAt.In(loc).Format("Mon 15:04") + "."
		}
	default:
		if rest.Online.MaxActiveOrders > 0 {
			if n, err := s.activeKitchenOrders(ctx, rest.ID, br.ID); err == nil && n >= int64(rest.Online.MaxActiveOrders) {
				sb.Reason = "The kitchen is very busy. Try again in a few minutes."
				break
			}
		}
		sb.Accepting = true
	}
	return sb
}

// Storefront is the public ordering page for a restaurant.
func (s *Service) Storefront(ctx context.Context, slug string) (Storefront, error) {
	rest, branches, err := s.storeRestaurant(ctx, slug)
	if err != nil {
		return Storefront{}, err
	}
	vm, err := s.visibleMenu(ctx, &rest)
	if err != nil {
		return Storefront{}, err
	}
	out := Storefront{
		Restaurant: publicRestaurant(rest), Pickup: rest.Online.Pickup, Delivery: deliveryOn(rest, branches),
		PrepMinutes: prepMinutes(rest), MinOrder: rest.Online.MinOrder, AllowLater: rest.Online.AllowLater,
		Paused: rest.Online.PausedAt(s.now()), Instructions: rest.Online.Instructions, AddressSearch: s.Geo != nil,
		Categories: vm.cats, Items: vm.items, ServingLabel: vm.eval.ServingLabel,
	}
	// Customers don't need the restaurant's settings.
	out.Restaurant.Online = model.OnlineOrdering{}
	for _, br := range branches {
		out.Branches = append(out.Branches, s.branchAcceptance(ctx, rest, br))
	}
	return out, nil
}

// PlacesForStore suggests delivery addresses near a restaurant's branches.
func (s *Service) PlacesForStore(ctx context.Context, slug, q string) ([]geo.Place, error) {
	_, branches, err := s.storeRestaurant(ctx, slug)
	if err != nil {
		return nil, err
	}
	return s.SearchPlaces(ctx, q, biasFor(branches))
}

// ---------- Delivery routing ----------

// DeliveryMatch is the branch a delivery comes from, and what it costs.
type DeliveryMatch struct {
	BranchID   string      `json:"branchId"`
	BranchName string      `json:"branchName"`
	DistanceKm float64     `json:"distanceKm"`
	Fee        int64       `json:"fee"`
	MinOrder   int64       `json:"minOrder"`
	EtaMinutes int         `json:"etaMinutes"`
	Accepting  bool        `json:"accepting"`
	Slots      []time.Time `json:"slots,omitempty"`

	branch model.Branch
}

// rideMinutes is how long the ride takes: the band's time if set, else an
// estimate from the distance.
func rideMinutes(band model.FeeBand, km float64) int {
	if band.EtaMinutes > 0 {
		return band.EtaMinutes
	}
	return defaultRideBase + int(math.Ceil(km*defaultRidePerKm))
}

// matchDelivery picks the nearest branch that delivers to pt and is taking
// orders now or later today. If none can, the error says why.
func (s *Service) matchDelivery(ctx context.Context, rest model.Restaurant, branches []model.Branch, pt model.GeoPoint) (DeliveryMatch, error) {
	type cand struct {
		br model.Branch
		km float64
	}
	var cands []cand
	for _, b := range branches {
		if branchDelivers(b) {
			cands = append(cands, cand{b, geo.RoadKm(b.Location.Lat, b.Location.Lng, pt.Lat, pt.Lng, roadFactor(rest))})
		}
	}
	if len(cands) == 0 {
		return DeliveryMatch{}, E(409, "Delivery isn't available right now. Choose pickup.")
	}
	sort.SliceStable(cands, func(i, j int) bool { return cands[i].km < cands[j].km })
	var busyReason string
	for _, c := range cands {
		band, ok := c.br.Delivery.BandFor(c.km)
		if !ok {
			continue
		}
		acc := s.branchAcceptance(ctx, rest, c.br)
		if !acc.Accepting && len(acc.Slots) == 0 {
			if busyReason == "" {
				busyReason = acc.Reason
			}
			continue
		}
		return DeliveryMatch{
			BranchID: c.br.ID.Hex(), BranchName: c.br.Name, DistanceKm: c.km, Fee: band.Fee,
			MinOrder: band.MinOrder, EtaMinutes: rideMinutes(band, c.km), Accepting: acc.Accepting,
			Slots: acc.Slots, branch: c.br,
		}, nil
	}
	if busyReason != "" {
		return DeliveryMatch{}, E(409, busyReason+" You can choose pickup instead.")
	}
	nearest := cands[0]
	return DeliveryMatch{}, &OpError{Code: 409, Reason: "out_of_range", Msg: fmt.Sprintf(
		"We don't deliver that far. You're about %.1f km from %s, which delivers up to %.1f km. Choose pickup instead.",
		nearest.km, nearest.br.Name, nearest.br.Delivery.MaxKm())}
}

// ---------- Pricing ----------

// CartLine is one line as the browser sends it.
type CartLine struct {
	ItemID    string    `json:"itemId"`
	Qty       int       `json:"qty"`
	Modifiers []ModPick `json:"modifiers"`
	Notes     string    `json:"notes"`
}

// CheckoutInput is the online order form. Quotes use the same shape.
type CheckoutInput struct {
	Type     string `json:"type"`     // pickup or delivery
	BranchID string `json:"branchId"` // pickup only; delivery picks the nearest branch
	// Location is the delivery point: a chosen suggestion or the phone's location.
	Location   *model.GeoPoint `json:"location"`
	Address    string          `json:"address"`
	Landmark   string          `json:"landmark"`
	Name       string          `json:"name"`
	Phone      string          `json:"phone"`
	Email      string          `json:"email"`
	Notes      string          `json:"notes"`
	When       string          `json:"when"` // "" or "asap", or an RFC 3339 time later today
	CouponCode string          `json:"couponCode"`
	Tip        int64           `json:"tip"`
	Consent    bool            `json:"consent"`
	Lines      []CartLine      `json:"lines"`
}

// LineProblem is a cart line that can't be ordered as it is.
type LineProblem struct {
	Index   int    `json:"index"`
	ItemID  string `json:"itemId"`
	Message string `json:"message"`
}

// Quote is the priced cart.
type Quote struct {
	Lines       []model.OrderLine `json:"lines"`
	Problems    []LineProblem     `json:"problems"`
	Subtotal    int64             `json:"subtotal"`
	Discount    int64             `json:"discount"`
	CouponLabel string            `json:"couponLabel,omitempty"`
	CouponError string            `json:"couponError,omitempty"`
	Tax         int64             `json:"tax"`
	TaxLabel    string            `json:"taxLabel"`
	DeliveryFee int64             `json:"deliveryFee"`
	Tip         int64             `json:"tip"`
	Total       int64             `json:"total"`
	MinOrder    int64             `json:"minOrder"`
	// BelowMinimum is how much more is needed to reach the minimum order.
	BelowMinimum int64 `json:"belowMinimum"`
	// Delivery is the branch, distance and fee for a delivery with a location.
	Delivery      *DeliveryMatch `json:"delivery,omitempty"`
	DeliveryError string         `json:"deliveryError,omitempty"`

	code *model.CouponCode
}

func (in *CheckoutInput) orderType() string {
	if strings.EqualFold(strings.TrimSpace(in.Type), model.OrderTypeDelivery) {
		return model.OrderTypeDelivery
	}
	return model.OrderTypePickup
}

// priceCart prices the browser's cart against today's menu. Lines that
// can't be ordered are reported, not silently dropped.
func (s *Service) priceCart(ctx context.Context, rest model.Restaurant, branches []model.Branch, in CheckoutInput, guestID primitive.ObjectID) (Quote, error) {
	q := Quote{Lines: []model.OrderLine{}, Problems: []LineProblem{}, TaxLabel: rest.TaxLabel}
	if len(in.Lines) == 0 {
		return q, E(400, "Your basket is empty. Add something from the menu.")
	}
	if len(in.Lines) > maxOnlineLines {
		return q, E(400, fmt.Sprintf("That's a lot of lines. Keep it under %d, or call the restaurant for a large order.", maxOnlineLines))
	}
	vm, err := s.visibleMenu(ctx, &rest)
	if err != nil {
		return q, err
	}
	visible := map[primitive.ObjectID]bool{}
	for _, it := range vm.items {
		visible[it.ID] = true
	}
	qtyByItem := map[primitive.ObjectID]int{}
	for _, ln := range in.Lines {
		if id, err := primitive.ObjectIDFromHex(ln.ItemID); err == nil {
			qtyByItem[id] += ln.Qty
		}
	}
	checked := map[primitive.ObjectID]error{}
	for i, ln := range in.Lines {
		problem := func(msg string) {
			q.Problems = append(q.Problems, LineProblem{Index: i, ItemID: ln.ItemID, Message: msg})
		}
		id, err := primitive.ObjectIDFromHex(ln.ItemID)
		if err != nil {
			problem("This dish isn't on the menu any more.")
			continue
		}
		item, err := s.loadItem(ctx, rest.ID, id)
		if err != nil || !visible[id] {
			problem("This dish isn't available right now.")
			continue
		}
		if _, done := checked[id]; !done {
			checked[id] = s.validateItemAvailableNow(ctx, rest, item, qtyByItem[id])
		}
		if err := checked[id]; err != nil {
			problem(errMessage(err))
			continue
		}
		if utf8.RuneCountInString(ln.Notes) > 200 {
			ln.Notes = string([]rune(ln.Notes)[:200])
		}
		line, err := s.priceLine(item, ln.Qty, ln.Modifiers, ln.Notes)
		if err != nil {
			problem(errMessage(err))
			continue
		}
		line.ID = primitive.NewObjectID().Hex()
		q.Lines = append(q.Lines, line)
		q.Subtotal += line.LineTotal
	}
	if strings.TrimSpace(in.CouponCode) != "" && q.Subtotal > 0 {
		code, discount, err := s.quoteCouponWithGuest(ctx, rest, q.Subtotal, in.CouponCode, guestID)
		if err != nil {
			q.CouponError = errMessage(err)
		} else {
			q.code, q.Discount, q.CouponLabel = code, discount, code.Offer
		}
	}
	q.MinOrder = rest.Online.MinOrder
	if in.orderType() == model.OrderTypeDelivery && in.Location.Valid() {
		match, err := s.matchDelivery(ctx, rest, branches, *in.Location)
		if err != nil {
			q.DeliveryError = errMessage(err)
		} else {
			q.Delivery = &match
			q.DeliveryFee = match.Fee
			if match.MinOrder > q.MinOrder {
				q.MinOrder = match.MinOrder
			}
		}
	}
	if q.Subtotal < q.MinOrder {
		q.BelowMinimum = q.MinOrder - q.Subtotal
	}
	tip, err := cleanTip(in.Tip, q.Subtotal)
	if err != nil {
		return q, err
	}
	// No table service, so no service charge on online orders.
	totals := money.Compute(q.Subtotal, q.Discount, 0, rest.TaxBps)
	q.Discount, q.Tax, q.Tip = totals.Discount, totals.Tax, tip
	q.Total = totals.Total + q.DeliveryFee + tip
	return q, nil
}

func errMessage(err error) string {
	var op *OpError
	if errors.As(err, &op) {
		return op.Msg
	}
	return "That isn't available right now."
}

// QuoteOnline prices a cart for the checkout page.
func (s *Service) QuoteOnline(ctx context.Context, slug string, in CheckoutInput) (Quote, error) {
	rest, branches, err := s.storeRestaurant(ctx, slug)
	if err != nil {
		return Quote{}, err
	}
	return s.priceCart(ctx, rest, branches, in, primitive.NilObjectID)
}

// ---------- Checkout ----------

// OnlineOrder is an online order as its customer sees it.
type OnlineOrder struct {
	Order      model.Order `json:"order"`
	Key        string      `json:"key,omitempty"` // only when the order is created
	Branch     StoreBranch `json:"branch"`
	Restaurant struct {
		Name     string `json:"name"`
		Slug     string `json:"slug"`
		Currency string `json:"currency"`
		LogoURL  string `json:"logoUrl,omitempty"`
		Phone    string `json:"phone,omitempty"`
	} `json:"restaurant"`
	ReceiptRef string `json:"receiptRef,omitempty"`
}

func clip(s string, n int) (string, bool) {
	s = strings.Join(strings.Fields(s), " ")
	return s, utf8.RuneCountInString(s) <= n
}

func firstNonBlank(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// PlaceOnlineOrder checks the form, prices the cart and creates the order,
// waiting for payment. The returned key lets the customer follow the order.
func (s *Service) PlaceOnlineOrder(ctx context.Context, slug string, in CheckoutInput) (OnlineOrder, error) {
	rest, branches, err := s.storeRestaurant(ctx, slug)
	if err != nil {
		return OnlineOrder{}, err
	}
	typ := in.orderType()
	switch {
	case typ == model.OrderTypePickup && !rest.Online.Pickup:
		return OnlineOrder{}, E(400, "This restaurant only delivers. Choose delivery.")
	case typ == model.OrderTypeDelivery && !deliveryOn(rest, branches):
		return OnlineOrder{}, E(400, "This restaurant isn't delivering right now. Choose pickup.")
	}

	// Who and where.
	name, ok := clip(in.Name, 60)
	if name == "" || !ok {
		return OnlineOrder{}, E(400, "Add your name (up to 60 characters).")
	}
	digits := messaging.NormalizePhone(in.Phone, s.Cfg.ArkeselDefaultCountry)
	if len(digits) < 8 || len(digits) > 15 {
		return OnlineOrder{}, E(400, "Add a phone number the restaurant can reach you on.")
	}
	email := NormEmail(in.Email)
	if email != "" && !validEmail(email) {
		return OnlineOrder{}, E(400, "That email doesn't look right.")
	}
	notes, ok := clip(in.Notes, 300)
	if !ok {
		return OnlineOrder{}, E(400, "Keep notes under 300 characters.")
	}
	var address, landmark string
	if typ == model.OrderTypeDelivery {
		if !in.Location.Valid() {
			return OnlineOrder{}, E(400, "Choose your address from the suggestions, or use your current location.")
		}
		if address, ok = clip(in.Address, 200); address == "" || !ok {
			return OnlineOrder{}, E(400, "Add the delivery address (up to 200 characters).")
		}
		if landmark, ok = clip(in.Landmark, 120); landmark == "" || !ok {
			return OnlineOrder{}, E(400, "Add a landmark or directions so the rider can find you (up to 120 characters).")
		}
	}

	// The customer, for receipts, messages and the restaurant's customer list.
	profile, err := s.upsertGuestProfile(ctx, rest.ID, name, in.Phone, email, in.Consent)
	if err != nil {
		return OnlineOrder{}, err
	}
	q, err := s.priceCart(ctx, rest, branches, in, profile.ID)
	if err != nil {
		return OnlineOrder{}, err
	}
	switch {
	case len(q.Problems) > 0:
		return OnlineOrder{}, &OpError{Code: 409, Reason: "cart_changed", Msg: "Some things in your basket changed. Check it and try again."}
	case q.CouponError != "":
		return OnlineOrder{}, E(409, q.CouponError)
	case typ == model.OrderTypeDelivery && q.Delivery == nil:
		return OnlineOrder{}, E(409, firstNonBlank(q.DeliveryError, "We can't deliver there. Choose pickup instead."))
	case q.BelowMinimum > 0:
		return OnlineOrder{}, E(409, fmt.Sprintf("The minimum order is %s. Add %s more.", money.Format(q.MinOrder, rest.Currency), money.Format(q.BelowMinimum, rest.Currency)))
	case q.Total <= 0:
		return OnlineOrder{}, E(400, "That order comes to nothing to pay. Call the restaurant instead.")
	}

	// Which branch, and is it taking this order now or at the chosen time?
	var br model.Branch
	if typ == model.OrderTypeDelivery {
		br = q.Delivery.branch
	} else {
		br = branches[0]
		if in.BranchID != "" {
			found := false
			for _, b := range branches {
				if b.ID.Hex() == in.BranchID {
					br, found = b, true
				}
			}
			if !found {
				return OnlineOrder{}, E(400, "Choose a branch to collect from.")
			}
		}
	}
	acc := s.branchAcceptance(ctx, rest, br)
	now := s.now()
	var scheduled *time.Time
	if w := strings.TrimSpace(in.When); w != "" && w != "asap" {
		t, err := time.Parse(time.RFC3339, w)
		if err != nil {
			return OnlineOrder{}, E(400, "Choose a time from the list.")
		}
		okSlot := false
		for _, sl := range acc.Slots {
			okSlot = okSlot || sl.Equal(t)
		}
		if !okSlot {
			return OnlineOrder{}, E(409, "That time isn't available any more. Choose another.")
		}
		scheduled = &t
	} else if !acc.Accepting {
		reason := acc.Reason
		if len(acc.Slots) > 0 {
			reason += " You can choose a time later today."
		}
		return OnlineOrder{}, E(409, reason)
	}

	// When it'll be ready: prep time, plus a little for every order ahead.
	queued, _ := s.activeKitchenOrders(ctx, rest.ID, br.ID)
	wait := prepMinutes(rest) + min(int(queued)*minutesPerQueued, maxQueueMinutes)
	start := now
	if scheduled != nil {
		start, wait = *scheduled, 0
	}
	readyBy := start.Add(time.Duration(wait) * time.Minute)
	label := "Pickup"
	ful := &model.Fulfilment{ScheduledFor: scheduled, ReadyBy: readyBy, Phone: NormPhone(in.Phone), Email: email, Notes: notes}
	if typ == model.OrderTypeDelivery {
		label = "Delivery"
		pt := *in.Location
		ful.Address, ful.Landmark, ful.Location = address, landmark, &pt
		ful.DistanceKm, ful.DeliveryFee = q.Delivery.DistanceKm, q.Delivery.Fee
		if scheduled == nil {
			ful.ReadyBy = readyBy.Add(time.Duration(q.Delivery.EtaMinutes) * time.Minute)
		}
	}
	key := newLinkToken()
	order := model.Order{
		ID: primitive.NewObjectID(), RestaurantID: rest.ID, BranchID: br.ID,
		TableLabel: label, Channel: "online", Type: typ, Fulfilment: ful, AccessHash: resetHash(key),
		GuestProfileID: profile.ID, GuestName: name, GuestPhone: ful.Phone,
		Lines: q.Lines, Status: model.OrderAwaitingPayment, PaymentStatus: model.PayUnpaid,
		Subtotal: q.Subtotal, Discount: q.Discount, Tax: q.Tax, Tip: q.Tip, Total: q.Total,
		Splits: []model.Split{}, CreatedAt: now, UpdatedAt: now,
	}
	if q.code != nil {
		order.CouponCode, order.CouponCodeID, order.CouponLabel = q.code.Code, q.code.ID, q.code.Offer
	}
	if err := s.deductOrderStock(ctx, rest.ID, order.Lines); err != nil {
		return OnlineOrder{}, err
	}
	err = s.tx(ctx, func(sc mongo.SessionContext) error {
		num, err := s.nextNumber(sc, rest.ID, "ORD")
		if err != nil {
			return err
		}
		order.Number = num
		if err := s.claimCoupon(sc, q.code, order.ID); err != nil {
			return err
		}
		_, err = s.c("orders").InsertOne(sc, order)
		return err
	})
	if err != nil {
		s.restoreOrderStock(ctx, rest.ID, order.Lines)
		return OnlineOrder{}, err
	}
	out := s.onlineView(rest, order, acc)
	out.Key = key
	return out, nil
}
