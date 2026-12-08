package realtime

import (
	"context"
	"sync"
)

// Event is a small message pushed to guest tables and the restaurant board.
type Event struct {
	Type         string `json:"type"`
	RestaurantID string `json:"restaurantId,omitempty"`
	TableID      string `json:"tableId,omitempty"`
	Data         any    `json:"data,omitempty"`
}

type sub struct {
	restaurantID string
	tableID      string
	ch           chan Event
}

// Hub is the in-process fan-out used when the API runs as one process.
type Hub struct {
	mu   sync.Mutex
	subs map[int]sub
	next int
}

func New() *Hub {
	return &Hub{subs: map[int]sub{}}
}

// Subscribe returns a channel of events for a restaurant. An empty tableID
// receives every table (staff). A tableID receives only that table (a guest).
func (h *Hub) Subscribe(restaurantID, tableID string) (<-chan Event, func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	id := h.next
	h.next++
	ch := make(chan Event, 32)
	h.subs[id] = sub{restaurantID: restaurantID, tableID: tableID, ch: ch}
	return ch, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if s, ok := h.subs[id]; ok {
			delete(h.subs, id)
			close(s.ch)
		}
	}
}

func (h *Hub) Publish(restaurantID, tableID string, ev Event) {
	if h == nil {
		return
	}
	ev.RestaurantID = restaurantID
	ev.TableID = tableID
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, s := range h.subs {
		if s.restaurantID != restaurantID {
			continue
		}
		if s.tableID != "" && tableID != "" && s.tableID != tableID {
			continue
		}
		select {
		case s.ch <- ev:
		default:
		}
	}
}

// Wait blocks until an event arrives or the context ends. Used by tests.
func Wait(ctx context.Context, ch <-chan Event) (Event, error) {
	select {
	case <-ctx.Done():
		return Event{}, ctx.Err()
	case ev, ok := <-ch:
		if !ok {
			return Event{}, context.Canceled
		}
		return ev, nil
	}
}
