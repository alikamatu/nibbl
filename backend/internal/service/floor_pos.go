package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const (
	FloorStateFree     = "free"
	FloorStateOccupied = "occupied"
	FloorStateCalling  = "calling"
	FloorStateUnpaid   = "unpaid"
)

type FloorTable struct {
	Table       model.Table        `json:"table"`
	State       string             `json:"state"` // free | occupied | calling | unpaid
	Orders      []model.Order      `json:"orders"`
	Calls       []model.WaiterCall `json:"calls"`
	UnpaidTotal int64              `json:"unpaidTotal"`
	ActiveCount int                `json:"activeCount"`
	GuestName   string             `json:"guestName,omitempty"`
}

type FloorCounts struct {
	Total    int `json:"total"`
	Free     int `json:"free"`
	Occupied int `json:"occupied"`
	Calling  int `json:"calling"`
	Unpaid   int `json:"unpaid"`
	WalkIn   int `json:"walkIn"`
}

type FloorSnapshotResponse struct {
	Tables       []FloorTable  `json:"tables"`
	WalkInOrders []model.Order `json:"walkInOrders"`
	Counts       FloorCounts   `json:"counts"`
	Currency     string        `json:"currency"`
	TodaySales   int64         `json:"todaySales"`
	TodayOrders  int           `json:"todayOrders"`
	TodayTips    int64         `json:"todayTips"`
}

// ComputeFloorTableState prioritizes urgent table states: calling > unpaid > occupied > free.
func ComputeFloorTableState(tableStatus string, orders []model.Order, calls []model.WaiterCall) (string, int64, int) {
	if len(calls) > 0 {
		var unpaid int64
		active := 0
		for _, o := range orders {
			if o.Status == model.OrderCancelled {
				continue
			}
			if o.Status != model.OrderServed {
				active++
			}
			if o.PaymentStatus != model.PayPaid {
				unpaid += o.Total
			}
		}
		return FloorStateCalling, unpaid, active
	}
	var unpaid int64
	active := 0
	for _, o := range orders {
		if o.Status == model.OrderCancelled {
			continue
		}
		if o.Status != model.OrderServed {
			active++
		}
		if o.PaymentStatus != model.PayPaid {
			unpaid += o.Total
		}
	}
	if unpaid > 0 {
		return FloorStateUnpaid, unpaid, active
	}
	if active > 0 || tableStatus == "occupied" {
		return FloorStateOccupied, 0, active
	}
	return FloorStateFree, 0, 0
}

