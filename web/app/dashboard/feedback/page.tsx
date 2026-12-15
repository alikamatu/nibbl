"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shareLinkFor, type IssueCodeResult } from "@/components/coupons/types";
import { PeriodBranchBar, usePeriodBranch } from "@/components/dash/PeriodBranchBar";
import { PageHeader, errText, staffApi, useCurrency } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Segmented,
  Sheet,
  SkeletonRows,
  Textarea,
  useToast,
} from "@/components/ui";
import {
  IconChat,
  IconCheck,
  IconEdit,
  IconSend,
  IconStar,
  IconTicket,
} from "@/components/ui/icons";
import { FEEDBACK_TAGS, feedbackTagLabel } from "@/lib/feedback";
import { when } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type Note = {
  id: string;
  orderNumber?: string;
  tableLabel: string;
  guestName: string;
  guestProfileId?: string;
  rating: number;
  tags?: string[];
  comment: string;
  private: boolean;
  status: string;
  staffNote?: string;
  recoveryCouponCode?: string;
  createdAt?: string;
};

export default function FeedbackPage() {
  const toast = useToast();
  const { can } = useAccess();
  const currency = useCurrency();
  const periodFilter = usePeriodBranch({ defaultPreset: "all" });

  const [rows, setRows] = useState<Note[] | null>(null);
  const [filter, setFilter] = useState<"all" | "private" | "kind">("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [busyId, setBusyId] = useState("");
  const [copiedCode, setCopiedCode] = useState("");

  // Service-recovery coupon sheet state
  const [recovering, setRecovering] = useState<Note | null>(null);
  const [kind, setKind] = useState<"percent" | "fixed">("percent");
  const [value, setValue] = useState("15");
  const [maxDiscount, setMaxDiscount] = useState("");
  const [expiresDays, setExpiresDays] = useState("30");
  const [channel, setChannel] = useState<"auto" | "whatsapp" | "sms" | "email" | "none">("auto");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<IssueCodeResult | null>(null);

  // Staff internal resolution note sheet state
  const [noting, setNoting] = useState<Note | null>(null);
  const [staffNoteDraft, setStaffNoteDraft] = useState("");
  const [markHandledOnSave, setMarkHandledOnSave] = useState(true);

  const queryRef = useRef("");
  queryRef.current = periodFilter.buildQuery();

  const load = useCallback(async () => {
    const list = await staffApi<Note[]>(`/api/feedback${queryRef.current}`);
    setRows(list || []);
  }, []);

  useEffect(() => {
    load().catch((e) => {
      setRows([]);
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodFilter.fromIso, periodFilter.toIso, periodFilter.branchId]);

  useEffect(() => {
    // Live updates when a guest submits feedback over WebSocket (dispatched by LiveAlertCenter).
    const onLive = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: string }>).detail;
      if (detail?.type === "feedback.created") {
        void load();
      }
    };
    window.addEventListener("nibbl:live", onLive);
    const poll = window.setInterval(() => void load().catch(() => {}), 10_000);
    return () => {
      window.removeEventListener("nibbl:live", onLive);
      window.clearInterval(poll);
    };
  }, [load]);

  function openRecovery(n: Note) {
    setRecovering(n);
    setKind("percent");
    setValue("15");
    setMaxDiscount("");
    setExpiresDays("30");
    setChannel("auto");
    setPhone("");
    setEmail("");
    setNote(
      "We're really sorry your last visit didn't meet our standard. Please accept this offer on your next visit — we'd love to make it right."
    );
    setResult(null);
  }

  function openStaffNote(n: Note) {
    setNoting(n);
    setStaffNoteDraft(n.staffNote || "");
    setMarkHandledOnSave(true);
  }

  async function saveStaffNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noting) return;
    setBusyId(`note:${noting.id}`);
    try {
      await staffApi(`/api/feedback/${noting.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          staffNote: staffNoteDraft.trim(),
          status: markHandledOnSave ? "seen" : noting.status,
        }),
      });
      await load();
      setNoting(null);
      toast.success("Resolution note saved.");
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusyId("");
    }
  }

  async function markSeen(n: Note) {
    setBusyId(`seen:${n.id}`);
    try {
      await staffApi(`/api/feedback/${n.id}/seen`, { method: "POST", body: "{}" });
      await load();
      toast.success("Marked as seen.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyId("");
    }
  }

  async function submitRecovery(e: React.FormEvent) {
    e.preventDefault();
    if (!recovering) return;
    const numVal = Number(value.replace(",", "."));
    const capVal = maxDiscount ? Number(maxDiscount.replace(",", ".")) : 0;
    const daysVal = Math.round(Number(expiresDays || "30"));
    if (!Number.isFinite(numVal) || numVal <= 0) {
      toast.error("Enter a discount above zero.");
      return;
    }
    if (kind === "percent" && numVal > 100) {
      toast.error("Percentage cannot exceed 100%.");
      return;
    }
    setBusyId("recover");
    try {
      const res = await staffApi<IssueCodeResult>(`/api/feedback/${recovering.id}/recover`, {
        method: "POST",
        body: JSON.stringify({
          kind,
          value: kind === "percent" ? Math.round(numVal) : Math.round(numVal * 100),
          maxDiscount: kind === "percent" && capVal > 0 ? Math.round(capVal * 100) : 0,
          expiresDays: Number.isFinite(daysVal) && daysVal > 0 ? daysVal : 30,
          channel: channel === "auto" ? "" : channel,
          phone: phone.trim(),
          email: email.trim(),
          note: note.trim(),
        }),
      });
      setResult(res);
      await load();
      if (res.delivered) {
        toast.success(`Apology coupon ${res.code.code} sent via ${res.channel?.toUpperCase()}.`);
      } else {
        toast.success(`Apology coupon ${res.code.code} created.`);
      }
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusyId("");
    }
  }

  async function copy(text: string, key: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(key);
      toast.success(`${label} copied.`);
      setTimeout(() => setCopiedCode(""), 1600);
    } catch {
      toast.error("Couldn't copy to clipboard.");
    }
  }

  const shown = useMemo(() => {
    return (rows || []).filter((n) => {
      if (filter === "private" && !n.private) return false;
      if (filter === "kind" && n.private) return false;
      if (tagFilter !== "all" && !(n.tags || []).includes(tagFilter)) return false;
      return true;
    });
  }, [rows, filter, tagFilter]);

  const avg = rows?.length ? rows.reduce((s, n) => s + n.rating, 0) / rows.length : 0;
  const openLowCount = (rows || []).filter((n) => n.private && n.status !== "seen").length;
  const canRecover = can("feedback.update") && can("coupons.issue");

  return (
    <>
      <PageHeader
        eyebrow={
          <Badge tone="green" live className="normal-case tracking-normal">
            Live
          </Badge>
        }
        title="Feedback"
        description={`Ratings from tables and digital receipts land here live. ${periodFilter.periodLabel} · ${periodFilter.activeBranchName}.`}
        actions={
          <Segmented
            label="Show"
            size="sm"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "private", label: "Needs a look" },
              { value: "kind", label: "Kind words" },
            ]}
            className="w-full sm:w-[320px]"
          />
        }
      />

      <PeriodBranchBar state={periodFilter} allowAll className="mb-5" />

      {rows && rows.length ? (
        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:max-w-xl">
          <div className="dash-stat">
            <p className="label text-slate">Average</p>
            <p className="dash-stat-value">{avg.toFixed(1)} ★</p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Total notes</p>
            <p className="dash-stat-value">{rows.length}</p>
          </div>
          <div className="dash-stat col-span-2 sm:col-span-1">
            <p className="label text-slate">Needs a look</p>
            <p className="dash-stat-value">{openLowCount}</p>
          </div>
        </div>
      ) : null}

      {rows && rows.length > 0 ? (
        <div className="mb-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTagFilter("all")}
            className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
              tagFilter === "all"
                ? "bg-midnight text-white"
                : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.12)]"
            }`}
          >
            All topics
          </button>
          {FEEDBACK_TAGS.map((t) => {
            const active = tagFilter === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTagFilter(t.key)}
                className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
                  active
                    ? "bg-midnight text-white"
                    : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.12)]"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {rows === null ? (
        <SkeletonRows rows={3} height={112} />
      ) : shown.length === 0 ? (
        <EmptyState icon={<IconChat size={26} />} title="Nothing here">
          {rows.length > 0
            ? "No feedback notes match that filter."
            : "After ordering or opening their digital receipt, guests can rate their visit and their notes appear here live."}
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {shown.map((n) => (
            <li
              key={n.id}
              className="dash-row flex-col items-stretch gap-3 sm:flex-row sm:items-start"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span
                    className="flex gap-0.5 text-[#f2a93b]"
                    role="img"
                    aria-label={`${n.rating} out of 5`}
                  >
                    {[1, 2, 3, 4, 5].map((s) => (
                      <IconStar
                        key={s}
                        size={15}
                        className={s <= n.rating ? "" : "text-[rgba(11,31,51,0.12)]"}
                      />
                    ))}
                  </span>
                  <span className="text-[13px] font-medium text-midnight">
                    {n.guestName || "Guest"} · {n.tableLabel}
                  </span>
                  {n.orderNumber ? (
                    <span className="font-mono text-[12px] text-slate">{n.orderNumber}</span>
                  ) : null}
                  {n.createdAt ? (
                    <span className="text-[12.5px] text-slate">· {when(n.createdAt)}</span>
                  ) : null}
                </div>

                {n.tags && n.tags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {n.tags.map((t) => (
                      <Badge key={t} tone={n.private ? "amber" : "blue"}>
                        {feedbackTagLabel(t)}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                <p className="mt-2 text-[15px] leading-[23px]">
                  {n.comment ? `“${n.comment}”` : <span className="text-slate">No note.</span>}
                </p>

                {n.staffNote ? (
                  <div className="mt-2.5 rounded-xl bg-[#f6f8fb] px-3.5 py-2 text-[13px] text-midnight">
                    <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate">
                      Team note:{" "}
                    </span>
                    {n.staffNote}
                  </div>
                ) : null}

                {n.recoveryCouponCode ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Badge tone="green">Apology sent · {n.recoveryCouponCode}</Badge>
                    <button
                      type="button"
                      className="text-[12.5px] font-semibold text-scan underline underline-offset-2"
                      onClick={() =>
                        copy(
                          shareLinkFor(n.recoveryCouponCode!),
                          `fb:${n.id}`,
                          `${n.recoveryCouponCode} link`
                        )
                      }
                    >
                      {copiedCode === `fb:${n.id}` ? "Copied link" : "Copy coupon link"}
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                {can("feedback.update") ? (
                  <Button
                    variant="soft"
                    size="sm"
                    leading={<IconEdit size={14} />}
                    onClick={() => openStaffNote(n)}
                  >
                    {n.staffNote ? "Edit note" : "Add note"}
                  </Button>
                ) : null}
                {n.private ? (
                  <>
                    {!n.recoveryCouponCode && canRecover ? (
                      <Button
                        variant="dark"
                        size="sm"
                        leading={<IconTicket size={15} />}
                        onClick={() => openRecovery(n)}
                      >
                        Send apology coupon
                      </Button>
                    ) : null}
                    {n.status !== "seen" && can("feedback.update") ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={busyId === `seen:${n.id}`}
                        onClick={() => markSeen(n)}
                      >
                        Mark seen
                      </Button>
                    ) : null}
                    <Badge tone={n.status === "seen" ? "neutral" : "red"} dot>
                      {n.status === "seen" ? "Handled" : "Needs a look"}
                    </Badge>
                  </>
                ) : (
                  <Badge tone="green" dot>
                    A kind word
                  </Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Internal staff resolution note sheet */}
      <Sheet
        open={Boolean(noting)}
        onClose={() => setNoting(null)}
        title={noting ? `Team note · ${noting.guestName || noting.tableLabel}` : "Team note"}
      >
        <form onSubmit={saveStaffNote} className="grid gap-4" noValidate>
          {noting?.comment ? (
            <div className="rounded-2xl bg-[#f6f8fb] px-4 py-3 text-[13.5px] text-midnight">
              <p className="label text-slate">Guest note ({noting.rating}/5)</p>
              <p className="mt-1">“{noting.comment}”</p>
            </div>
          ) : null}
          <Field
            label="Internal resolution note"
            hint="Only your staff see this — helpful across shift handovers."
          >
            <Textarea
              rows={3}
              value={staffNoteDraft}
              onChange={(e) => setStaffNoteDraft(e.target.value)}
              placeholder="e.g. Spoke with Table 4, replaced cold starter and apologized."
              maxLength={600}
              data-autofocus
            />
          </Field>
          {noting?.status !== "seen" ? (
            <label className="flex items-center gap-2.5 text-[14px] font-medium text-midnight">
              <input
                type="checkbox"
                checked={markHandledOnSave}
                onChange={(e) => setMarkHandledOnSave(e.target.checked)}
                className="h-4 w-4 accent-[#0b1f33]"
              />
              Mark feedback as handled
            </label>
          ) : null}
          <Button type="submit" size="lg" block loading={busyId === `note:${noting?.id}`}>
            Save note
          </Button>
        </form>
      </Sheet>

      {/* Service-recovery apology coupon sheet */}
      <Sheet
        open={Boolean(recovering)}
        onClose={() => setRecovering(null)}
        title={
          recovering
            ? `Send apology coupon · ${recovering.guestName || recovering.tableLabel}`
            : "Send apology coupon"
        }
      >
        {result ? (
          <div className="grid gap-5">
            <div className="rounded-[24px] bg-midnight p-6 text-center text-white">
              <p className="label text-lime">Apology coupon ready</p>
              <p className="mt-2 font-mono text-[28px] font-bold tracking-[0.16em]">
                {result.code.code}
              </p>
              <p className="mt-2 text-[14px] text-white/75">
                {result.code.offer}
                {result.code.terms ? ` · ${result.code.terms}` : ""}
              </p>
            </div>

            {result.delivered ? (
              <Alert tone="success" title="Delivered to guest">
                Sent to {result.to} via {result.channel?.toUpperCase()}. Feedback has been marked as
                seen.
              </Alert>
            ) : result.warning ? (
              <Alert tone="warning" title="Share the link directly">
                {result.warning}
              </Alert>
            ) : (
              <Alert tone="info" title="Ready to share">
                Copy the code or link below to hand to the guest directly.
              </Alert>
            )}

            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                variant="white"
                leading={copiedCode === "sheet-code" ? <IconCheck size={16} /> : undefined}
                onClick={() => copy(result.code.code, "sheet-code", "Code")}
              >
                {copiedCode === "sheet-code" ? "Code copied" : "Copy code"}
              </Button>
              <Button
                leading={copiedCode === "sheet-link" ? <IconCheck size={16} /> : undefined}
                onClick={() =>
                  copy(result.shareUrl || shareLinkFor(result.code.code), "sheet-link", "Link")
                }
              >
                {copiedCode === "sheet-link" ? "Link copied" : "Copy /c/ link"}
              </Button>
            </div>

            <Button variant="ghost" onClick={() => setRecovering(null)}>
              Done
            </Button>
          </div>
        ) : (
          <form onSubmit={submitRecovery} className="grid gap-5" noValidate>
            {recovering?.comment ? (
              <div className="rounded-2xl bg-[rgba(11,31,51,0.04)] px-4 py-3 text-[13.5px] text-midnight">
                <p className="label text-slate">Guest note ({recovering.rating}/5)</p>
                <p className="mt-1">“{recovering.comment}”</p>
              </div>
            ) : null}

            <div className="grid gap-2">
              <p className="u-label">Apology offer</p>
              <Segmented
                label="Discount type"
                value={kind}
                onChange={setKind}
                options={[
                  { value: "percent", label: "Percentage" },
                  { value: "fixed", label: "Fixed amount" },
                ]}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={kind === "percent" ? "Percent off" : "Amount off"}>
                <Input
                  inputMode="decimal"
                  prefix={kind === "percent" ? "%" : currency}
                  value={value}
                  onChange={(e) => setValue(e.target.value.replace(/[^\d.,]/g, ""))}
                  maxLength={8}
                />
              </Field>
              {kind === "percent" ? (
                <Field label="Max cap" optional>
                  <Input
                    inputMode="decimal"
                    prefix={currency}
                    value={maxDiscount}
                    onChange={(e) => setMaxDiscount(e.target.value.replace(/[^\d.,]/g, ""))}
                    placeholder="No cap"
                    maxLength={8}
                  />
                </Field>
              ) : null}
              <Field label="Valid (days)">
                <Input
                  inputMode="numeric"
                  value={expiresDays}
                  onChange={(e) => setExpiresDays(e.target.value.replace(/[^\d]/g, ""))}
                  maxLength={3}
                />
              </Field>
            </div>

            <div className="grid gap-2">
              <p className="u-label">Send via</p>
              <Segmented
                label="Delivery channel"
                value={channel}
                onChange={setChannel}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "whatsapp", label: "WhatsApp" },
                  { value: "sms", label: "SMS" },
                  { value: "email", label: "Email" },
                  { value: "none", label: "Code only" },
                ]}
              />
              <p className="text-[12px] text-slate">
                Auto sends to the guest&apos;s saved phone or email on file.
              </p>
            </div>

            {channel === "whatsapp" || channel === "sms" ? (
              <Field
                label="Phone override"
                optional
                hint="Leave blank to use the guest's saved phone."
              >
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+233 24 000 0000"
                />
              </Field>
            ) : null}

            {channel === "email" ? (
              <Field
                label="Email override"
                optional
                hint="Leave blank to use the guest's saved email."
              >
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="guest@example.com"
                />
              </Field>
            ) : null}

            {channel !== "none" ? (
              <Field label="Apology message">
                <Textarea
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={280}
                />
              </Field>
            ) : null}

            <Button
              type="submit"
              size="lg"
              block
              loading={busyId === "recover"}
              leading={<IconSend size={17} />}
            >
              Issue apology coupon
            </Button>
          </form>
        )}
      </Sheet>
    </>
  );
}
