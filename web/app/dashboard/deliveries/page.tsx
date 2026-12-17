"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import { Alert, Badge, Button, EmptyState, Select, SkeletonRows, useToast } from "@/components/ui";
import { IconBike, IconPin } from "@/components/ui/icons";
import { API, money } from "@/lib/format";
import { directionsUrl, km } from "@/lib/geo";
import { useAccess } from "@/lib/rbac";

type Delivery = {
  id: string;
  number: string;
  status: string;
  guestName: string;
  total: number;
  lines: { id: string; name: string; qty: number }[];
  fulfilment: {
    readyBy: string;
    scheduledFor?: string;
    phone: string;
    address?: string;
    landmark?: string;
    location?: { lat: number; lng: number };
    distanceKm?: number;
    deliveryFee?: number;
    notes?: string;
    riderId?: string;
    riderName?: string;
    outAt?: string;
    completedAt?: string;
  };
};
type Rider = { id: string; name: string; active: number };

const time = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";

const SECTIONS: { title: string; statuses: string[]; empty: string }[] = [
  { title: "Ready to go", statuses: ["ready"], empty: "Nothing waiting for a rider." },
  { title: "On the way", statuses: ["out_for_delivery"], empty: "No deliveries out right now." },
  {
    title: "In the kitchen",
    statuses: ["new", "preparing"],
    empty: "Nothing cooking for delivery.",
  },
  { title: "Delivered today", statuses: ["served"], empty: "No deliveries finished yet." },
];

export default function DeliveriesPage() {
  const toast = useToast();
  const currency = useCurrency();
  const { can } = useAccess();
  const dispatch = can("deliveries.dispatch");
  const [rows, setRows] = useState<Delivery[] | null>(null);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      setRows(await staffApi<Delivery[]>("/api/deliveries"));
      setErr("");
    } catch (e) {
      setErr(errText(e));
    }
  }, []);

  useEffect(() => {
    void load();
    if (dispatch)
      staffApi<Rider[]>("/api/riders")
        .then(setRiders)
        .catch(() => setRiders([]));
    const ws = new WebSocket(
      `${API.replace("http", "ws")}/api/ws?token=${localStorage.getItem("nibbl.staff.token") || ""}`
    );
    ws.onmessage = () => void load();
    const poll = setInterval(() => void load(), 15000);
    return () => {
      ws.close();
      clearInterval(poll);
    };
  }, [load, dispatch]);

  async function act(d: Delivery, path: string, done: string, body?: object) {
    setBusy(d.id + path);
    try {
      await staffApi(`/api/orders/${d.id}/${path}`, {
        method: "POST",
        body: JSON.stringify(body || {}),
      });
      toast.success(done);
      await load();
      if (dispatch)
        staffApi<Rider[]>("/api/riders")
          .then(setRiders)
          .catch(() => undefined);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy("");
    }
  }

  const grouped = useMemo(
    () =>
      SECTIONS.map((s) => ({
        ...s,
        items: (rows || []).filter((r) => s.statuses.includes(r.status)),
      })),
    [rows]
  );

  return (
    <>
      <PageHeader
        title="Deliveries"
        description={
          dispatch
            ? "Assign riders and follow every delivery. Riders see the ones assigned to them."
            : "Your deliveries, and ready ones nobody has taken yet."
        }
      />
      {err ? (
        <Alert tone="error" className="mb-5">
          {err}
        </Alert>
      ) : null}
      {rows === null ? (
        <SkeletonRows rows={3} height={140} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<IconBike size={26} />} title="No deliveries yet">
          Delivery orders from your online ordering page appear here once they&apos;re paid.
        </EmptyState>
      ) : (
        grouped.map((g) =>
          g.items.length || g.statuses.includes("ready") ? (
            <section key={g.title} className="mb-8" aria-label={g.title}>
              <h2 className="dash-section-title mb-3">
                {g.title} {g.items.length ? <Badge>{g.items.length}</Badge> : null}
              </h2>
              {g.items.length === 0 ? (
                <p className="text-[14px] text-slate">{g.empty}</p>
              ) : (
                <ul className="grid gap-3 lg:grid-cols-2">
                  {g.items.map((d) => {
                    const f = d.fulfilment;
                    return (
                      <li key={d.id} className="u-surface grid gap-3 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[15px] font-semibold">{d.number}</span>
                          <span className="text-[13px] text-slate">
                            {d.status === "served"
                              ? `Delivered ${time(f.completedAt)}`
                              : f.scheduledFor
                                ? `For ${time(f.scheduledFor)}`
                                : `Due ${time(f.readyBy)}`}
                          </span>
                        </div>
                        <div>
                          <p className="font-semibold">
                            {d.guestName}{" "}
                            <a
                              className="font-normal text-scan hover:underline"
                              href={`tel:${f.phone}`}
                            >
                              {f.phone}
                            </a>
                          </p>
                          <p className="text-[15px]">{f.address}</p>
                          {f.landmark ? (
                            <p className="text-[14px] text-slate">{f.landmark}</p>
                          ) : null}
                          {f.notes ? (
                            <p className="mt-1 text-[13px] text-slate">Note: {f.notes}</p>
                          ) : null}
                        </div>
                        <p className="text-[13px] text-slate">
                          {d.lines.reduce((n, l) => n + l.qty, 0)} items ·{" "}
                          {money(d.total, currency)}
                          {f.distanceKm ? ` · ${km(f.distanceKm)}` : ""}
                          {f.riderName ? ` · Rider: ${f.riderName}` : " · No rider yet"}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {f.location ? (
                            <a
                              className="u-btn u-btn-soft u-btn-sm"
                              href={directionsUrl(f.location)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <IconPin size={16} />
                              <span>Directions</span>
                            </a>
                          ) : null}
                          {dispatch && ["new", "preparing", "ready"].includes(d.status) ? (
                            <div className="min-w-[180px] flex-1">
                              <Select
                                size="sm"
                                aria-label={`Rider for ${d.number}`}
                                value={f.riderId || ""}
                                placeholder="Assign a rider"
                                sheetTitle="Rider"
                                onChange={(riderId) =>
                                  act(d, "assign", riderId ? "Rider assigned." : "Rider removed.", {
                                    riderId,
                                  })
                                }
                                options={[
                                  { value: "", label: "No rider" },
                                  ...riders.map((r) => ({
                                    value: r.id,
                                    label: r.name,
                                    description: r.active ? `${r.active} active` : "Free",
                                  })),
                                ]}
                              />
                            </div>
                          ) : null}
                          {d.status === "ready" && can("deliveries.deliver") ? (
                            <Button
                              size="sm"
                              loading={busy === d.id + "pickup"}
                              onClick={() =>
                                act(
                                  d,
                                  "pickup",
                                  `${d.number} is on its way. The customer has been told.`
                                )
                              }
                            >
                              Picked up
                            </Button>
                          ) : null}
                          {d.status === "out_for_delivery" && can("deliveries.deliver") ? (
                            <Button
                              size="sm"
                              loading={busy === d.id + "delivered"}
                              onClick={() => act(d, "delivered", `${d.number} delivered.`)}
                            >
                              Delivered
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ) : null
        )
      )}
    </>
  );
}
