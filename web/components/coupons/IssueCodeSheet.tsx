"use client";

import { useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Button,
  Field,
  Input,
  Segmented,
  Select,
  Sheet,
  Textarea,
  useToast,
} from "@/components/ui";
import { IconCheck, IconSend } from "@/components/ui/icons";
import {
  shareLinkFor,
  type CouponOffer,
  type CustomerSummary,
  type IssueCodeResult,
} from "./types";

type Props = {
  offer: CouponOffer | null;
  onClose: () => void;
  onIssued: () => Promise<void>;
};

export function IssueCodeSheet({ offer, onClose, onIssued }: Props) {
  const toast = useToast();
  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [guestId, setGuestId] = useState("");
  const [channel, setChannel] = useState<"none" | "whatsapp" | "sms" | "email">("none");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<IssueCodeResult | null>(null);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!offer) return;
    setGuestId("");
    setChannel("none");
    setPhone("");
    setEmail("");
    setNote("");
    setResult(null);
    setCopied("");
    staffApi<CustomerSummary[]>("/api/customers")
      .then((list) => setCustomers(list || []))
      .catch(() => setCustomers([]));
  }, [offer]);

  const selectedGuest = customers.find((c) => c.id === guestId);

  useEffect(() => {
    if (!selectedGuest) return;
    setPhone(selectedGuest.phone || "");
    setEmail(selectedGuest.email || "");
    if (selectedGuest.phone) setChannel("whatsapp");
    else if (selectedGuest.email) setChannel("email");
  }, [selectedGuest]);

  async function issue(e: React.FormEvent) {
    e.preventDefault();
    if (!offer) return;
    setBusy(true);
    try {
      const res = await staffApi<IssueCodeResult>(`/api/coupons/${offer.id}/issue`, {
        method: "POST",
        body: JSON.stringify({
          guestId,
          channel: channel === "none" ? "" : channel,
          phone: phone.trim(),
          email: email.trim(),
          note: note.trim(),
        }),
      });
      setResult(res);
      await onIssued();
      if (res.delivered) {
        toast.success(`Code ${res.code.code} sent via ${res.channel?.toUpperCase()}.`);
      } else {
        toast.success(`Code ${res.code.code} generated.`);
      }
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      toast.success(`${label} copied.`);
      setTimeout(() => setCopied(""), 1800);
    } catch {
      toast.error("Couldn't copy to clipboard.");
    }
  }

  return (
    <Sheet
      open={Boolean(offer)}
      onClose={onClose}
      title={offer ? `Issue code · ${offer.name}` : "Issue code"}
    >
      {result ? (
        <div className="grid gap-5">
          <div className="rounded-[24px] bg-midnight p-6 text-center text-white">
            <p className="label text-lime">Single-use code ready</p>
            <p className="mt-2 font-mono text-[28px] font-bold tracking-[0.16em]">
              {result.code.code}
            </p>
            <p className="mt-2 text-[14px] text-white/75">
              {result.code.offer}
              {result.code.terms ? ` · ${result.code.terms}` : ""}
            </p>
          </div>

          {result.delivered ? (
            <Alert tone="success" title="Delivered">
              Sent to {result.to} via {result.channel?.toUpperCase()}.
            </Alert>
          ) : result.warning ? (
            <Alert tone="warning" title="Share manually">
              {result.warning}
            </Alert>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              variant="white"
              leading={copied === "Code" ? <IconCheck size={16} /> : undefined}
              onClick={() => copy(result.code.code, "Code")}
            >
              {copied === "Code" ? "Code copied" : "Copy code"}
            </Button>
            <Button
              leading={copied === "Share link" ? <IconCheck size={16} /> : undefined}
              onClick={() => copy(result.shareUrl || shareLinkFor(result.code.code), "Share link")}
            >
              {copied === "Share link" ? "Link copied" : "Copy /c/ link"}
            </Button>
          </div>

          <Button variant="ghost" onClick={onClose}>
            Done
          </Button>
        </div>
      ) : (
        <form onSubmit={issue} className="grid gap-5" noValidate>
          <p className="text-[14px] text-slate">
            Generates a unique one-time code for a guest. You can send it right away or copy the
            link to hand over yourself.
          </p>

          <Field label="Customer" optional hint="Pick a returning guest or leave blank for anyone.">
            <Select
              value={guestId}
              onChange={setGuestId}
              placeholder="No specific guest (copy code)"
              options={[
                { value: "", label: "No specific guest (copy link)" },
                ...customers.map((c) => ({
                  value: c.id,
                  label: `${c.name || c.phone || c.email}${c.phone ? ` · ${c.phone}` : ""}`,
                })),
              ]}
            />
          </Field>

          <div className="grid gap-2">
            <p className="u-label">Delivery</p>
            <Segmented
              label="Delivery channel"
              value={channel}
              onChange={setChannel}
              options={[
                { value: "none", label: "Link only" },
                { value: "whatsapp", label: "WhatsApp" },
                { value: "sms", label: "SMS" },
                { value: "email", label: "Email" },
              ]}
            />
          </div>

          {channel === "whatsapp" || channel === "sms" ? (
            <Field label="Guest phone number" hint="WhatsApp falls back to SMS if undeliverable.">
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+233 24 000 0000"
                maxLength={24}
              />
            </Field>
          ) : null}

          {channel === "email" ? (
            <Field label="Guest email address">
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="guest@example.com"
                maxLength={120}
              />
            </Field>
          ) : null}

          {channel !== "none" ? (
            <Field label="Personal note" optional hint="Leave blank for our default message.">
              <Textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Thanks for visiting us — enjoy this treat on your next table!"
                maxLength={240}
              />
            </Field>
          ) : null}

          <Button
            type="submit"
            size="lg"
            block
            loading={busy}
            leading={channel !== "none" ? <IconSend size={17} /> : undefined}
          >
            {channel === "none"
              ? "Generate personal code"
              : `Generate & send via ${channel.toUpperCase()}`}
          </Button>
        </form>
      )}
    </Sheet>
  );
}
