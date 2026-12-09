"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { errText, staffApi, useStaff } from "@/components/dash/Shell";
import { Badge, Button, Sheet, useToast } from "@/components/ui";
import { IconArrowRight, IconCheck, IconChevronRight } from "@/components/ui/icons";
import {
  ONBOARDING_STEPS,
  onboardingProgress,
  syncCachedRestaurant,
  type RestaurantProfile,
} from "@/lib/profile";

const R = 25;
const CIRCUMFERENCE = 2 * Math.PI * R;

export function SetupCard() {
  const staff = useStaff();
  const toast = useToast();
  const [rest, setRest] = useState<RestaurantProfile | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const isOwner = staff?.staff.role === "owner";

  useEffect(() => {
    if (!isOwner) return;
    let alive = true;
    staffApi<{ restaurant: RestaurantProfile }>("/api/me")
      .then((me) => {
        if (!alive) return;
        setRest(me.restaurant);
        syncCachedRestaurant(me.restaurant);
      })
      .catch(() => {
        /* non-blocking on dashboard */
      });
    return () => {
      alive = false;
    };
  }, [isOwner]);

  if (!isOwner || !rest) return null;

  const prog = onboardingProgress(rest.onboarding);
  if (prog.completed) return null;

  const offset = CIRCUMFERENCE * (1 - prog.percent / 100);

  async function markComplete() {
    setBusy(true);
    try {
      const updated = await staffApi<RestaurantProfile>("/api/onboarding/finish", {
        method: "PUT",
        body: JSON.stringify({}),
      });
      setRest(updated);
      syncCachedRestaurant(updated);
      setOpen(false);
      toast.success("Setup marked complete. You can edit any detail in Settings.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section
        aria-label="Finish setting up your restaurant"
        className="mb-6 flex flex-col gap-4 rounded-[26px] bg-midnight p-5 text-white shadow-[var(--ui-shadow-2)] sm:flex-row sm:items-center sm:justify-between sm:p-6"
      >
        <div className="flex items-center gap-4">
          <div className="relative grid h-[64px] w-[64px] shrink-0 place-items-center">
            <svg viewBox="0 0 64 64" className="h-[64px] w-[64px] -rotate-90" aria-hidden="true">
              <circle
                cx="32"
                cy="32"
                r={R}
                fill="none"
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="5.5"
              />
              <circle
                cx="32"
                cy="32"
                r={R}
                fill="none"
                stroke="#C8F34D"
                strokeWidth="5.5"
                strokeLinecap="round"
                strokeDasharray={CIRCUMFERENCE}
                strokeDashoffset={offset}
                style={{ transition: "stroke-dashoffset 0.6s cubic-bezier(0.16, 1, 0.3, 1)" }}
              />
            </svg>
            <span className="absolute font-mono text-[13px] font-bold tracking-tight text-white">
              {prog.done}/{prog.total}
            </span>
          </div>

          <div className="min-w-0">
            <p className="label text-lime">Finish setting up</p>
            <h2 className="mt-1 font-heading text-[20px] font-bold leading-snug tracking-tight sm:text-[22px]">
              Next up: {prog.next.shortTitle}
            </h2>
            <p className="mt-0.5 text-[14px] text-white/70">
              {prog.done === 0
                ? "Add your logo, hours, tables and first dishes so guests can scan."
                : `${prog.total - prog.done} ${prog.total - prog.done === 1 ? "step" : "steps"} left — ${prog.percent}% complete.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="!text-white/80 hover:!bg-white/10 hover:!text-white"
            onClick={() => setOpen(true)}
          >
            All steps
          </Button>
          <Link
            href={`/onboarding?step=${prog.next.key}`}
            className="u-btn u-btn-lime u-btn-md flex-1 sm:flex-initial"
          >
            <span>Continue setup</span>
            <IconArrowRight size={17} />
          </Link>
        </div>
      </section>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Finish setting up"
        description={`${prog.done} of ${prog.total} steps completed. Jump straight to any step.`}
      >
        <div className="grid gap-4 pb-2">
          <ul className="dash-menu">
            {ONBOARDING_STEPS.map((s) => {
              const status = prog.steps[s.key];
              const isDone = status === "done";
              const isSkipped = status === "skipped";
              return (
                <li key={s.key}>
                  <Link
                    href={`/onboarding?step=${s.key}`}
                    onClick={() => setOpen(false)}
                    className="dash-menu-row"
                  >
                    <span
                      className={`dash-menu-icon ${
                        isDone ? "!bg-[#148a4b] !text-white !shadow-none" : ""
                      }`}
                    >
                      {isDone ? (
                        <IconCheck size={16} strokeWidth={2.4} />
                      ) : (
                        <span className="font-mono text-xs font-bold text-slate">
                          {ONBOARDING_STEPS.findIndex((x) => x.key === s.key) + 1}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{s.title}</span>
                    {isDone ? (
                      <Badge tone="green">Done</Badge>
                    ) : isSkipped ? (
                      <Badge tone="amber">Skipped</Badge>
                    ) : null}
                    <IconChevronRight size={17} className="shrink-0 text-slate/60" />
                  </Link>
                </li>
              );
            })}
          </ul>
          <Button type="button" variant="soft" block loading={busy} onClick={markComplete}>
            Dismiss setup card
          </Button>
        </div>
      </Sheet>
    </>
  );
}
