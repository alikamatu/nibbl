"use client";

import { useCallback, useEffect, useState } from "react";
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
import { IconChat, IconCheck, IconSend, IconStar, IconTicket } from "@/components/ui/icons";
import { shareLinkFor, type IssueCodeResult } from "@/components/coupons/types";
import { useAccess } from "@/lib/rbac";

type Note = {
  id: string;
  tableLabel: string;
  guestName: string;
  guestProfileId?: string;
  rating: number;
  comment: string;
  private: boolean;
  status: string;
  recoveryCouponCode?: string;
  createdAt?: string;
};

export default function FeedbackPage() {
  const toast = useToast();
  const { can } = useAccess();
  const currency = useCurrency();

  const [rows, setRows] = useState<Note[] | null>(null);
  const [filter, setFilter] = useState<"all" | "private" | "kind">("all");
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

  const load = useCallback(async () => {
    const list = await staffApi<Note[]>("/api/feedback");
    setRows(list || []);
  }, []);

  useEffect(() => {
    load().catch((e) => {
      setRows([]);
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const shown = (rows || []).filter((n) =>
    filter === "all" ? true : filter === "private" ? n.private : !n.private
  );
  const avg = rows?.length ? rows.reduce((s, n) => s + n.rating, 0) / rows.length : 0;
  const canRecover = can("feedback.update") && can("coupons.issue");

  return (
    <>
      <PageHeader
        title="Feedback"
        description="Low ratings stay private here so you can respond quickly and win guests back with an apology coupon."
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
      {rows && rows.length ? (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:max-w-md">
          <div className="dash-stat">
            <p className="label text-slate">Average</p>
            <p className="dash-stat-value">{avg.toFixed(1)}</p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Needs a look</p>
            <p className="dash-stat-value">
              {rows.filter((n) => n.private && n.status !== "seen").length}
            </p>
          </div>
        </div>
      ) : null}
      {rows === null ? (
        <SkeletonRows rows={3} height={112} />
      ) : shown.length === 0 ? (
        <EmptyState icon={<IconChat size={26} />} title="Nothing here">
          After paying, guests can rate their visit. Their notes land here.
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {shown.map((n) => (
            <li
              key={n.id}
              className="dash-row flex-col items-stretch gap-3 sm:flex-row sm:items-start"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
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
                  <span className="text-[13px] text-slate">
                    {n.guestName || "Guest"} · {n.tableLabel}
                  </span>
                  {n.status === "seen" ? <Badge tone="neutral">Seen</Badge> : null}
                </div>
                <p className="mt-1.5 text-[15px] leading-[23px]">
                  {n.comment ? `“${n.comment}”` : <span className="text-slate">No note.</span>}
                </p>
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