func (s *Service) FloorSnapshot(ctx context.Context, actor Actor, branchID primitive.ObjectID) (FloorSnapshotResponse, error) {
	if err := actor.NeedAny(rbac.OrdersView, rbac.TablesView); err != nil {
		return FloorSnapshotResponse{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return FloorSnapshotResponse{}, err
	}
	branch := actor.Branch(branchID)

	tableFilter := bson.M{"restaurantId": actor.RestaurantID}
	if !branch.IsZero() {
		tableFilter["branchId"] = branch
	}
	tables, err := listAll[model.Table](ctx, s.c("tables"), tableFilter, options.Find().SetSort(bson.D{{Key: "createdAt", Value: 1}}))
	if err != nil {
		return FloorSnapshotResponse{}, err
	}

	// Include all active orders AND any unpaid served orders so unpaid tables are always flagged.
	orderFilter := bson.M{
		"restaurantId": actor.RestaurantID,
		"$or": []bson.M{
			{"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady, model.OrderAwaitingPayment}}},
			{"status": model.OrderServed, "paymentStatus": bson.M{"$ne": model.PayPaid}},
		},
	}
	if !branch.IsZero() {
		orderFilter["branchId"] = branch
	}
	orders, err := listAll[model.Order](ctx, s.c("orders"), orderFilter, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}))
	if err != nil {
		return FloorSnapshotResponse{}, err
	}
	for i := range orders {
		orders[i].Normalize()
	}
	s.backfillOrderPhotos(ctx, actor.RestaurantID, orders)

	callFilter := bson.M{
		"restaurantId": actor.RestaurantID,
		"status":       bson.M{"$in": []string{model.CallOpen, model.CallAck}},
	}
	if !branch.IsZero() {
		callFilter["branchId"] = branch
	}
	calls, err := listAll[model.WaiterCall](ctx, s.c("waiter_calls"), callFilter, options.Find().SetSort(bson.D{{Key: "createdAt", Value: -1}}))
	if err != nil {
		return FloorSnapshotResponse{}, err
	}

	ordersByTable := map[primitive.ObjectID][]model.Order{}
	walkIns := make([]model.Order, 0)
	for _, o := range orders {
		if o.TableID.IsZero() {
			walkIns = append(walkIns, o)
			continue
		}
		ordersByTable[o.TableID] = append(ordersByTable[o.TableID], o)
	}

	callsByTable := map[primitive.ObjectID][]model.WaiterCall{}
	for _, c := range calls {
		callsByTable[c.TableID] = append(callsByTable[c.TableID], c)
	}

	counts := FloorCounts{Total: len(tables), WalkIn: len(walkIns)}
	floorTables := make([]FloorTable, 0, len(tables))
	for _, t := range tables {
		tOrders := ordersByTable[t.ID]
		if tOrders == nil {
			tOrders = []model.Order{}
		}
		tCalls := callsByTable[t.ID]
		if tCalls == nil {
			tCalls = []model.WaiterCall{}
		}
		state, unpaidTotal, activeCount := ComputeFloorTableState(t.Status, tOrders, tCalls)
		switch state {
		case FloorStateCalling:
			counts.Calling++
		case FloorStateUnpaid:
			counts.Unpaid++
		case FloorStateOccupied:
			counts.Occupied++
		default:
			counts.Free++
		}
		guest := ""
		for _, o := range tOrders {
			if strings.TrimSpace(o.GuestName) != "" {
				guest = o.GuestName
				break
			}
		}
		floorTables = append(floorTables, FloorTable{
			Table:       t,
			State:       state,
			Orders:      tOrders,
			Calls:       tCalls,
			UnpaidTotal: unpaidTotal,
			ActiveCount: activeCount,
			GuestName:   guest,
		})
	}

	// Compute today's paid sales & order count scoped to the active branch.
	loc := locOf(rest.Timezone)
	nowLocal := s.now().In(loc)
	dayStart := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 0, 0, 0, 0, loc).UTC()
	todayFilter := bson.M{
		"restaurantId":  actor.RestaurantID,
		"paymentStatus": model.PayPaid,
		"createdAt":     bson.M{"$gte": dayStart},
	}
	if !branch.IsZero() {
		todayFilter["branchId"] = branch
	}
	var todaySales, todayTips int64
	todayOrders := 0
	if tCur, terr := s.c("orders").Find(ctx, todayFilter, options.Find().SetProjection(bson.M{"total": 1, "tip": 1})); terr == nil {
		defer tCur.Close(ctx)
		for tCur.Next(ctx) {
			var row struct {
				Total int64 `bson:"total"`
				Tip   int64 `bson:"tip"`
			}
			if tCur.Decode(&row) == nil {
				todayOrders++
				todaySales += row.Total
				todayTips += row.Tip
			}
		}
	}

	return FloorSnapshotResponse{
		Tables:       floorTables,
		WalkInOrders: walkIns,
		Counts:       counts,
		Currency:     rest.Currency,
		TodaySales:   todaySales,
		TodayOrders:  todayOrders,
		TodayTips:    todayTips,
	}, nil
}

type FloorLayoutItem struct {
	ID     string `json:"id"`
	FloorX int    `json:"floorX"`
	FloorY int    `json:"floorY"`
	Zone   string `json:"zone"`
	Shape  string `json:"shape"`
}

func (s *Service) SaveFloorLayout(ctx context.Context, actor Actor, items []FloorLayoutItem) error {
	if err := actor.Need(rbac.TablesUpdate); err != nil {
		return err
	}
	for _, it := range items {
		tid, err := primitive.ObjectIDFromHex(it.ID)
		if err != nil {
			continue
		}
		x := it.FloorX
		y := it.FloorY
		if x < 0 {
			x = 0
		}
		if x > 92 {
			x = 92
		}
		if y < 0 {
			y = 0
		}
		if y > 92 {
			y = 92
		}
		shape := it.Shape
		if shape != "round" && shape != "square" && shape != "rect" {
			shape = "square"
		}
		zone := strings.TrimSpace(it.Zone)
		if len(zone) > 32 {
			zone = zone[:32]
		}
		_, _ = s.c("tables").UpdateOne(ctx, actor.scoped(bson.M{"_id": tid}), bson.M{
			"$set": bson.M{
				"floorX": x,
				"floorY": y,
				"zone":   zone,
				"shape":  shape,
			},
		})
	}
	return nil
}

