package service

import (
	"sort"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
)

// openWindow is one stretch of opening hours, in the restaurant's time zone.
type openWindow struct{ start, end time.Time }

// hoursFor returns the hours and time zone that apply to a branch: its own
// if set, otherwise the restaurant's. No hours at all means always open.
func hoursFor(rest model.Restaurant, br model.Branch) ([]model.DayHours, *time.Location) {
	tz := rest.Timezone
	if strings.TrimSpace(br.Timezone) != "" {
		tz = br.Timezone
	}
	hours := rest.Hours
	if len(br.Hours) > 0 {
		hours = br.Hours
	}
	return hours, locOf(tz)
}

func parseClock(v string) (int, bool) {
	t, err := time.Parse("15:04", strings.TrimSpace(v))
	if err != nil {
		return 0, false
	}
	return t.Hour()*60 + t.Minute(), true
}

// windowsAround lists opening windows that touch the days from yesterday to
// days ahead, sorted. Day 0 in DayHours is Monday; a close earlier than the
// open runs past midnight.
func windowsAround(hours []model.DayHours, loc *time.Location, now time.Time, days int) []openWindow {
	byDay := map[int]model.DayHours{}
	for _, h := range hours {
		byDay[h.Day] = h
	}
	local := now.In(loc)
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	var out []openWindow
	for d := -1; d <= days; d++ {
		date := today.AddDate(0, 0, d)
		h, ok := byDay[(int(date.Weekday())+6)%7]
		if !ok || h.Closed {
			continue
		}
		open, ok1 := parseClock(h.Open)
		closeAt, ok2 := parseClock(h.Close)
		if !ok1 || !ok2 {
			continue
		}
		start := date.Add(time.Duration(open) * time.Minute)
		end := date.Add(time.Duration(closeAt) * time.Minute)
		if closeAt <= open {
			end = end.AddDate(0, 0, 1)
		}
		out = append(out, openWindow{start, end})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].start.Before(out[j].start) })
	return out
}

// OpenState says whether a branch is open, until when, and when it next opens.
type OpenState struct {
	AlwaysOpen bool       `json:"alwaysOpen"`
	Open       bool       `json:"open"`
	ClosesAt   *time.Time `json:"closesAt,omitempty"`
	OpensAt    *time.Time `json:"opensAt,omitempty"`
}

func openStateAt(rest model.Restaurant, br model.Branch, now time.Time) (OpenState, []openWindow) {
	hours, loc := hoursFor(rest, br)
	if len(hours) == 0 {
		return OpenState{AlwaysOpen: true, Open: true}, nil
	}
	wins := windowsAround(hours, loc, now, 7)
	var st OpenState
	for _, w := range wins {
		if !now.Before(w.start) && now.Before(w.end) {
			end := w.end
			st.Open, st.ClosesAt = true, &end
			break
		}
	}
	if !st.Open {
		for _, w := range wins {
			if w.start.After(now) {
				start := w.start
				st.OpensAt = &start
				break
			}
		}
	}
	return st, wins
}

// laterSlots are the times a customer can choose later today: every 15
// minutes from when the order could first be ready until closing.
func laterSlots(wins []openWindow, earliest, now time.Time, loc *time.Location) []time.Time {
	local := now.In(loc)
	endOfDay := time.Date(local.Year(), local.Month(), local.Day(), 23, 59, 0, 0, loc)
	first := earliest.Add(15 * time.Minute).Truncate(15 * time.Minute)
	var out []time.Time
	for t := first; !t.After(endOfDay) && len(out) < 64; t = t.Add(15 * time.Minute) {
		if len(wins) == 0 {
			out = append(out, t)
			continue
		}
		for _, w := range wins {
			if !t.Before(w.start) && !t.After(w.end) {
				out = append(out, t)
				break
			}
		}
	}
	return out
}
