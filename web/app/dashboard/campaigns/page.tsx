"use client";

import { useEffect, useMemo, useState } from "react";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  ChipGroup,
  EmptyState,
  Field,
  Input,
  LinkButton,
  RadioGroup,
  Segmented,
  Sheet,
  Skeleton,
  SkeletonRows,
  Textarea,
  useConfirm,
  useToast,
} from "@/components/ui";
import { IconMegaphone, IconPlus, IconSend } from "@/components/ui/icons";
import { billingApi, isMessageCreditsError, type MessagingSummary } from "@/lib/billing";
import { money, when } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type Channel = "sms" | "whatsapp" | "email";
type Audience = "all" | "new" | "regular" | "lapsed";
type LogFilter = "all" | "delivered" | "failed" | "fallback" | "alerts" | "campaigns";

type Message = {
  id: string;
  to: string;
  channel: string;
  body: string;
  status: string;
  kind: string;
  provider?: string;
  fallbackFrom?: string;
  fallbackError?: string;
  error?: string;
  createdAt?: string;
  deliveredAt?: string;
  readAt?: string;
};

const channelName: Record<string, string> = { sms: "SMS", whatsapp: "WhatsApp", email: "Email" };
const providerLabel: Record<string, string> = {
  arkesel: "Arkesel SMS",
  whatsapp_cloud: "WhatsApp Cloud",
  resend: "Resend",
  log: "Log only",
};
const audiences: { value: Audience; label: string; description: string }[] = [
  { value: "regular", label: "Regulars", description: "Guests who keep coming back" },
  { value: "lapsed", label: "Lapsed", description: "Haven't visited in a while" },
  { value: "new", label: "New", description: "First visit recently" },
  { value: "all", label: "Everyone who agreed", description: "All guests who opted in" },
];

const MAX = 480;

function statusTone(status: string): "green" | "lime" | "blue" | "amber" | "neutral" {
  switch (status) {
    case "read":
      return "lime";
    case "delivered":
      return "green";
    case "sent":
      return "blue";
    case "failed":
    case "bounced":
    case "complained":
    case "skipped":
      return "amber";
    default:
      return "neutral";
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "read":
      return "Read";
    case "delivered":
      return "Delivered";
    case "sent":
      return "Sent";
    case "failed":
      return "Failed";
    case "bounced":
      return "Bounced";
    case "skipped":
      return "Skipped (no credits)";
    case "logged":
      return "Logged";
    default:
      return status;
  }
}