func (s *Service) refreshTableOccupancy(ctx context.Context, restID, tableID primitive.ObjectID) {
	if tableID.IsZero() {
		return
	}
	n, err := s.c("orders").CountDocuments(ctx, bson.M{
		"restaurantId": restID,
		"tableId":      tableID,
		"$or": []bson.M{
			{"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady}}},
			{"status": model.OrderServed, "paymentStatus": bson.M{"$ne": model.PayPaid}},
		},
	})
	if err != nil {
		return
	}
	st := "free"
	if n > 0 {
		st = "occupied"
	}
	_, _ = s.c("tables").UpdateByID(ctx, tableID, bson.M{"$set": bson.M{"status": st}})
}

// MoveOrderToTable reassigns an order to another table and updates both tables' occupancy.
func (s *Service) MoveOrderToTable(ctx context.Context, actor Actor, orderID, targetTableID primitive.ObjectID) (model.Order, error) {
	if err := actor.NeedAny(rbac.OrdersServe, rbac.TablesUpdate); err != nil {
		return model.Order{}, err
	}
	order, err := s.ownOrder(ctx, actor, orderID)
	if err != nil {
		return model.Order{}, err
	}
	if order.Status == model.OrderCancelled {
		return model.Order{}, E(409, "Cancelled orders can't be moved.")
	}
	var target model.Table
	if err := s.c("tables").FindOne(ctx, actor.scoped(bson.M{"_id": targetTableID})).Decode(&target); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return model.Order{}, E(404, "We couldn't find the destination table.")
		}
		return model.Order{}, err
	}
	if order.TableID == target.ID {
		return order, nil
	}
	oldTableID := order.TableID
	now := s.now()
	order.TableID = target.ID
	order.TableLabel = target.Label
	order.BranchID = target.BranchID
	order.UpdatedAt = now
	if _, err := s.c("orders").UpdateByID(ctx, order.ID, bson.M{
		"$set": bson.M{
			"tableId":    target.ID,
			"tableLabel": target.Label,
			"branchId":   target.BranchID,
			"updatedAt":  now,
		},
	}); err != nil {
		return model.Order{}, err
	}
	_, _ = s.c("receipts").UpdateMany(ctx, bson.M{"orderId": order.ID, "restaurantId": actor.RestaurantID}, bson.M{
		"$set": bson.M{"tableLabel": target.Label},
	})
	s.refreshTableOccupancy(ctx, actor.RestaurantID, oldTableID)
	s.refreshTableOccupancy(ctx, actor.RestaurantID, target.ID)
	s.emit(order.RestaurantID, target.ID, "orders.changed", order)
	if !oldTableID.IsZero() {
		s.emit(order.RestaurantID, oldTableID, "orders.changed", order)
	}
	return order, nil
}

type MergeTablesResult struct {
	TargetTable  model.Table `json:"targetTable"`
	SourceTable  model.Table `json:"sourceTable"`
	MovedOrders  int         `json:"movedOrders"`
	CombinedBill bool        `json:"combinedBill"`
}

