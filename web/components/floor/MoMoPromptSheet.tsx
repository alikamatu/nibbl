"use client";

import { useCallback, useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import { Alert, Badge, Button, Field, Input, Sheet, Switch, useToast } from "@/components/ui";
import { IconCheck, IconImage, IconPrinter, IconReceipt, IconSend } from "@/components/ui/icons";
import { money } from "@/lib/format";
import { loadKitchenPrefs } from "@/lib/kitchenPrefs";
import {
  MOMO_PROVIDERS,
  detectMoMoProvider,
  normalizeMoMoDigits,
  providerLabel,
  type MoMoPromptResult,
  type MoMoProvider,
} from "@/lib/momo";
import {
  printGuestReceipt,
  printKitchenTicket,
  type ThermalKitchenOrder,
  type ThermalReceipt,
} from "@/lib/thermalPrint";

export type MoMoTargetOrder = {
  id: string;
  number: string;
  tableLabel: string;
  total: number;
  guestName?: string;
  guestPhone?: string;
  status?: string;
  lines?: { name: string; qty: number; photoUrl?: string }[];
};

export function MoMoPromptSheet({
  order,
  currency,
  restaurantName,
  onClose,
  onSettled,
}: {
  order: MoMoTargetOrder | null;
  currency: string;
  restaurantName?: string;
  onClose: () => void;
  onSettled: () => Promise<void>;
}) {
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const [provider, setProvider] = useState<MoMoProvider>("mtn");
  const [providerPinned, setProviderPinned] = useState(false);
  const [autoReceipt, setAutoReceipt] = useState(true);
  const [prompt, setPrompt] = useState<MoMoPromptResult | null>(null);
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!order) return;
    const initPhone = normalizeMoMoDigits(order.guestPhone || "");
    setPhone(initPhone);
    const detected = detectMoMoProvider(initPhone);
    setProvider(detected || "mtn");
    setProviderPinned(false);
    setAutoReceipt(true);
    setPrompt(null);
    setOtp("");
    setErr("");
    setBusy("");
  }, [order]);

  const verifyCurrent = useCallback(
    async (silent: boolean) => {
      if (!prompt || prompt.chargeStatus === "success" || prompt.chargeStatus === "failed") return;
      if (!silent) setBusy("verify");
      try {
        const res = await staffApi<MoMoPromptResult>("/api/pos/momo/verify", {
          method: "POST",
          body: JSON.stringify({ reference: prompt.reference }),
        });
        setPrompt(res);
        if (res.chargeStatus === "success") {
          toast.success(`MoMo payment confirmed for ${res.order.number}!`);
          await onSettled();
        } else if (res.chargeStatus === "failed" && !silent) {
          setErr(res.displayText || "MoMo prompt was declined or expired.");
        }
      } catch (e) {
        if (!silent) setErr(errText(e));
      } finally {
        if (!silent) setBusy("");
      }
    },
    [prompt, onSettled, toast]
  );

  // Auto-poll Paystack verify while waiting for guest PIN approval.
  useEffect(() => {
    if (!order || !prompt) return;
    if (prompt.chargeStatus === "success" || prompt.chargeStatus === "failed") return;
    const t = setInterval(() => {
      void verifyCurrent(true);
    }, 3500);
    return () => clearInterval(t);
  }, [order, prompt, verifyCurrent]);

  if (!order) return null;

  function onPhoneChange(raw: string) {
    const clean = raw.replace(/[^\d+\s-]/g, "");
    setPhone(clean);
    if (!providerPinned) {
      const det = detectMoMoProvider(clean);
      if (det) setProvider(det);
    }
  }

  async function sendPrompt(e?: React.FormEvent) {
    e?.preventDefault();
    if (!order) return;
    const norm = normalizeMoMoDigits(phone);
    if (norm.length !== 10 || !norm.startsWith("0")) {
      setErr("Enter a valid 10-digit Ghana MoMo number (e.g. 0551234567).");
      return;
    }
    setErr("");
    setBusy("send");
    try {
      const res = await staffApi<MoMoPromptResult>(`/api/orders/${order.id}/momo-prompt`, {
        method: "POST",
        body: JSON.stringify({
          phone: norm,
          provider,
          autoSendReceipt: autoReceipt,
        }),
      });
      setPrompt(res);
      setOtp("");
      if (res.chargeStatus === "success") {
        toast.success(`MoMo payment confirmed for ${order.number}!`);
        await onSettled();
      } else {
        toast.info(`MoMo prompt sent to ${res.phone} (${providerLabel(res.provider)}).`);
      }
    } catch (ex) {
      setErr(errText(ex));
    } finally {
      setBusy("");
    }
  }

  async function submitOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt || !otp.trim()) return;
    setErr("");
    setBusy("otp");
    try {
      const res = await staffApi<MoMoPromptResult>("/api/pos/momo/otp", {
        method: "POST",
        body: JSON.stringify({ reference: prompt.reference, otp: otp.trim() }),
      });
      setPrompt(res);
      if (res.chargeStatus === "success") {
        toast.success(`MoMo payment confirmed for ${res.order.number}!`);
        await onSettled();
      } else if (res.chargeStatus === "failed") {
        setErr(res.displayText || "Voucher / OTP was declined.");
      }
    } catch (ex) {
      setErr(errText(ex));
    } finally {
      setBusy("");
    }
  }

  async function simulateApproval() {
    if (!prompt) return;
    setErr("");
    setBusy("sim");
    try {
      const res = await staffApi<MoMoPromptResult>("/api/pos/momo/simulate", {
        method: "POST",
        body: JSON.stringify({ reference: prompt.reference }),
      });
      setPrompt(res);
      toast.success(`Simulated MoMo approval for ${res.order.number}.`);
      await onSettled();
    } catch (ex) {
      setErr(errText(ex));
    } finally {
      setBusy("");
    }
  }

  async function switchToCash() {
    if (!order) return;
    setErr("");
    setBusy("cash");
    try {
      await staffApi(`/api/orders/${order.id}/settle-cash`, {
        method: "POST",
        body: JSON.stringify({ cashTendered: 0 }),
      });
      toast.success(`${order.number} settled in Cash.`);
      await onSettled();
      onClose();
    } catch (ex) {
      setErr(errText(ex));
    } finally {
      setBusy("");
    }
  }

  async function resendReceipt() {
    if (!order) return;
    setBusy("receipt-msg");
    try {
      await staffApi(`/api/orders/${order.id}/send-receipt`, {
        method: "POST",
        body: JSON.stringify({ phone: prompt?.phone || phone }),
      });
      toast.success(`Receipt sent to ${prompt?.phone || phone}.`);
    } catch (ex) {
      toast.error(errText(ex));
    } finally {
      setBusy("");
    }
  }

  async function printTicketNow(ord: ThermalKitchenOrder) {
    const prefs = loadKitchenPrefs();
    await printKitchenTicket(ord, {
      restaurantName,
      paperWidth: prefs.paperWidth,
      reprint: false,
      copies: prefs.copies,
    });
    toast.success("80mm kitchen ticket printed.");
  }

  async function printReceiptNow() {
    if (!order) return;
    const prefs = loadKitchenPrefs();
    const rec =
      prompt?.receipt || (await staffApi<ThermalReceipt>(`/api/orders/${order.id}/receipt`));
    await printGuestReceipt(rec, { paperWidth: prefs.paperWidth });
    toast.success("80mm receipt printed.");
  }

  return (
    <Sheet
      open={Boolean(order)}
      onClose={onClose}
      title={`MoMo Prompt · ${order.tableLabel}`}
      description={`Push a Paystack Mobile Money approval prompt directly to the guest's phone for ${money(order.total, currency)}.`}
    >
      <div className="grid gap-5 pb-2">
        {/* Amount & ordered dish summary */}
        <div className="grid gap-3 rounded-[20px] bg-midnight px-4 py-3.5 text-white">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-wider text-white/60">
                {order.number}
              </p>
              <p className="font-heading text-[16px] font-bold">{order.tableLabel}</p>
            </div>
            <span className="money font-heading text-[24px] font-bold text-lime">
              {money(order.total, currency)}
            </span>
          </div>
          {order.lines && order.lines.length > 0 ? (
            <div className="flex items-center gap-2 border-t border-white/12 pt-2.5">
              <div className="flex shrink-0 items-center -space-x-1.5">
                {order.lines.slice(0, 4).map((ln, idx) => (
                  <span
                    key={`${ln.name}-${idx}`}
                    className="grid h-8 w-8 place-items-center overflow-hidden rounded-full border-2 border-midnight bg-white/10 text-white/55"
                  >
                    {ln.photoUrl ? (
                      <img
                        src={ln.photoUrl}
                        alt={ln.name}
                        width={32}
                        height={32}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <IconImage size={13} />
                    )}
                  </span>
                ))}
              </div>
              <p className="min-w-0 truncate text-[12px] text-white/75">
                {order.lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}
              </p>
            </div>
          ) : null}
        </div>

        {err ? <Alert tone="error">{err}</Alert> : null}

        {!prompt || prompt.chargeStatus === "failed" ? (
          <form onSubmit={sendPrompt} className="grid gap-4" noValidate>
            <Field label="Guest Mobile Money number" hint="Ghana format, e.g. 055 123 4567">
              <Input
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => onPhoneChange(e.target.value)}
                placeholder="055 123 4567"
                maxLength={16}
                data-autofocus
              />
            </Field>

            <div>
              <p className="u-label mb-2">Network</p>
              <div className="grid grid-cols-3 gap-2">
                {MOMO_PROVIDERS.map((net) => {
                  const active = provider === net.id;
                  return (
                    <button
                      key={net.id}
                      type="button"
                      onClick={() => {
                        setProvider(net.id);
                        setProviderPinned(true);
                      }}
                      className={`rounded-[14px] px-3 py-2.5 text-[13px] font-bold transition ${
                        active
                          ? "bg-midnight text-white shadow-sm ring-2 ring-scan"
                          : "bg-[rgba(11,31,51,0.05)] text-midnight hover:bg-[rgba(11,31,51,0.09)]"
                      }`}
                    >
                      {net.short}
                    </button>
                  );
                })}
              </div>
            </div>

            <Switch
              card
              label="Auto-send receipt on approval"
              description="Sends the digital receipt link via WhatsApp / SMS to this MoMo number."
              checked={autoReceipt}
              onChange={setAutoReceipt}
            />

            <Button
              type="submit"
              size="lg"
              block
              loading={busy === "send"}
              leading={<IconSend size={16} />}
            >
              Send MoMo prompt · {money(order.total, currency)}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="ghost"
              block
              loading={busy === "cash"}
              onClick={switchToCash}
            >
              Guest paying Cash instead
            </Button>
          </form>
        ) : prompt.chargeStatus === "success" ? (
          <div className="grid gap-4">
            <div className="rounded-[20px] bg-[#148a4b]/10 p-4 text-center">
              <Badge tone="green">Payment confirmed</Badge>
              <p className="mt-2 font-heading text-[18px] font-bold text-midnight">
                {money(order.total, currency)} received via {providerLabel(prompt.provider)}
              </p>
              <p className="mt-1 text-[13px] text-slate">
                {prompt.phone} · Ref <span className="font-mono">{prompt.reference}</span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="soft"
                leading={<IconPrinter size={15} />}
                onClick={() => printTicketNow(prompt.order)}
              >
                80mm ticket
              </Button>
              <Button variant="soft" leading={<IconReceipt size={15} />} onClick={printReceiptNow}>
                80mm receipt
              </Button>
            </div>

            <Button
              variant="white"
              block
              loading={busy === "receipt-msg"}
              leading={<IconSend size={15} />}
              onClick={resendReceipt}
            >
              Send receipt to {prompt.phone}
            </Button>

            <Button
              variant="primary"
              size="lg"
              block
              leading={<IconCheck size={17} />}
              onClick={onClose}
            >
              Done
            </Button>
          </div>
        ) : (
          /* Waiting for PIN or OTP */
          <div className="grid gap-4">
            <div className="rounded-[20px] bg-[rgba(46,91,255,0.08)] p-4 ring-1 ring-scan/20">
              <div className="flex items-center justify-between gap-2">
                <Badge tone="blue" live>
                  {prompt.chargeStatus === "send_otp" ? "OTP / Voucher needed" : "Waiting for PIN"}
                </Badge>
                <span className="font-mono text-[12px] font-semibold text-midnight">
                  {prompt.phone} · {providerLabel(prompt.provider)}
                </span>
              </div>
              <p className="mt-2.5 text-[14px] leading-5 text-midnight">
                {prompt.displayText ||
                  "Ask the guest to approve the Mobile Money prompt on their phone."}
              </p>
            </div>

            {prompt.chargeStatus === "send_otp" ? (
              <form onSubmit={submitOtp} className="grid gap-3">
                <Field label="Enter guest OTP / voucher code">
                  <Input
                    inputMode="numeric"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\s/g, ""))}
                    placeholder="6-digit voucher or OTP"
                    maxLength={12}
                    data-autofocus
                  />
                </Field>
                <Button type="submit" size="lg" block loading={busy === "otp"}>
                  Confirm voucher / OTP
                </Button>
              </form>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="primary"
                loading={busy === "verify"}
                onClick={() => verifyCurrent(false)}
              >
                Check status
              </Button>
              <Button
                type="button"
                variant="soft"
                loading={busy === "send"}
                onClick={() => sendPrompt()}
              >
                Resend prompt
              </Button>
            </div>

            {prompt.canSimulate ? (
              <Button
                type="button"
                variant="lime"
                block
                loading={busy === "sim"}
                onClick={simulateApproval}
              >
                Simulate MoMo approval ({prompt.paystackMode} mode)
              </Button>
            ) : null}

            <div className="border-t border-[rgba(11,31,51,0.08)] pt-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                block
                loading={busy === "cash"}
                onClick={switchToCash}
              >
                Switch to Cash paid instead
              </Button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
