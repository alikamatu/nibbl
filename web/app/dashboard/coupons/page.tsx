"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PeriodBranchBar, usePeriodBranch } from "@/components/dash/PeriodBranchBar";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  SkeletonRows,
  useConfirm,
  useToast,
  type BadgeTone,
} from "@/components/ui";
import {
  IconCheck,
  IconEdit,
  IconPlus,
  IconSearch,
  IconSend,
  IconTicket,
} from "@/components/ui/icons";
import { AutoRewardsPanel } from "@/components/coupons/AutoRewardsPanel";
import { IssueCodeSheet } from "@/components/coupons/IssueCodeSheet";
import { OfferSheet } from "@/components/coupons/OfferSheet";
import {
  effectiveCodeStatus,
  isZeroIsoDate,
  shareLinkFor,
  sourceLabel,
  type CouponCode,
  type CouponOffer,
  type CouponOverview,
} from "@/components/coupons/types";
import { money } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type CodeFilter = "all" | "active" | "redeemed" | "expired" | "revoked";

function formatShortExpiry(iso?: string): string {
  if (isZeroIsoDate(iso) || !iso) return "No expiry";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "No expiry";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function statusBadgeTone(status: ReturnType<typeof effectiveCodeStatus>): BadgeTone {
  switch (status) {
    case "redeemed":
      return "green";
    case "active":
      return "blue";
    case "revoked":
      return "red";
    case "expired":
      return "neutral";
  }
}

export default function CouponsPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAccess();
  const fallbackCurrency = useCurrency();
  const periodFilter = usePeriodBranch({ defaultPreset: "all" });

  const [data, setData] = useState<CouponOverview | null>(null);
  const [offerSheetOpen, setOfferSheetOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<CouponOffer | null>(null);
  const [issuingOffer, setIssuingOffer] = useState<CouponOffer | null>(null);
  const [busyId, setBusyId] = useState("");
  const [copiedKey, setCopiedKey] = useState("");

  const [filter, setFilter] = useState<CodeFilter>("all");
  const [query, setQuery] = useState("");

  const queryRef = useRef("");
  queryRef.current = periodFilter.buildQuery();

  const load = useCallback(async () => {
    const res = await staffApi<CouponOverview>(`/api/coupons/overview${queryRef.current}`);
    setData(res);
  }, []);

  useEffect(() => {
    load().catch((e) => {
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodFilter.fromIso, periodFilter.toIso, periodFilter.branchId]);

  const currency = data?.currency || fallbackCurrency;

  async function copyText(text: string, key: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copied.`);
      setTimeout(() => setCopiedKey(""), 1600);
    } catch {
      toast.error("Couldn't copy to clipboard.");
    }
  }

  async function toggleOfferActive(offer: CouponOffer) {
    setBusyId(`toggle:${offer.id}`);
    try {
      await staffApi(`/api/coupons/${offer.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: offer.name,
          kind: offer.kind,
          value: offer.value,
          minSpend: offer.minSpend,
          maxDiscount: offer.maxDiscount,
          publicCode: offer.publicCode || "",
          maxUses: offer.maxUses || 0,
          perGuestLimit: offer.perGuestLimit || 0,
          expiresAt: isZeroIsoDate(offer.expiresAt) ? undefined : offer.expiresAt,
          oneTime: offer.oneTime,
          quietOnly: offer.quietOnly,
          active: !offer.active,
        }),
      });
      await load();
      toast.success(offer.active ? `${offer.name} paused.` : `${offer.name} is active again.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyId("");
    }
  }

  async function revokeCode(code: CouponCode) {
    const ok = await confirm({
      title: `Revoke ${code.code}?`,
      body: code.oneTime
        ? "Guests will no longer be able to redeem this code at checkout."
        : "This pauses the public promo code immediately so no further orders can use it.",
      confirm: "Revoke code",
      tone: "danger",
    });
    if (!ok) return;
    setBusyId(`revoke:${code.id}`);
    try {
      await staffApi(`/api/coupon-codes/${code.id}/revoke`, {
        method: "POST",
        body: "{}",
      });
      await load();
      toast.success(`${code.code} revoked.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyId("");
    }
  }

  const filteredCodes = useMemo(() => {
    const codes = data?.codes || [];
    const q = query.trim().toLowerCase();
    return codes.filter((c) => {
      const st = effectiveCodeStatus(c);
      if (filter !== "all" && st !== filter) return false;
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        (c.guestName || "").toLowerCase().includes(q) ||
        (c.offer || "").toLowerCase().includes(q) ||
        sourceLabel(c.source).toLowerCase().includes(q)
      );
    });
  }, [data?.codes, filter, query]);

  const filterCounts = useMemo(() => {
    const codes = data?.codes || [];
    const counts = { all: codes.length, active: 0, redeemed: 0, expired: 0, revoked: 0 };
    for (const c of codes) {
      counts[effectiveCodeStatus(c)]++;
    }
    return counts;
  }, [data?.codes]);

  return (
    <>
      <PageHeader
        title="Coupons & Rewards"
        description={`Automatic receipt rewards, shareable promo codes, and single-use guest offers. ${periodFilter.periodLabel} · ${periodFilter.activeBranchName}.`}
        actions={
          can("coupons.create") ? (
            <Button
              leading={<IconPlus size={18} />}
              onClick={() => {
                setEditingOffer(null);
                setOfferSheetOpen(true);
              }}
            >
              New offer
            </Button>
          ) : null
        }
      />

      <PeriodBranchBar state={periodFilter} allowAll className="mb-5" />

      {/* Performance Stats Strip */}
      {data ? (
        <section className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="u-surface rounded-[20px] p-5">
            <p className="label text-slate">Codes issued</p>
            <p className="mt-2 font-heading text-[28px] font-bold">{data.stats.issued}</p>
            <p className="mt-1 text-[13px] text-slate">
              {data.stats.active} active · {data.stats.totalUses} total uses
            </p>
          </div>
          <div className="u-surface rounded-[20px] p-5">
            <p className="label text-slate">Redemption rate</p>
            <p className="mt-2 font-heading text-[28px] font-bold">
              {data.stats.redemptionRate.toFixed(1)}%
            </p>
            <p className="mt-1 text-[13px] text-slate">
              {data.stats.redeemed} redeemed · {data.stats.expired} expired
            </p>
          </div>
          <div className="u-surface rounded-[20px] p-5">
            <p className="label text-slate">Discount given</p>
            <p className="mt-2 font-heading text-[28px] font-bold">
              {money(data.stats.totalDiscount, currency)}
            </p>
            <p className="mt-1 text-[13px] text-slate">Across paid coupon orders</p>
          </div>
          <div className="u-surface rounded-[20px] p-5">
            <p className="label text-slate">Revenue brought in</p>
            <p className="mt-2 font-heading text-[28px] font-bold text-scan">
              {money(data.stats.totalRevenue, currency)}
            </p>
            <p className="mt-1 text-[13px] text-slate">Paid orders using a coupon</p>
          </div>
        </section>
      ) : (
        <div className="mb-8">
          <SkeletonRows rows={2} />
        </div>
      )}

      {/* Section 1: Automatic Rewards & Quiet Hours */}
      {data ? (
        <div className="mb-10">
          <AutoRewardsPanel
            autoRewards={data.autoRewards}
            quietHours={data.quietHours}
            quietPhrase={data.quietPhrase}
            proAllowed={data.proAllowed}
            currency={currency}
            canUpdate={can("coupons.update")}
            onChanged={load}
          />
        </div>
      ) : null}

      {/* Section 2: Offers & Promo Codes */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="dash-section-title">Offers &amp; promo codes</h2>
          <p className="text-[13.5px] text-slate">
            Create shareable campaign codes like FRIDAY15 or single-use VIP offers.
          </p>
        </div>
      </div>

      {data === null ? (
        <SkeletonRows rows={2} />
      ) : data.offers.length === 0 ? (
        <EmptyState icon={<IconTicket size={26} />} title="No offers yet">
          Create a public promo code for your next campaign or a single-use VIP offer.
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {data.offers.map((offer) => {
            const isPromo = Boolean(offer.publicCode);
            const discountLabel =
              offer.kind === "percent"
                ? `${offer.value}% off`
                : `${money(offer.value, currency)} off`;
            return (
              <li
                key={offer.id}
                className="dash-row flex-col items-stretch gap-3 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <span
                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl font-heading text-[15px] font-bold ${
                      offer.active ? "bg-scan text-white" : "bg-[rgba(11,31,51,0.08)] text-slate"
                    }`}
                  >
                    {offer.kind === "percent" ? `${offer.value}%` : <IconTicket size={20} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-semibold">{offer.name}</p>
                      {isPromo ? (
                        <span className="rounded-lg bg-[rgba(11,31,51,0.07)] px-2 py-0.5 font-mono text-[12px] font-semibold tracking-wider text-midnight">
                          {offer.publicCode}
                        </span>
                      ) : (
                        <Badge tone="neutral">Single-use</Badge>
                      )}
                      {offer.quietOnly ? <Badge tone="lime">Quiet hours</Badge> : null}
                      {offer.active ? <Badge tone="green">Active</Badge> : <Badge>Paused</Badge>}
                    </div>
                    <p className="mt-0.5 text-[13px] text-slate">
                      {discountLabel}
                      {offer.kind === "percent" && offer.maxDiscount > 0
                        ? ` (up to ${money(offer.maxDiscount, currency)})`
                        : ""}
                      {offer.minSpend > 0 ? ` · min ${money(offer.minSpend, currency)}` : ""}
                      {isPromo
                        ? ` · ${offer.usedCount}${offer.maxUses ? ` / ${offer.maxUses}` : ""} used`
                        : ""}
                      {!isZeroIsoDate(offer.expiresAt)
                        ? ` · ends ${formatShortExpiry(offer.expiresAt)}`
                        : ""}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {isPromo && offer.publicCode ? (
                    <Button
                      variant="soft"
                      size="sm"
                      leading={
                        copiedKey === `offer:${offer.id}` ? <IconCheck size={15} /> : undefined
                      }
                      onClick={() =>
                        copyText(
                          shareLinkFor(offer.publicCode!),
                          `offer:${offer.id}`,
                          `${offer.publicCode} link`
                        )
                      }
                    >
                      {copiedKey === `offer:${offer.id}` ? "Copied" : "Copy link"}
                    </Button>
                  ) : null}
                  {can("coupons.issue") ? (
                    <Button
                      variant="white"
                      size="sm"
                      leading={<IconSend size={14} />}
                      onClick={() => setIssuingOffer(offer)}
                    >
                      Issue code
                    </Button>
                  ) : null}
                  {can("coupons.update") ? (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={busyId === `toggle:${offer.id}`}
                        onClick={() => toggleOfferActive(offer)}
                      >
                        {offer.active ? "Pause" : "Resume"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        leading={<IconEdit size={14} />}
                        onClick={() => {
                          setEditingOffer(offer);
                          setOfferSheetOpen(true);
                        }}
                      >
                        Edit
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Section 3: Issued Codes & Performance Ledger */}
      <div className="mt-10">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="dash-section-title">Issued codes</h2>
            <p className="text-[13.5px] text-slate">
              Track every automatic receipt code, promo campaign, and apology coupon.
            </p>
          </div>
          <div className="w-full sm:w-64">
            <Input
              start={<IconSearch size={16} />}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search code, guest, or offer…"
            />
          </div>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {(["all", "active", "redeemed", "expired", "revoked"] as CodeFilter[]).map((key) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold capitalize transition ${
                  active
                    ? "bg-midnight text-white"
                    : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.12)]"
                }`}
              >
                {key} ({filterCounts[key]})
              </button>
            );
          })}
        </div>

        {data === null ? (
          <SkeletonRows rows={3} />
        ) : filteredCodes.length === 0 ? (
          <p className="rounded-2xl bg-[rgba(11,31,51,0.03)] px-5 py-6 text-[14px] text-slate">
            {data.codes.length === 0
              ? "Codes appear here once guests earn a receipt coupon or you publish a promo."
              : "No codes match that filter."}
          </p>
        ) : (
          <ul className="u-surface dash-list overflow-hidden">
            {filteredCodes.map((c) => {
              const st = effectiveCodeStatus(c);
              const totalDisc = c.totalDiscount || c.discount || 0;
              const totalRev = c.totalRevenue || c.orderTotal || 0;
              return (
                <li
                  key={c.id}
                  className="dash-row flex-col items-stretch gap-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-[rgba(11,31,51,0.06)] px-2.5 py-0.5 font-mono text-[13px] font-semibold tracking-wider text-midnight">
                        {c.code}
                      </span>
                      <span className="font-semibold">{c.offer}</span>
                      <Badge tone={statusBadgeTone(st)}>
                        <span className="capitalize">{st}</span>
                      </Badge>
                      <Badge tone="neutral">{sourceLabel(c.source)}</Badge>
                    </div>
                    <p className="mt-1 text-[13px] text-slate">
                      {c.guestName ? `${c.guestName} · ` : ""}
                      {c.terms || "Standard terms"}
                      {!c.oneTime
                        ? ` · ${c.usedCount}${c.maxUses ? ` / ${c.maxUses}` : ""} uses`
                        : ""}
                      {!isZeroIsoDate(c.expiresAt)
                        ? ` · expires ${formatShortExpiry(c.expiresAt)}`
                        : ""}
                    </p>
                    {totalDisc > 0 || totalRev > 0 ? (
                      <p className="mt-0.5 text-[12.5px] font-medium text-midnight/80">
                        Discount given: {money(totalDisc, currency)}
                        {totalRev > 0 ? ` · Order revenue: ${money(totalRev, currency)}` : ""}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                    <Button
                      variant="soft"
                      size="sm"
                      leading={copiedKey === `code:${c.id}` ? <IconCheck size={14} /> : undefined}
                      onClick={() =>
                        copyText(shareLinkFor(c.code), `code:${c.id}`, `${c.code} link`)
                      }
                    >
                      {copiedKey === `code:${c.id}` ? "Copied" : "Copy link"}
                    </Button>
                    {can("coupons.update") && st === "active" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={busyId === `revoke:${c.id}`}
                        onClick={() => revokeCode(c)}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <OfferSheet
        open={offerSheetOpen}
        editing={editingOffer}
        currency={currency}
        proAllowed={data?.proAllowed ?? false}
        onClose={() => setOfferSheetOpen(false)}
        onSaved={load}
      />

      <IssueCodeSheet offer={issuingOffer} onClose={() => setIssuingOffer(null)} onIssued={load} />
    </>
  );
}