// MergeTables moves all open orders, cart lines, and calls from sourceTable into targetTable.
// When combineBills is true and both tables have unpaid open orders, their line items merge into one bill.
func (s *Service) MergeTables(ctx context.Context, actor Actor, sourceTableID, targetTableID primitive.ObjectID, combineBills bool) (MergeTablesResult, error) {
	if err := actor.NeedAny(rbac.OrdersServe, rbac.TablesUpdate); err != nil {
		return MergeTablesResult{}, err
	}
	if sourceTableID == targetTableID {
		return MergeTablesResult{}, E(400, "Choose two different tables to merge.")
	}
	var source, target model.Table
	if err := s.c("tables").FindOne(ctx, actor.scoped(bson.M{"_id": sourceTableID})).Decode(&source); err != nil {
		return MergeTablesResult{}, E(404, "We couldn't find the source table.")
	}
	if err := s.c("tables").FindOne(ctx, actor.scoped(bson.M{"_id": targetTableID})).Decode(&target); err != nil {
		return MergeTablesResult{}, E(404, "We couldn't find the destination table.")
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return MergeTablesResult{}, err
	}

	now := s.now()

	// 1. Move open waiter calls from source -> target.
	callRes, _ := s.c("waiter_calls").UpdateMany(ctx, bson.M{
		"restaurantId": actor.RestaurantID,
		"tableId":      source.ID,
		"status":       bson.M{"$in": []string{model.CallOpen, model.CallAck}},
	}, bson.M{"$set": bson.M{"tableId": target.ID, "tableLabel": target.Label}})

	// 2. Move any open cart lines from source -> target.
	var srcCart model.Cart
	if s.c("carts").FindOne(ctx, bson.M{"restaurantId": actor.RestaurantID, "tableId": source.ID}).Decode(&srcCart) == nil && len(srcCart.Lines) > 0 {
		var dstCart model.Cart
		if s.c("carts").FindOne(ctx, bson.M{"restaurantId": actor.RestaurantID, "tableId": target.ID}).Decode(&dstCart) == nil {
			dstCart.Lines = append(dstCart.Lines, srcCart.Lines...)
			_, _ = s.c("carts").UpdateByID(ctx, dstCart.ID, bson.M{"$set": bson.M{"lines": dstCart.Lines, "updatedAt": now}})
		} else {
			dstCart = model.Cart{
				ID: primitive.NewObjectID(), RestaurantID: actor.RestaurantID, BranchID: target.BranchID,
				TableID: target.ID, Lines: srcCart.Lines, UpdatedAt: now,
			}
			_, _ = s.c("carts").InsertOne(ctx, dstCart)
		}
		_, _ = s.c("carts").UpdateByID(ctx, srcCart.ID, bson.M{"$set": bson.M{"lines": []model.OrderLine{}, "updatedAt": now}})
	}

	// 3. Load open/unpaid orders on source and target.
	openFilter := func(tid primitive.ObjectID) bson.M {
		return bson.M{
			"restaurantId": actor.RestaurantID,
			"tableId":      tid,
			"$or": []bson.M{
				{"status": bson.M{"$in": []string{model.OrderNew, model.OrderPreparing, model.OrderReady, model.OrderAwaitingPayment}}},
				{"status": model.OrderServed, "paymentStatus": bson.M{"$ne": model.PayPaid}},
			},
		}
	}
	srcOrders, err := listAll[model.Order](ctx, s.c("orders"), openFilter(source.ID))
	if err != nil {
		return MergeTablesResult{}, err
	}
	dstOrders, err := listAll[model.Order](ctx, s.c("orders"), openFilter(target.ID))
	if err != nil {
		return MergeTablesResult{}, err
	}

	// Find a mergeable unpaid target order when combineBills is requested.
	var mergeTarget *model.Order
	if combineBills {
		for i := range dstOrders {
			o := &dstOrders[i]
			if o.PaymentStatus != model.PayPaid && o.PaymentStatus != model.PayPartial && o.Status != model.OrderCancelled {
				mergeTarget = o
				break
			}
		}
	}

	moved := 0
	combinedBill := false
	var lastChanged model.Order

	for _, so := range srcOrders {
		so.Normalize()
		canCombine := mergeTarget != nil &&
			so.PaymentStatus != model.PayPaid &&
			so.PaymentStatus != model.PayPartial &&
			so.Status != model.OrderCancelled

		if canCombine {
			mergeTarget.Normalize()
			mergeTarget.Lines = append(mergeTarget.Lines, so.Lines...)
			var newSub int64
			for _, ln := range mergeTarget.Lines {
				newSub += ln.LineTotal
			}
			totals := money.Compute(newSub, mergeTarget.Discount, rest.ServiceChargeBps, rest.TaxBps)
			mergeTarget.Subtotal = totals.Subtotal
			mergeTarget.Discount = totals.Discount
			mergeTarget.ServiceCharge = totals.Service
			mergeTarget.Tax = totals.Tax
			mergeTarget.Tip += so.Tip
			mergeTarget.Total = totals.Total + mergeTarget.Tip
			mergeTarget.UpdatedAt = now
			mergeTarget.MergedFromTables = appendUniqueString(mergeTarget.MergedFromTables, source.Label)
			if mergeTarget.GuestName == "" && so.GuestName != "" {
				mergeTarget.GuestName = so.GuestName
			}
			if _, err := s.c("orders").UpdateByID(ctx, mergeTarget.ID, bson.M{"$set": bson.M{
				"lines":            mergeTarget.Lines,
				"subtotal":         mergeTarget.Subtotal,
				"discount":         mergeTarget.Discount,
				"serviceCharge":    mergeTarget.ServiceCharge,
				"tax":              mergeTarget.Tax,
				"tip":              mergeTarget.Tip,
				"total":            mergeTarget.Total,
				"mergedFromTables": mergeTarget.MergedFromTables,
				"guestName":        mergeTarget.GuestName,
				"updatedAt":        now,
			}}); err != nil {
				return MergeTablesResult{}, err
			}
			_, _ = s.cancelOrder(ctx, so)
			combinedBill = true
			moved++
			lastChanged = *mergeTarget
			continue
		}

		// Otherwise move the whole ticket intact onto target table.
		mergedFrom := appendUniqueString(so.MergedFromTables, source.Label)
		if _, err := s.c("orders").UpdateByID(ctx, so.ID, bson.M{"$set": bson.M{
			"tableId":          target.ID,
			"tableLabel":       target.Label,
			"branchId":         target.BranchID,
			"mergedFromTables": mergedFrom,
			"updatedAt":        now,
		}}); err != nil {
			return MergeTablesResult{}, err
		}
		_, _ = s.c("receipts").UpdateMany(ctx, bson.M{"orderId": so.ID, "restaurantId": actor.RestaurantID}, bson.M{
			"$set": bson.M{"tableLabel": target.Label},
		})
		so.TableID = target.ID
		so.TableLabel = target.Label
		so.MergedFromTables = mergedFrom
		so.UpdatedAt = now
		moved++
		lastChanged = so
	}

	s.refreshTableOccupancy(ctx, actor.RestaurantID, source.ID)
	s.refreshTableOccupancy(ctx, actor.RestaurantID, target.ID)
	if moved > 0 {
		s.emit(actor.RestaurantID, target.ID, "orders.changed", lastChanged)
	}
	if callRes != nil && callRes.ModifiedCount > 0 {
		s.emit(actor.RestaurantID, target.ID, "calls.changed", bson.M{"tableId": target.ID})
	}
	source.Status = "free"
	target.Status = "occupied"
	return MergeTablesResult{
		TargetTable:  target,
		SourceTable:  source,
		MovedOrders:  moved,
		CombinedBill: combinedBill,
	}, nil
}

