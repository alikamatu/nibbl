"use client";

import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  RadioGroup,
  Segmented,
  SkeletonRows,
  Textarea,
  useConfirm,
  useToast,
} from "@/components/ui";
import { IconMegaphone, IconSend } from "@/components/ui/icons";
import { useAccess } from "@/lib/rbac";

type Channel = "sms" | "whatsapp" | "email";
type Audience = "all" | "new" | "regular" | "lapsed";
type Message = {
  id: string;
  to: string;
  channel: string;
  body: string;
  status: string;
  kind: string;
};

const channelName: Record<string, string> = { sms: "SMS", whatsapp: "WhatsApp", email: "Email" };
const audiences: { value: Audience; label: string; description: string }[] = [
  { value: "regular", label: "Regulars", description: "Guests who keep coming back" },
  { value: "lapsed", label: "Lapsed", description: "Haven't visited in a while" },
  { value: "new", label: "New", description: "First visit recently" },
  { value: "all", label: "Everyone who agreed", description: "All guests who opted in" },
];

const MAX = 480;

export default function CampaignsPage() {
  const toast = useToast();
  const { can } = useAccess();
  const confirm = useConfirm();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [form, setForm] = useState({
    name: "A note for regulars",
    channel: "sms" as Channel,
    audience: "regular" as Audience,
    body: "Hi {{name}}, your coupon from {{restaurant}} is still waiting. Come back and enjoy it.",
  });
  const [errs, setErrs] = useState<{ name?: string; body?: string }>({});
  const [busy, setBusy] = useState(false);

  async function load() {
    setMessages(await staffApi<Message[]>("/api/messages"));
  }
  useEffect(() => {
    load().catch((e) => {
      setMessages([]);
      toast.error(errText(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errs = {};
    if (!form.name.trim()) next.name = "Name the campaign so you can find it later.";
    if (!form.body.trim()) next.body = "Write the message guests will get.";
    setErrs(next);
    if (next.name || next.body) return;
    const who = audiences.find((a) => a.value === form.audience)?.label.toLowerCase();
    const ok = await confirm({
      title: `Send to ${who}?`,
      body: `By ${channelName[form.channel]}. Each guest gets one message with an unsubscribe link. This can't be undone.`,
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
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="SMS, WhatsApp or email. One message, one ask, and an easy way to opt out."
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)] xl:items-start">
        {!can("campaigns.send") ? (
          <Alert tone="info">
            You can see past campaigns, but your role can&apos;t send new ones. Ask the owner if you
            need to.
          </Alert>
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
                { value: "sms", label: "SMS" },
                { value: "whatsapp", label: "WhatsApp" },
                { value: "email", label: "Email" },
              ]}
            />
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
                <code className="font-mono text-[12px]">{"{{restaurant}}"}</code> are filled in for
                each guest.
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
            leading={<IconSend size={18} />}
          >
            Send campaign
          </Button>
        </form>

        <section aria-labelledby="log-title">
          <h2 id="log-title" className="dash-section-title mb-3">
            Message log
          </h2>
          {messages === null ? (
            <SkeletonRows rows={3} height={96} />
          ) : messages.length === 0 ? (
            <EmptyState icon={<IconMegaphone size={26} />} title="Nothing sent yet">
              Every message, receipt and reminder sent to a guest is listed here.
            </EmptyState>
          ) : (
            <ul className="u-surface dash-list max-h-[640px] overflow-y-auto">
              {messages.map((m) => (
                <li key={m.id} className="grid gap-1.5 px-4 py-4 sm:px-5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="blue">{channelName[m.channel] || m.channel}</Badge>
                    <Badge>{m.kind.replace(/_/g, " ")}</Badge>
                    <Badge
                      tone={m.status === "sent" || m.status === "logged" ? "green" : "amber"}
                      dot
                    >
                      {m.status}
                    </Badge>
                  </div>
                  <p className="truncate font-mono text-[13px] text-slate">{m.to}</p>
                  <p className="line-clamp-3 text-[15px] leading-[22px]">{m.body}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
