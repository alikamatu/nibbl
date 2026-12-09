"use client";

import { Button, Switch } from "@/components/ui";
import { DAY_NAMES, DAY_SHORT, type DayHours } from "@/lib/profile";

export function HoursEditor({
  value,
  onChange,
}: {
  value: DayHours[];
  onChange: (next: DayHours[]) => void;
}) {
  function setDay(day: number, patch: Partial<DayHours>) {
    onChange(
      value.map((d) => {
        if (d.day !== day) return d;
        const merged = { ...d, ...patch };
        if (merged.closed) return { day, closed: true };
        return {
          day,
          closed: false,
          open: merged.open || "09:00",
          close: merged.close || "22:00",
        };
      })
    );
  }

  function copyMonday(days: number[]) {
    const mon = value.find((d) => d.day === 0);
    if (!mon) return;
    onChange(
      value.map((d) =>
        days.includes(d.day)
          ? mon.closed
            ? { day: d.day, closed: true }
            : { day: d.day, closed: false, open: mon.open || "09:00", close: mon.close || "22:00" }
          : d
      )
    );
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="soft" size="sm" onClick={() => copyMonday([0, 1, 2, 3, 4])}>
          Copy Mon to weekdays
        </Button>
        <Button
          type="button"
          variant="soft"
          size="sm"
          onClick={() => copyMonday([0, 1, 2, 3, 4, 5, 6])}
        >
          Copy Mon to all days
        </Button>
      </div>

      <div className="overflow-hidden rounded-[22px] bg-white shadow-[var(--ui-shadow-1)]">
        {value.map((d, idx) => (
          <div
            key={d.day}
            className={`grid gap-2.5 px-4 py-3 sm:grid-cols-[120px_auto_1fr] sm:items-center ${
              idx > 0 ? "border-t border-[rgba(11,31,51,0.06)]" : ""
            }`}
          >
            <div className="flex items-center justify-between gap-3 sm:contents">
              <span className="text-[15px] font-semibold">
                <span className="sm:hidden">{DAY_NAMES[d.day]}</span>
                <span className="hidden sm:inline">{DAY_SHORT[d.day]}</span>
              </span>
              <Switch
                label={
                  <span className="text-[13px] font-medium text-slate">
                    {d.closed ? "Closed" : "Open"}
                  </span>
                }
                aria-label={`${DAY_NAMES[d.day]} open`}
                checked={!d.closed}
                onChange={(open) => setDay(d.day, { closed: !open })}
              />
            </div>

            {d.closed ? (
              <p className="text-[14px] text-slate sm:text-right">Closed all day</p>
            ) : (
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:justify-end">
                <input
                  type="time"
                  aria-label={`${DAY_NAMES[d.day]} opening time`}
                  value={d.open || "09:00"}
                  onChange={(e) => setDay(d.day, { open: e.target.value })}
                  className="h-10 w-full rounded-[12px] bg-[rgba(11,31,51,0.045)] px-3 font-mono text-[15px] text-midnight outline-none focus:bg-white focus:shadow-[var(--ui-ring)]"
                />
                <span className="text-sm text-slate">to</span>
                <input
                  type="time"
                  aria-label={`${DAY_NAMES[d.day]} closing time`}
                  value={d.close || "22:00"}
                  onChange={(e) => setDay(d.day, { close: e.target.value })}
                  className="h-10 w-full rounded-[12px] bg-[rgba(11,31,51,0.045)] px-3 font-mono text-[15px] text-midnight outline-none focus:bg-white focus:shadow-[var(--ui-ring)]"
                />
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="u-hint">
        Closing earlier than opening (e.g. 18:00 to 02:00) means you close after midnight.
      </p>
    </div>
  );
}