func appendUniqueString(list []string, val string) []string {
	val = strings.TrimSpace(val)
	if val == "" {
		return list
	}
	for _, s := range list {
		if s == val {
			return list
		}
	}
	return append(list, val)
}

type StaffOrderLineInput struct {
	ItemID    string    `json:"itemId"`
	Qty       int       `json:"qty"`
	Modifiers []ModPick `json:"modifiers"`
	Notes     string    `json:"notes"`
}

type StaffOrderInput struct {
	Channel         string                `json:"channel"` // dine_in | walk_in | phone
	TableID         string                `json:"tableId"`
	BranchID        string                `json:"branchId"`
	GuestName       string                `json:"guestName"`
	GuestPhone      string                `json:"guestPhone"`
	GuestEmail      string                `json:"guestEmail"`
	CouponCode      string                `json:"couponCode"`
	Tip             int64                 `json:"tip"`
	PaymentAction   string                `json:"paymentAction"` // pay_later | paid_cash | paid_card | paid_momo | momo_prompt | paystack_link
	MoMoPhone       string                `json:"momoPhone"`
	MoMoProvider    string                `json:"momoProvider"`
	CashTendered    int64                 `json:"cashTendered"`
	AutoSendReceipt bool                  `json:"autoSendReceipt"`
	Lines           []StaffOrderLineInput `json:"lines"`
}

type StaffOrderResult struct {
	Order            model.Order       `json:"order"`
	Receipt          *model.Receipt    `json:"receipt,omitempty"`
	AuthorizationURL string            `json:"authorizationUrl,omitempty"`
	Reference        string            `json:"reference,omitempty"`
	MoMoPrompt       *MoMoPromptResult `json:"momoPrompt,omitempty"`
}

