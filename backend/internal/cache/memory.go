package cache

import (
	"context"
	"sync"
	"time"
)

const maxMemoryEntries = 10_000

type memWindow struct {
	start time.Time
	count int
}

type memEntry struct {
	val       []byte
	expiresAt time.Time
}

// Memory is a thread-safe in-memory Store for single-instance deployments, tests,
// and fail-open local rate limiting if Redis is momentarily unreachable.
type Memory struct {
	prefix string
	Now    func() time.Time

	rlMu    sync.Mutex
	hits    map[string]*memWindow
	rlSweep time.Time

	kvMu    sync.RWMutex
	entries map[string]memEntry
	kvSweep time.Time
}

// NewMemory creates an empty in-memory Store.
func NewMemory(prefix string) *Memory {
	return &Memory{
		prefix:  cleanPrefix(prefix),
		Now:     time.Now,
		hits:    make(map[string]*memWindow),
		entries: make(map[string]memEntry),
	}
}

func (m *Memory) Driver() string { return "memory" }

func (m *Memory) Close() error { return nil }

func (m *Memory) now() time.Time {
	if m.Now != nil {
		return m.Now()
	}
	return time.Now()
}

func (m *Memory) fullKey(k string) string { return m.prefix + ":" + k }

func (m *Memory) Allow(_ context.Context, key string, limit int, window time.Duration) (bool, time.Duration, error) {
	if limit <= 0 || window <= 0 {
		return true, 0, nil
	}
	fk := m.fullKey("rl:" + key)
	now := m.now()

	m.rlMu.Lock()
	defer m.rlMu.Unlock()

	if now.Sub(m.rlSweep) > window {
		for k, w := range m.hits {
			if now.Sub(w.start) >= window {
				delete(m.hits, k)
			}
		}
		m.rlSweep = now
	}

	w, ok := m.hits[fk]
	if !ok || now.Sub(w.start) >= window {
		m.hits[fk] = &memWindow{start: now, count: 1}
		return true, 0, nil
	}
	if w.count >= limit {
		wait := window - now.Sub(w.start)
		if wait < 0 {
			wait = 0
		}
		return false, wait, nil
	}
	w.count++
	return true, 0, nil
}

func (m *Memory) Get(_ context.Context, key string) ([]byte, bool, error) {
	fk := m.fullKey(key)
	now := m.now()

	m.kvMu.RLock()
	e, ok := m.entries[fk]
	m.kvMu.RUnlock()
	if !ok {
		return nil, false, nil
	}
	if !e.expiresAt.IsZero() && !now.Before(e.expiresAt) {
		m.kvMu.Lock()
		delete(m.entries, fk)
		m.kvMu.Unlock()
		return nil, false, nil
	}
	cp := make([]byte, len(e.val))
	copy(cp, e.val)
	return cp, true, nil
}

func (m *Memory) Set(_ context.Context, key string, val []byte, ttl time.Duration) error {
	if ttl <= 0 {
		return nil
	}
	fk := m.fullKey(key)
	now := m.now()
	cp := make([]byte, len(val))
	copy(cp, val)

	m.kvMu.Lock()
	defer m.kvMu.Unlock()

	if now.Sub(m.kvSweep) > time.Minute || len(m.entries) >= maxMemoryEntries {
		for k, e := range m.entries {
			if !e.expiresAt.IsZero() && !now.Before(e.expiresAt) {
				delete(m.entries, k)
			}
		}
		m.kvSweep = now
		// If still at cap after sweeping expired entries, drop an arbitrary subset
		// so memory stays bounded under heavy churn.
		if len(m.entries) >= maxMemoryEntries {
			drop := len(m.entries) - maxMemoryEntries + 1
			for k := range m.entries {
				delete(m.entries, k)
				drop--
				if drop <= 0 {
					break
				}
			}
		}
	}
	m.entries[fk] = memEntry{val: cp, expiresAt: now.Add(ttl)}
	return nil
}

func (m *Memory) Delete(_ context.Context, keys ...string) error {
	if len(keys) == 0 {
		return nil
	}
	m.kvMu.Lock()
	for _, k := range keys {
		delete(m.entries, m.fullKey(k))
	}
	m.kvMu.Unlock()
	return nil
}