export default function CampaignsPage() {
  const toast = useToast();
  const { can } = useAccess();
  const confirm = useConfirm();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [summary, setSummary] = useState<MessagingSummary | null>(null);
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const [packSheetOpen, setPackSheetOpen] = useState(false);
  const [packBusy, setPackBusy] = useState("");
  const [creditsErr, setCreditsErr] = useState("");
  const [form, setForm] = useState({
    name: "A note for regulars",
    channel: "sms" as Channel,
    audience: "regular" as Audience,
    body: "Hi {{name}}, your coupon from {{restaurant}} is still waiting. Come back and enjoy it.",
  });
  const [errs, setErrs] = useState<{ name?: string; body?: string }>({});
  const [busy, setBusy] = useState(false);

  async function load() {
    const [msgs, sum] = await Promise.all([
      staffApi<Message[]>("/api/messages"),
      billingApi.messagingSummary().catch(() => null),
    ]);
    setMessages(msgs);
    if (sum) setSummary(sum);
  }

  useEffect(() => {
    load().catch((e) => {
      setMessages([]);
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredMessages = useMemo(() => {
    if (!messages) return [];
    return messages.filter((m) => {
      switch (logFilter) {
        case "delivered":
          return m.status === "delivered" || m.status === "read";
        case "failed":
          return m.status === "failed" || m.status === "bounced" || m.status === "skipped";
        case "fallback":
          return Boolean(m.fallbackFrom);
        case "alerts":
          return m.kind === "otp" || m.kind === "order_ready" || m.kind === "receipt";
        case "campaigns":
          return m.kind === "campaign" || m.kind.startsWith("winback");
        default:
          return true;
      }
    });
  }, [messages, logFilter]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setCreditsErr("");
    const next: typeof errs = {};
    if (!form.name.trim()) next.name = "Name the campaign so you can find it later.";
    if (!form.body.trim()) next.body = "Write the message guests will get.";
    setErrs(next);
    if (next.name || next.body) return;
    const who = audiences.find((a) => a.value === form.audience)?.label.toLowerCase();
    const ok = await confirm({
      title: `Send to ${who}?`,
      body: `By ${channelName[form.channel]}${
        form.channel === "whatsapp" ? " (falls back to SMS if WhatsApp fails)" : ""
      }. Each guest gets one message with an unsubscribe link. This can't be undone.`,
      confirm: "Send now",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const camp = await staffApi<{ sent: number }>("/api/campaigns", {
        method: "POST",
        body: JSON.stringify(form),
      });
      toast.success(`Sent to ${camp.sent} ${camp.sent === 1 ? "guest" : "guests"}.`);
      await load();
    } catch (e) {
      const msg = errText(e);
      if (isMessageCreditsError(e)) {
        setCreditsErr(msg);
      } else {
        toast.error(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  async function buyPack(packId: string) {
    setPackBusy(packId);
    try {
      const res = await billingApi.buyMessagePack(packId);
      window.location.href = res.authorizationUrl;
    } catch (e) {
      toast.error(errText(e));
      setPackBusy("");
    }
  }

  const usedPct = summary?.monthlyAllowance
    ? Math.min(100, Math.round((summary.monthlyUsed / summary.monthlyAllowance) * 100))
    : 0;

  return (
    <>
      <PageHeader
        title="Campaigns & messages"
        description="Arkesel SMS, Meta WhatsApp (with automatic SMS fallback), and Resend email — with live delivery status and monthly allowance tracking."
        actions={
          can("campaigns.send") || can("settings.update") ? (
            <Button
              variant="primary"
              leading={<IconPlus size={17} />}
              onClick={() => setPackSheetOpen(true)}
            >
              Buy extra messages
            </Button>
          ) : undefined
        }
      />

      {/* Usage & Delivery Status Overview */}
      {summary ? (
        <section className="u-surface u-surface-pad mb-6 grid gap-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="label text-slate">Monthly allowance · {summary.month}</p>
                <Badge tone="blue">{summary.planName}</Badge>
              </div>
              <p className="mt-1.5 font-heading text-[24px] font-bold tracking-tight text-midnight">
                {summary.monthlyUsed.toLocaleString("en-US")}{" "}
                <span className="font-sans text-[15px] font-normal text-slate">
                  / {summary.monthlyAllowance.toLocaleString("en-US")} monthly messages used
                </span>
              </p>
              <p className="mt-0.5 text-[13.5px] text-slate">
                <strong className="text-midnight">
                  {summary.monthlyRemaining.toLocaleString("en-US")}
                </strong>{" "}
                monthly remaining
                {summary.extraCredits > 0 ? (
                  <>
                    {" "}
                    +{" "}
                    <strong className="text-scan">
                      {summary.extraCredits.toLocaleString("en-US")} extra prepaid credits
                    </strong>
                  </>
                ) : (
                  " · Buy an extra pack anytime for high-volume campaigns."
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ProviderPill label="SMS" driver={summary.providers.sms} />
              <ProviderPill label="WhatsApp" driver={summary.providers.whatsapp} />
              <ProviderPill label="Email" driver={summary.providers.email} />
            </div>
          </div>

          <div className="h-2 overflow-hidden rounded-full bg-midnight/10">
            <div
              className={`h-full rounded-full transition-all ${usedPct >= 90 ? "bg-amber-500" : "bg-scan"}`}
              style={{ width: `${usedPct}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <DeliveryStat label="Sent this month" value={summary.counts.total} />
            <DeliveryStat label="Delivered" value={summary.counts.delivered} tone="green" />
            <DeliveryStat label="Read (WhatsApp)" value={summary.counts.read} tone="blue" />
            <DeliveryStat label="SMS fallbacks" value={summary.counts.fallbacks} />
            <DeliveryStat
              label="Failed / skipped"
              value={summary.counts.failed + summary.counts.skipped}
              tone={summary.counts.failed + summary.counts.skipped > 0 ? "amber" : undefined}
            />
          </div>
        </section>
      ) : (
        <Skeleton className="mb-6 h-[180px] rounded-[24px]" />
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)] xl:items-start">
        <div className="grid gap-4">
          {summary && !summary.campaignsAllowed ? (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-[22px] border border-[rgba(46,91,255,0.18)] bg-[linear-gradient(135deg,#f4f7ff_0%,#eef3ff_100%)] p-5">
              <div className="min-w-0 flex-1">
                <p className="font-heading text-[16px] font-bold text-midnight">
                  Campaigns are included on Growth and Pro
                </p>
                <p className="mt-1 text-[13.5px] leading-5 text-slate">
                  Starter&apos;s 500 monthly messages cover login codes and order-ready alerts.
                  Upgrade to Growth (1,500 messages/mo) or Pro (4,000 messages/mo) to send SMS,
                  WhatsApp, and email campaigns.
                </p>
              </div>
              <LinkButton href="/dashboard/settings#billing" size="sm" variant="primary">
                Upgrade plan
              </LinkButton>
            </div>
          ) : null}

          {!can("campaigns.send") ? (
            <Alert tone="info">
              You can see past campaigns and delivery logs, but your role can&apos;t send new ones.
              Ask the owner if you need to.
            </Alert>
          ) : null}

          {creditsErr ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-amber-300/70 bg-amber-50 p-4">
              <p className="min-w-0 flex-1 text-[13.5px] font-medium text-amber-950">
                {creditsErr}
              </p>
              <Button size="sm" variant="primary" onClick={() => setPackSheetOpen(true)}>
                Buy extra messages
              </Button>
            </div>
          ) : null}

          <form
            onSubmit={send}
            className={`u-surface u-surface-pad grid gap-6 ${can("campaigns.send") ? "" : "hidden"}`}
            noValidate
          >
            <Field label="Campaign name" error={errs.name} hint="Only your team sees this.">
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                maxLength={60}
              />
            </Field>
            <div className="grid gap-2">
              <p className="u-label">Channel</p>
              <Segmented
                label="Channel"
                value={form.channel}
                onChange={(channel) => setForm({ ...form, channel })}
                options={[
                  { value: "sms", label: "SMS (Arkesel)" },
                  { value: "whatsapp", label: "WhatsApp → SMS" },
                  { value: "email", label: "Email" },
                ]}
              />
              {form.channel === "whatsapp" ? (
                <p className="text-[12.5px] text-slate">
                  Sends via your approved Meta WhatsApp template and falls back to Arkesel SMS
                  automatically if WhatsApp delivery fails.
                </p>
              ) : null}
            </div>
            <RadioGroup
              legend="Who gets it"
              value={form.audience}
              onChange={(audience) => setForm({ ...form, audience })}
              options={audiences}
              columns={2}
            />
            <Field
              label="Message"
              error={errs.body}
              hint={
                <>
                  <code className="font-mono text-[12px]">{"{{name}}"}</code> and{" "}
                  <code className="font-mono text-[12px]">{"{{restaurant}}"}</code> are filled in
                  for each guest.
                </>
              }
            >
              <Textarea
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
                maxLength={MAX}
                showCount
                height={140}
              />
            </Field>
            <Button
              type="submit"
              size="lg"
              block
              loading={busy}
              loadingText="Sending…"
              disabled={summary ? !summary.campaignsAllowed : false}
              leading={<IconSend size={18} />}
            >
              Send campaign
            </Button>
          </form>
        </div>

        <section aria-labelledby="log-title" className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="log-title" className="dash-section-title">
              Delivery log
            </h2>
            {messages ? (
              <span className="font-mono text-[12px] text-slate">
                {filteredMessages.length} of {messages.length}
              </span>
            ) : null}
          </div>

          <ChipGroup
            label="Filter delivery log"
            value={logFilter}
            onChange={setLogFilter}
            options={[
              { value: "all", label: "All" },
              { value: "delivered", label: "Delivered" },
              { value: "failed", label: "Failed" },
              { value: "fallback", label: "SMS fallback" },
              { value: "alerts", label: "OTP & alerts" },
              { value: "campaigns", label: "Campaigns" },
            ]}
          />

          {messages === null ? (
            <SkeletonRows rows={3} height={96} />
          ) : filteredMessages.length === 0 ? (
            <EmptyState icon={<IconMegaphone size={26} />} title="No messages match">
              Every login code, order-ready notice, win-back, receipt, and campaign appears here
              with live delivery status.
            </EmptyState>
          ) : (
            <ul className="u-surface dash-list max-h-[680px] overflow-y-auto">
              {filteredMessages.map((m) => (
                <li key={m.id} className="grid gap-1.5 px-4 py-4 sm:px-5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="blue">{channelName[m.channel] || m.channel}</Badge>
                    <Badge>{m.kind.replace(/[._]/g, " ")}</Badge>
                    <Badge tone={statusTone(m.status)} dot>
                      {statusLabel(m.status)}
                    </Badge>
                    {m.fallbackFrom ? (
                      <Badge tone="amber">Fallback from {m.fallbackFrom}</Badge>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate">
                    <span className="truncate font-mono text-[13px] text-midnight">{m.to}</span>
                    <span className="font-mono">
                      {[
                        m.provider ? providerLabel[m.provider] || m.provider : "",
                        when(m.readAt || m.deliveredAt || m.createdAt),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <p className="line-clamp-3 text-[14px] leading-[21px] text-midnight/85">
                    {m.body}
                  </p>
                  {m.error ? (
                    <p className="text-[12px] font-medium text-amber-800">{m.error}</p>
                  ) : null}
                  {m.fallbackError ? (
                    <p className="text-[12px] text-slate">
                      WhatsApp fallback reason: {m.fallbackError}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Buy extra message pack sheet */}
      <Sheet
        open={packSheetOpen}
        onClose={() => {
          if (!packBusy) setPackSheetOpen(false);
        }}
        title="Buy extra message credits"
        description="Prepaid extra messages never expire and are only used after your monthly plan allowance runs out."
      >
        <div className="grid gap-3 pb-2">
          {(summary?.packs || []).map((pack) => (
            <div
              key={pack.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[rgba(11,31,51,0.1)] bg-[#fafbfd] p-4"
            >
              <div>
                <p className="font-heading text-[16px] font-bold text-midnight">{pack.name}</p>
                <p className="text-[13px] text-slate">
                  {pack.perUnitHint} · SMS, WhatsApp &amp; email
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                loading={packBusy === pack.id}
                disabled={!!packBusy && packBusy !== pack.id}
                onClick={() => buyPack(pack.id)}
              >
                Buy · {money(pack.priceGhs, "GHS")}
              </Button>
            </div>
          ))}
          <p className="text-[12.5px] leading-5 text-slate">
            Paid securely via Paystack (Card or Mobile Money). Credits are added to your balance
            immediately after confirmation.
          </p>
        </div>
      </Sheet>
    </>
  );
}

function ProviderPill({ label, driver }: { label: string; driver: string }) {
  const live = driver !== "log" && driver !== "";
  return (
    <Badge tone={live ? "green" : "neutral"} dot>
      {label}: {providerLabel[driver] || driver}
    </Badge>
  );
}

function DeliveryStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "green" | "blue" | "amber";
}) {
  const color =
    tone === "green"
      ? "text-emerald-700"
      : tone === "blue"
        ? "text-scan"
        : tone === "amber"
          ? "text-amber-700"
          : "text-midnight";
  return (
    <div className="rounded-[14px] bg-[#f7f9fc] px-3.5 py-2.5">
      <p className="text-[12px] text-slate">{label}</p>
      <p className={`mt-0.5 font-heading text-[20px] font-bold ${color}`}>
        {value.toLocaleString("en-US")}
      </p>
    </div>
  );
}