// CreateStaffOrder lets waiters/managers enter dine-in, walk-in, or phone orders
// using the exact same pricing, kitchen display, coupon, and payment pipeline as guest orders.
func (s *Service) CreateStaffOrder(ctx context.Context, actor Actor, in StaffOrderInput) (StaffOrderResult, error) {
	if err := actor.NeedAny(rbac.OrdersServe, rbac.OrdersPrepare, rbac.OrdersPayment); err != nil {
		return StaffOrderResult{}, err
	}
	if len(in.Lines) == 0 {
		return StaffOrderResult{}, E(400, "Add at least one item to the order.")
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return StaffOrderResult{}, err
	}

	channel := strings.ToLower(strings.TrimSpace(in.Channel))
	if channel == "" {
		if strings.TrimSpace(in.TableID) != "" {
			channel = "dine_in"
		} else {
			channel = "walk_in"
		}
	}
	if channel != "dine_in" && channel != "walk_in" && channel != "phone" {
		return StaffOrderResult{}, E(400, "Choose dine-in, walk-in, or phone order.")
	}

	payAction := strings.ToLower(strings.TrimSpace(in.PaymentAction))
	if payAction == "" {
		payAction = "pay_later"
	}
	if payAction == "paid_cash" || payAction == "paid_card" || payAction == "paid_momo" || payAction == "momo_prompt" {
		if err := actor.Need(rbac.OrdersPayment); err != nil {
			return StaffOrderResult{}, err
		}
	}
	if payAction == "momo_prompt" {
		rawMoMo := strings.TrimSpace(in.MoMoPhone)
		if rawMoMo == "" {
			rawMoMo = strings.TrimSpace(in.GuestPhone)
		}
		normPhone, perr := pay.NormalizeGhanaMoMoPhone(rawMoMo)
		if perr != nil {
			return StaffOrderResult{}, E(400, perr.Error())
		}
		prov := pay.NormalizeMoMoProvider(in.MoMoProvider)
		if prov == "" {
			prov = pay.DetectGhanaMoMoProvider(normPhone)
		}
		if prov == "" {
			return StaffOrderResult{}, E(400, "Select the guest's Mobile Money network (MTN, Telecel, or ATMoney).")
		}
		in.MoMoPhone = normPhone
		in.MoMoProvider = prov
		if strings.TrimSpace(in.GuestPhone) == "" {
			in.GuestPhone = normPhone
		}
	}

	// Resolve table (dine-in) or branch (walk-in / phone).
	var table model.Table
	hasTable := false
	var branchID primitive.ObjectID
	if strings.TrimSpace(in.TableID) != "" {
		tid, err := primitive.ObjectIDFromHex(strings.TrimSpace(in.TableID))
		if err != nil {
			return StaffOrderResult{}, E(400, "Choose a valid table.")
		}
		if err := s.c("tables").FindOne(ctx, actor.scoped(bson.M{"_id": tid})).Decode(&table); err != nil {
			return StaffOrderResult{}, E(404, "We couldn't find that table.")
		}
		hasTable = true
		branchID = table.BranchID
	} else {
		if channel == "dine_in" {
			return StaffOrderResult{}, E(400, "Choose a table for a dine-in order.")
		}
		var reqBranch primitive.ObjectID
		if strings.TrimSpace(in.BranchID) != "" {
			reqBranch, _ = primitive.ObjectIDFromHex(strings.TrimSpace(in.BranchID))
		}
		b := actor.Branch(reqBranch)
		if b.IsZero() {
			var br model.Branch
			if err := s.c("branches").FindOne(ctx, bson.M{"restaurantId": actor.RestaurantID}, options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: 1}})).Decode(&br); err == nil {
				b = br.ID
			}
		}
		branchID = b
	}

	// Price all lines on the server using the exact menu catalog logic.
	s.MaybeResetDailyStock(ctx, &rest)
	lines := make([]model.OrderLine, 0, len(in.Lines))
	var subtotal int64
	qtyByItem := map[primitive.ObjectID]int{}
	for _, raw := range in.Lines {
		if id, err := primitive.ObjectIDFromHex(strings.TrimSpace(raw.ItemID)); err == nil {
			qtyByItem[id] += raw.Qty
		}
	}
	for _, raw := range in.Lines {
		itemID, err := primitive.ObjectIDFromHex(strings.TrimSpace(raw.ItemID))
		if err != nil {
			return StaffOrderResult{}, E(400, "One of the selected dishes is invalid.")
		}
		item, err := s.loadItem(ctx, rest.ID, itemID)
		if err != nil {
			return StaffOrderResult{}, err
		}
		if item.SoldOut || (item.TrackStock && item.StockRemaining <= 0) {
			return StaffOrderResult{}, E(409, item.Name+" is currently marked sold out.")
		}
		if item.TrackStock && qtyByItem[itemID] > item.StockRemaining {
			return StaffOrderResult{}, E(409, fmt.Sprintf("Only %d left of %s today.", item.StockRemaining, item.Name))
		}
		ln, err := s.priceLine(item, raw.Qty, raw.Modifiers, raw.Notes)
		if err != nil {
			return StaffOrderResult{}, err
		}
		lines = append(lines, ln)
		subtotal += ln.LineTotal
	}

	tip, err := cleanTip(in.Tip, subtotal)
	if err != nil {
		return StaffOrderResult{}, err
	}

	guestName := strings.TrimSpace(in.GuestName)
	guestPhone := strings.TrimSpace(in.GuestPhone)
	guestEmail := strings.TrimSpace(in.GuestEmail)
	var guestID primitive.ObjectID
	if guestPhone != "" || guestEmail != "" {
		if p, perr := s.upsertGuestProfile(ctx, rest.ID, guestName, guestPhone, guestEmail, true); perr == nil {
			guestID = p.ID
			if guestName == "" {
				guestName = p.Name
			}
		}
	}

	var couponDoc *model.CouponCode
	var discount int64
	if strings.TrimSpace(in.CouponCode) != "" {
		couponDoc, discount, err = s.quoteCouponWithGuest(ctx, rest, subtotal, in.CouponCode, guestID)
		if err != nil {
			return StaffOrderResult{}, err
		}
	}

	totals := money.Compute(subtotal, discount, rest.ServiceChargeBps, rest.TaxBps)
	num, err := s.nextNumber(ctx, rest.ID, "ORD")
	if err != nil {
		return StaffOrderResult{}, err
	}

	tableLabel := table.Label
	if !hasTable {
		prefix := "Walk-in"
		if channel == "phone" {
			prefix = "Phone"
		}
		if guestName != "" {
			tableLabel = prefix + " · " + guestName
		} else if guestPhone != "" {
			tableLabel = prefix + " · " + guestPhone
		} else {
			tableLabel = prefix + " · " + num
		}
	}

	now := s.now()
	initStatus := model.OrderNew
	initPayStatus := model.PayLater
	if payAction == "paystack_link" || payAction == "momo_prompt" {
		initStatus = model.OrderAwaitingPayment
		initPayStatus = model.PayPending
	}

	totalDue := totals.Total + tip
	var cashTendered, cashChange int64
	if payAction == "paid_cash" && in.CashTendered > 0 {
		if in.CashTendered < totalDue {
			return StaffOrderResult{}, E(400, "Cash tendered is less than the total due.")
		}
		cashTendered = in.CashTendered
		cashChange = in.CashTendered - totalDue
	}

	order := model.Order{
		ID:             primitive.NewObjectID(),
		RestaurantID:   rest.ID,
		BranchID:       branchID,
		TableID:        table.ID,
		TableLabel:     tableLabel,
		Channel:        channel,
		Number:         num,
		GuestProfileID: guestID,
		GuestName:      guestName,
		GuestPhone:     guestPhone,
		Lines:          lines,
		Status:         initStatus,
		PaymentStatus:  initPayStatus,
		Subtotal:       totals.Subtotal,
		Discount:       totals.Discount,
		ServiceCharge:  totals.Service,
		Tax:            totals.Tax,
		Tip:            tip,
		Total:          totalDue,
		CashTendered:   cashTendered,
		CashChange:     cashChange,
		Splits:         []model.Split{},
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if couponDoc != nil {
		order.CouponCode = couponDoc.Code
		order.CouponCodeID = couponDoc.ID
		order.CouponLabel = couponDoc.Offer
	}

	if err := s.deductOrderStock(ctx, rest.ID, lines); err != nil {
		return StaffOrderResult{}, err
	}
	err = s.tx(ctx, func(ctx mongo.SessionContext) error {
		if couponDoc != nil {
			if couponDoc.OneTime {
				res, err := s.c("coupon_codes").UpdateOne(ctx,
					bson.M{"_id": couponDoc.ID, "status": model.CouponIssued},
					bson.M{"$set": bson.M{"status": model.CouponReserved, "reservedOrderId": order.ID}},
				)
				if err != nil {
					return err
				}
				if res.ModifiedCount == 0 {
					return E(409, "This coupon has already been used.")
				}
			} else {
				filter := bson.M{"_id": couponDoc.ID, "status": model.CouponIssued}
				if couponDoc.MaxUses > 0 {
					filter["usedCount"] = bson.M{"$lt": couponDoc.MaxUses}
				}
				res, err := s.c("coupon_codes").UpdateOne(ctx, filter, bson.M{"$inc": bson.M{"usedCount": 1}})
				if err != nil {
					return err
				}
				if res.ModifiedCount == 0 {
					return E(409, "This promo code has reached its usage limit.")
				}
				if !couponDoc.CouponID.IsZero() {
					_, _ = s.c("coupons").UpdateByID(ctx, couponDoc.CouponID, bson.M{"$inc": bson.M{"usedCount": 1}})
				}
			}
		}
		_, err := s.c("orders").InsertOne(ctx, order)
		return err
	})
	if err != nil {
		s.restoreOrderStock(ctx, rest.ID, lines)
		return StaffOrderResult{}, err
	}

	if hasTable && initStatus == model.OrderNew {
		_, _ = s.c("tables").UpdateByID(ctx, table.ID, bson.M{"$set": bson.M{"status": "occupied"}})
	}

	// Direct Paystack Mobile Money USSD prompt to the guest's phone.
	if payAction == "momo_prompt" {
		momoRes, merr := s.StartOrderMoMoPrompt(ctx, actor, order.ID, MoMoPromptInput{
			Phone:           in.MoMoPhone,
			Provider:        in.MoMoProvider,
			Email:           guestEmail,
			AutoSendReceipt: in.AutoSendReceipt,
		})
		if merr != nil {
			// Roll back the awaiting_payment order & stock so the cashier can fix the number and retry cleanly.
			_, _ = s.cancelOrder(ctx, order)
			return StaffOrderResult{}, merr
		}
		return StaffOrderResult{
			Order:      momoRes.Order,
			Receipt:    momoRes.Receipt,
			Reference:  momoRes.Reference,
			MoMoPrompt: &momoRes,
		}, nil
	}

	// Settle immediately when paid at POS counter.
	if payAction == "paid_cash" || payAction == "paid_card" || payAction == "paid_momo" {
		method := "cash"
		if payAction == "paid_card" {
			method = "card"
		} else if payAction == "paid_momo" {
			method = "mobile_money"
		}
		ref := "pos_" + order.ID.Hex()
		_, _ = s.c("payments").InsertOne(ctx, model.Payment{
			ID: primitive.NewObjectID(), RestaurantID: order.RestaurantID, OrderID: order.ID,
			Reference: ref, Provider: "pos", Method: method, Amount: order.Total,
			Status: model.PayPending, CreatedAt: now,
		})
		paidOrder, rec, err := s.ConfirmReference(ctx, ref, method)
		if err != nil {
			return StaffOrderResult{}, err
		}
		return StaffOrderResult{Order: paidOrder, Receipt: rec}, nil
	}

	// Generate a live Paystack payment link (great for phone orders!).
	if payAction == "paystack_link" {
		feeBps := model.PlanSpecFor(rest.Plan).OnlineFeeBps
		fee := ComputePlatformFee(order.Total, order.Total, order.Tip, feeBps)
		ref := "nibbl_" + primitive.NewObjectID().Hex()
		_, err := s.c("payments").InsertOne(ctx, model.Payment{
			ID: primitive.NewObjectID(), RestaurantID: order.RestaurantID, OrderID: order.ID,
			Reference: ref, Provider: "paystack", Method: "card", Amount: order.Total,
			PlatformFee: fee, Status: model.PayPending, CreatedAt: now,
		})
		if err != nil {
			return StaffOrderResult{}, err
		}
		if s.Pay == nil || s.Pay.Mock() {
			url := fmt.Sprintf("%s/pay/mock?reference=%s&channel=card", s.Cfg.AppBaseURL, ref)
			return StaffOrderResult{Order: order, AuthorizationURL: url, Reference: ref}, nil
		}
		email := guestEmail
		if email == "" || !paystackEmailOK(email) {
			email = "guest@nibbl.menu"
		}
		subaccount := ""
		if code := strings.TrimSpace(rest.PaystackSubaccountCode); code != "" && !strings.HasPrefix(code, "ACCT_mock_") {
			subaccount = code
		}
		callback := fmt.Sprintf("%s/pay/return?reference=%s&order=%s", s.Cfg.AppBaseURL, ref, order.ID.Hex())
		if hasTable {
			callback += "&token=" + table.Token
		}
		authURL, err := s.Pay.Initialize(ctx, pay.InitInput{
			Email:             email,
			Amount:            order.Total,
			Currency:          rest.Currency,
			Reference:         ref,
			CallbackURL:       callback,
			Channels:          []string{"card", "mobile_money"},
			Subaccount:        subaccount,
			TransactionCharge: fee,
			Metadata: map[string]any{
				"restaurantId":   order.RestaurantID.Hex(),
				"restaurantName": rest.Name,
				"orderId":        order.ID.Hex(),
				"orderNumber":    order.Number,
				"tableLabel":     order.TableLabel,
				"channel":        order.Channel,
			},
		})
		if err != nil {
			return StaffOrderResult{}, E(502, "Couldn't create a Paystack link right now. You can save it as Pay later instead.")
		}
		return StaffOrderResult{Order: order, AuthorizationURL: authURL, Reference: ref}, nil
	}

	s.emit(order.RestaurantID, order.TableID, "orders.changed", order)
	order.Normalize()
	return StaffOrderResult{Order: order}, nil
}

// SortFloorTables sorts tables naturally by label when floor coordinates are unset.
func SortFloorTables(tables []FloorTable) {
	sort.Slice(tables, func(i, j int) bool {
		return tables[i].Table.CreatedAt.Before(tables[j].Table.CreatedAt)
	})
}
