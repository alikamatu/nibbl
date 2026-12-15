"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  Segmented,
  Select,
  Sheet,
  Stepper,
  Switch,
  useToast,
} from "@/components/ui";
import {
  IconCheck,
  IconImage,
  IconPlus,
  IconPrinter,
  IconReceipt,
  IconSearch,
  IconSend,
} from "@/components/ui/icons";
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
import { useAccess } from "@/lib/rbac";
import {
  printGuestReceipt,
  printKitchenTicket,
  type ThermalKitchenOrder,
  type ThermalReceipt,
} from "@/lib/thermalPrint";
import type { FloorTable } from "./types";

type MenuCategory = { id: string; name: string; active: boolean };
type ModOption = { id: string; name: string; price: number; photoUrl?: string; soldOut?: boolean };
type ModGroup = {
  id: string;
  name: string;
  required: boolean;
  max: number;
  options: ModOption[];
};
type MenuItem = {
  id: string;
  categoryId: string;
  name: string;
  price: number;
  photoUrl?: string;
  photos?: { id: string; url: string }[];
  soldOut: boolean;
  active: boolean;
  trackStock?: boolean;
  stockRemaining?: number;
  lowStockAt?: number;
  modifiers?: ModGroup[];
};

type BasketLine = {
  key: string;
  item: MenuItem;
  qty: number;
  photoUrl?: string;
  modifiers: { groupId: string; optionId: string; name: string; price: number }[];
  notes: string;
};

type PosResult = {
  order: ThermalKitchenOrder & {
    total: number;
    paymentStatus?: string;
    guestPhone?: string;
    cashTendered?: number;
    cashChange?: number;
    lines: (ThermalKitchenOrder["lines"][number] & { photoUrl?: string })[];
  };
  receipt?: ThermalReceipt | null;
  authorizationUrl?: string;
  reference?: string;
  momoPrompt?: MoMoPromptResult | null;
};

type Props = {
  open: boolean;
  initialTableId?: string;
  initialChannel?: "dine_in" | "walk_in" | "phone";
  tables: FloorTable[];
  currency: string;
  restaurantName?: string;
  onClose: () => void;
  onCreated: () => Promise<void>;
};

function itemCover(it: MenuItem): string | undefined {
  return it.photoUrl || it.photos?.[0]?.url;
}

export function PosOrderSheet({
  open,
  initialTableId = "",
  initialChannel,
  tables,
  currency,
  restaurantName,
  onClose,
  onCreated,
}: Props) {
  const toast = useToast();
  const { can } = useAccess();
  const canTakePayment = can("orders.payment");

  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [catId, setCatId] = useState("all");
  const [search, setSearch] = useState("");

  const [channel, setChannel] = useState<"dine_in" | "walk_in" | "phone">(
    initialChannel || (initialTableId ? "dine_in" : "walk_in")
  );
  const [tableId, setTableId] = useState(initialTableId);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [paymentAction, setPaymentAction] = useState<
    "momo_prompt" | "paid_cash" | "paid_card" | "pay_later" | "paystack_link"
  >(canTakePayment ? "momo_prompt" : "pay_later");

  // Direct MoMo Prompt + Cash calculator
  const [momoPhone, setMomoPhone] = useState("");
  const [momoProvider, setMomoProvider] = useState<MoMoProvider>("mtn");
  const [momoPinned, setMomoPinned] = useState(false);
  const [autoReceipt, setAutoReceipt] = useState(true);
  const [cashTenderedStr, setCashTenderedStr] = useState("");
  const [activePrompt, setActivePrompt] = useState<MoMoPromptResult | null>(null);
  const [promptOtp, setPromptOtp] = useState("");
  const [promptBusy, setPromptBusy] = useState("");

  const [basket, setBasket] = useState<BasketLine[]>([]);
  const [pickingItem, setPickingItem] = useState<MenuItem | null>(null);
  const [pickedMods, setPickedMods] = useState<Record<string, string[]>>({});
  const [pickedNote, setPickedNote] = useState("");

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<PosResult | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChannel(initialChannel || (initialTableId ? "dine_in" : "walk_in"));
    setTableId(initialTableId || tables[0]?.table.id || "");
    setGuestName("");
    setGuestPhone("");
    setGuestEmail("");
    setCouponCode("");
    setPaymentAction(canTakePayment ? "momo_prompt" : "pay_later");
    setMomoPhone("");
    setMomoProvider("mtn");
    setMomoPinned(false);
    setAutoReceipt(true);
    setCashTenderedStr("");
    setActivePrompt(null);
    setPromptOtp("");
    setPromptBusy("");
    setBasket([]);
    setPickingItem(null);
    setErr("");
    setResult(null);
    setCopiedLink(false);

    Promise.all([
      staffApi<MenuCategory[]>("/api/categories").catch(() => []),
      staffApi<MenuItem[]>("/api/items").catch(() => []),
    ]).then(([cats, menuItems]) => {
      setCategories((cats || []).filter((c) => c.active !== false));
      setItems((menuItems || []).filter((i) => i.active !== false));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTableId, initialChannel]);

  const verifyPrompt = useCallback(
    async (silent: boolean) => {
      if (
        !activePrompt ||
        activePrompt.chargeStatus === "success" ||
        activePrompt.chargeStatus === "failed"
      ) {
        return;
      }
      if (!silent) setPromptBusy("verify");
      try {
        const res = await staffApi<MoMoPromptResult>("/api/pos/momo/verify", {
          method: "POST",
          body: JSON.stringify({ reference: activePrompt.reference }),
        });
        setActivePrompt(res);
        if (res.chargeStatus === "success") {
          setResult({
            order: res.order as PosResult["order"],
            receipt: res.receipt,
            reference: res.reference,
            momoPrompt: res,
          });
          setActivePrompt(null);
          await onCreated();
          toast.success(`MoMo approved · ${res.order.number} sent to kitchen.`);
        } else if (res.chargeStatus === "failed" && !silent) {
          toast.error(res.displayText || "MoMo prompt was declined or expired.");
        }
      } catch (e) {
        if (!silent) toast.error(errText(e));
      } finally {
        if (!silent) setPromptBusy("");
      }
    },
    [activePrompt, onCreated, toast]
  );

  useEffect(() => {
    if (!open || !activePrompt) return;
    if (activePrompt.chargeStatus === "success" || activePrompt.chargeStatus === "failed") return;
    const t = setInterval(() => void verifyPrompt(true), 3500);
    return () => clearInterval(t);
  }, [open, activePrompt, verifyPrompt]);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (catId !== "all" && it.categoryId !== catId) return false;
      if (q && !it.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, catId, search]);

  const subtotal = useMemo(() => {
    return basket.reduce((sum, ln) => {
      const modSum = ln.modifiers.reduce((ms, m) => ms + m.price, 0);
      return sum + (ln.item.price + modSum) * ln.qty;
    }, 0);
  }, [basket]);

  const cashTenderedMinor = useMemo(() => {
    const n = Number(cashTenderedStr.replace(",", "."));
    if (!cashTenderedStr.trim() || !Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100);
  }, [cashTenderedStr]);
  const cashChangeMinor = cashTenderedMinor >= subtotal ? cashTenderedMinor - subtotal : 0;

  function syncMoMoPhone(raw: string) {
    const clean = raw.replace(/[^\d+\s-]/g, "");
    setMomoPhone(clean);
    if (!momoPinned) {
      const det = detectMoMoProvider(clean);
      if (det) setMomoProvider(det);
    }
  }

  function addItemClick(it: MenuItem) {
    if (it.soldOut || (it.trackStock && (it.stockRemaining ?? 0) <= 0)) return;
    const hasMods = (it.modifiers || []).some((g) => g.options && g.options.length > 0);
    if (hasMods) {
      setPickingItem(it);
      const defaults: Record<string, string[]> = {};
      for (const g of it.modifiers || []) {
        if (g.required && g.options?.length) {
          const firstAvail = g.options.find((o) => !o.soldOut) || g.options[0];
          if (firstAvail) defaults[g.id] = [firstAvail.id];
        }
      }
      setPickedMods(defaults);
      setPickedNote("");
      return;
    }
    addToBasket(it, [], "");
  }

  function addToBasket(
    it: MenuItem,
    mods: { groupId: string; optionId: string; name: string; price: number }[],
    notes: string,
    photoUrl?: string
  ) {
    const key = `${it.id}|${mods
      .map((m) => `${m.groupId}:${m.optionId}`)
      .sort()
      .join(",")}|${notes.trim()}`;
    const linePhoto = photoUrl || itemCover(it);
    setBasket((prev) => {
      const idx = prev.findIndex((l) => l.key === key);
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, qty: Math.min(20, l.qty + 1) } : l));
      }
      return [
        ...prev,
        { key, item: it, qty: 1, photoUrl: linePhoto, modifiers: mods, notes: notes.trim() },
      ];
    });
  }

  function toggleModOption(group: ModGroup, optionId: string) {
    setPickedMods((prev) => {
      const cur = prev[group.id] || [];
      if (group.max === 1) {
        return { ...prev, [group.id]: [optionId] };
      }
      if (cur.includes(optionId)) {
        return { ...prev, [group.id]: cur.filter((id) => id !== optionId) };
      }
      if (group.max > 0 && cur.length >= group.max) {
        return { ...prev, [group.id]: [...cur.slice(1), optionId] };
      }
      return { ...prev, [group.id]: [...cur, optionId] };
    });
  }

  function confirmPickedItem() {
    if (!pickingItem) return;
    const chosen: { groupId: string; optionId: string; name: string; price: number }[] = [];
    let pickedPhoto: string | undefined;
    for (const g of pickingItem.modifiers || []) {
      const ids = pickedMods[g.id] || [];
      if (g.required && ids.length === 0) {
        toast.error(`Select an option for ${g.name}.`);
        return;
      }
      for (const oid of ids) {
        const opt = g.options.find((o) => o.id === oid);
        if (opt) {
          chosen.push({ groupId: g.id, optionId: opt.id, name: opt.name, price: opt.price || 0 });
          if (opt.photoUrl) pickedPhoto = opt.photoUrl;
        }
      }
    }
    addToBasket(pickingItem, chosen, pickedNote, pickedPhoto);
    setPickingItem(null);
  }

  function updateQty(key: string, next: number) {
    setBasket((prev) =>
      next <= 0
        ? prev.filter((l) => l.key !== key)
        : prev.map((l) => (l.key === key ? { ...l, qty: next } : l))
    );
  }

  async function submitOrder(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (basket.length === 0) {
      setErr("Add at least one item before sending the order.");
      return;
    }
    if (channel === "dine_in" && !tableId) {
      setErr("Choose a table for this dine-in order.");
      return;
    }
    if (channel === "phone" && !guestName.trim() && !guestPhone.trim()) {
      setErr("Add a caller name or phone number for phone orders.");
      return;
    }
    const effectiveAction = canTakePayment
      ? paymentAction
      : paymentAction === "momo_prompt" ||
          paymentAction === "paid_cash" ||
          paymentAction === "paid_card"
        ? "pay_later"
        : paymentAction;

    const effectiveMoMo = normalizeMoMoDigits(momoPhone || guestPhone);
    if (effectiveAction === "momo_prompt") {
      if (effectiveMoMo.length !== 10 || !effectiveMoMo.startsWith("0")) {
        setErr("Enter a valid 10-digit Ghana MoMo number (e.g. 0551234567).");
        return;
      }
    }
    if (effectiveAction === "paid_cash" && cashTenderedMinor > 0 && cashTenderedMinor < subtotal) {
      setErr("Cash tendered is less than the order total.");
      return;
    }

    setBusy(true);
    try {
      const res = await staffApi<PosResult>("/api/pos/orders", {
        method: "POST",
        body: JSON.stringify({
          channel,
          tableId: channel === "dine_in" ? tableId : "",
          guestName: guestName.trim(),
          guestPhone: (guestPhone.trim() || effectiveMoMo).trim(),
          guestEmail: guestEmail.trim(),
          couponCode: couponCode.trim(),
          paymentAction: effectiveAction,
          momoPhone: effectiveAction === "momo_prompt" ? effectiveMoMo : "",
          momoProvider: effectiveAction === "momo_prompt" ? momoProvider : "",
          cashTendered: effectiveAction === "paid_cash" ? cashTenderedMinor : 0,
          autoSendReceipt: effectiveAction === "momo_prompt" ? autoReceipt : false,
          lines: basket.map((ln) => ({
            itemId: ln.item.id,
            qty: ln.qty,
            modifiers: ln.modifiers.map((m) => ({ groupId: m.groupId, optionId: m.optionId })),
            notes: ln.notes,
          })),
        }),
      });
      if (res.momoPrompt && res.momoPrompt.chargeStatus !== "success") {
        setActivePrompt(res.momoPrompt);
        setPromptOtp("");
        toast.info(
          `MoMo prompt sent to ${res.momoPrompt.phone} (${providerLabel(res.momoPrompt.provider)}).`
        );
      } else {
        setResult(res);
        await onCreated();
        toast.success(`Order ${res.order.number} sent to the kitchen.`);
      }
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!activePrompt || !promptOtp.trim()) return;
    setPromptBusy("otp");
    try {
      const res = await staffApi<MoMoPromptResult>("/api/pos/momo/otp", {
        method: "POST",
        body: JSON.stringify({ reference: activePrompt.reference, otp: promptOtp.trim() }),
      });
      setActivePrompt(res);
      if (res.chargeStatus === "success") {
        setResult({
          order: res.order as PosResult["order"],
          receipt: res.receipt,
          reference: res.reference,
          momoPrompt: res,
        });
        setActivePrompt(null);
        await onCreated();
        toast.success(`MoMo confirmed · ${res.order.number} sent to kitchen.`);
      }
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function resendPrompt() {
    if (!activePrompt) return;
    setPromptBusy("resend");
    try {
      const res = await staffApi<MoMoPromptResult>(
        `/api/orders/${activePrompt.order.id}/momo-prompt`,
        {
          method: "POST",
          body: JSON.stringify({
            phone: activePrompt.phone,
            provider: activePrompt.provider,
            autoSendReceipt: autoReceipt,
          }),
        }
      );
      setActivePrompt(res);
      setPromptOtp("");
      toast.info(`Resent MoMo prompt to ${res.phone}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function simulatePrompt() {
    if (!activePrompt) return;
    setPromptBusy("sim");
    try {
      const res = await staffApi<MoMoPromptResult>("/api/pos/momo/simulate", {
        method: "POST",
        body: JSON.stringify({ reference: activePrompt.reference }),
      });
      setResult({
        order: res.order as PosResult["order"],
        receipt: res.receipt,
        reference: res.reference,
        momoPrompt: res,
      });
      setActivePrompt(null);
      await onCreated();
      toast.success(`Simulated MoMo approval · ${res.order.number} sent to kitchen.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function switchToCash() {
    if (!activePrompt) return;
    setPromptBusy("cash");
    try {
      const res = await staffApi<{ order: PosResult["order"]; receipt?: ThermalReceipt | null }>(
        `/api/orders/${activePrompt.order.id}/settle-cash`,
        { method: "POST", body: JSON.stringify({ cashTendered: 0 }) }
      );
      setResult({ order: res.order, receipt: res.receipt });
      setActivePrompt(null);
      await onCreated();
      toast.success(`${res.order.number} settled in Cash.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function keepAsOpenTab() {
    if (!activePrompt) return;
    setPromptBusy("tab");
    try {
      const ord = await staffApi<PosResult["order"]>(
        `/api/orders/${activePrompt.order.id}/open-tab`,
        { method: "POST", body: "{}" }
      );
      setResult({ order: ord });
      setActivePrompt(null);
      await onCreated();
      toast.success(`${ord.number} opened as Pay Later tab.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function cancelPrompt() {
    if (!activePrompt) return;
    setPromptBusy("cancel");
    try {
      await staffApi(`/api/orders/${activePrompt.order.id}/cancel`, { method: "POST", body: "{}" });
      setActivePrompt(null);
      await onCreated();
      toast.info(`Order ${activePrompt.order.number} cancelled.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function copyPayLink() {
    if (!result?.authorizationUrl) return;
    try {
      await navigator.clipboard.writeText(result.authorizationUrl);
      setCopiedLink(true);
      toast.success("Paystack payment link copied.");
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      toast.error("Couldn't copy payment link.");
    }
  }

  async function sendResultReceipt() {
    if (!result) return;
    const phone = result.momoPrompt?.phone || result.order.guestPhone || momoPhone || guestPhone;
    if (!phone.trim()) return;
    setPromptBusy("send-rec");
    try {
      await staffApi(`/api/orders/${result.order.id}/send-receipt`, {
        method: "POST",
        body: JSON.stringify({ phone: phone.trim() }),
      });
      toast.success(`Receipt sent to ${phone.trim()}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="New POS order">
      {activePrompt ? (
        <div className="grid gap-4 pb-2">
          <div className="rounded-[24px] bg-midnight p-5 text-white">
            <div className="flex items-center justify-between gap-2">
              <Badge
                tone={activePrompt.chargeStatus === "failed" ? "red" : "lime"}
                live={activePrompt.chargeStatus !== "failed"}
              >
                {activePrompt.chargeStatus === "send_otp"
                  ? "OTP / Voucher needed"
                  : activePrompt.chargeStatus === "failed"
                    ? "MoMo declined"
                    : "Waiting for MoMo PIN…"}
              </Badge>
              <span className="money font-heading text-[22px] font-bold text-lime">
                {money(activePrompt.order.total, currency)}
              </span>
            </div>
            <p className="mt-3 font-heading text-[18px] font-bold">
              {activePrompt.order.number} · {activePrompt.phone} (
              {providerLabel(activePrompt.provider)})
            </p>
            <p className="mt-1 text-[13.5px] text-white/75">
              {activePrompt.displayText ||
                "Ask the guest to enter their Mobile Money PIN on their handset. Order goes straight to the kitchen once approved."}
            </p>
          </div>

          {activePrompt.chargeStatus === "send_otp" ? (
            <form onSubmit={submitOtp} className="grid gap-3">
              <Field label="Enter guest OTP / voucher code">
                <Input
                  inputMode="numeric"
                  value={promptOtp}
                  onChange={(e) => setPromptOtp(e.target.value.replace(/\s/g, ""))}
                  placeholder="6-digit voucher or OTP"
                  maxLength={12}
                  data-autofocus
                />
              </Field>
              <Button type="submit" size="lg" block loading={promptBusy === "otp"}>
                Confirm voucher / OTP
              </Button>
            </form>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="primary"
              loading={promptBusy === "verify"}
              onClick={() => verifyPrompt(false)}
            >
              Check status
            </Button>
            <Button
              type="button"
              variant="soft"
              loading={promptBusy === "resend"}
              onClick={resendPrompt}
            >
              Resend prompt
            </Button>
          </div>

          {activePrompt.canSimulate ? (
            <Button
              type="button"
              variant="lime"
              block
              loading={promptBusy === "sim"}
              onClick={simulatePrompt}
            >
              Simulate MoMo approval ({activePrompt.paystackMode} mode)
            </Button>
          ) : null}

          <div className="grid grid-cols-3 gap-2 border-t border-[rgba(11,31,51,0.08)] pt-3">
            <Button
              size="sm"
              variant="white"
              loading={promptBusy === "cash"}
              onClick={switchToCash}
            >
              Switch to Cash
            </Button>
            <Button size="sm" variant="soft" loading={promptBusy === "tab"} onClick={keepAsOpenTab}>
              Open tab
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={promptBusy === "cancel"}
              onClick={cancelPrompt}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : result ? (
        <div className="grid gap-5">
          <div className="rounded-[24px] bg-midnight p-6 text-center text-white">
            <p className="label text-lime">Order confirmed</p>
            <p className="mt-2 font-mono text-[26px] font-bold">{result.order.number}</p>
            <p className="mt-1 text-[14px] text-white/80">
              {result.order.tableLabel} · {money(result.order.total, currency)}
            </p>
            {result.order.cashTendered && result.order.cashTendered > 0 ? (
              <p className="mt-2 inline-flex rounded-full bg-white/10 px-3 py-1 font-mono text-[12.5px] font-bold text-lime">
                Cash {money(result.order.cashTendered, currency)} · Change due:{" "}
                {money(result.order.cashChange || 0, currency)}
              </p>
            ) : null}
            {result.order.lines?.length ? (
              <div className="mt-4 flex justify-center -space-x-2">
                {result.order.lines.slice(0, 5).map((ln, idx) => (
                  <span
                    key={ln.id || idx}
                    className="grid h-10 w-10 place-items-center overflow-hidden rounded-full border-2 border-midnight bg-white/10 text-white/60"
                  >
                    {ln.photoUrl ? (
                      <img
                        src={ln.photoUrl}
                        alt={ln.name}
                        width={40}
                        height={40}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <IconImage size={15} />
                    )}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          {result.authorizationUrl ? (
            <Alert tone="info" title="Paystack payment link ready">
              Send this link to the guest so they can pay by Card or Mobile Money. The order enters
              the kitchen automatically once paid.
            </Alert>
          ) : (
            <Alert tone="success" title="Live on Kitchen Display & Orders">
              {result.receipt
                ? `Paid immediately · Receipt ${result.receipt.number} issued.`
                : "Tab opened (Pay at counter)."}
            </Alert>
          )}

          <div className="grid gap-2">
            {result.authorizationUrl ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  variant="primary"
                  leading={copiedLink ? <IconCheck size={16} /> : undefined}
                  onClick={copyPayLink}
                >
                  {copiedLink ? "Link copied" : "Copy payment link"}
                </Button>
                <Button
                  variant="white"
                  onClick={() => window.open(result.authorizationUrl, "_blank", "noopener")}
                >
                  Open Paystack
                </Button>
              </div>
            ) : null}

            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                variant="white"
                leading={<IconPrinter size={16} />}
                onClick={async () => {
                  const prefs = loadKitchenPrefs();
                  await printKitchenTicket(result.order, {
                    restaurantName,
                    paperWidth: prefs.paperWidth,
                    reprint: false,
                    copies: prefs.copies,
                  });
                  await staffApi(`/api/orders/${result.order.id}/printed`, {
                    method: "POST",
                    body: "{}",
                  }).catch(() => {});
                  toast.success("80mm kitchen ticket printed.");
                }}
              >
                Print 80mm ticket
              </Button>
              <Button
                variant="soft"
                leading={<IconReceipt size={16} />}
                onClick={async () => {
                  const prefs = loadKitchenPrefs();
                  const rec =
                    result.receipt ||
                    (await staffApi<ThermalReceipt>(`/api/orders/${result.order.id}/receipt`));
                  await printGuestReceipt(rec, { paperWidth: prefs.paperWidth });
                  toast.success("80mm guest receipt printed.");
                }}
              >
                Print 80mm receipt
              </Button>
            </div>

            {result.receipt && (result.momoPrompt?.phone || result.order.guestPhone) ? (
              <Button
                variant="lime"
                block
                loading={promptBusy === "send-rec"}
                leading={<IconSend size={15} />}
                onClick={sendResultReceipt}
              >
                Send receipt to {result.momoPrompt?.phone || result.order.guestPhone}
              </Button>
            ) : null}
          </div>

          <div className="flex gap-2">
            <Button
              variant="ghost"
              className="flex-1"
              onClick={() => {
                setResult(null);
                setBasket([]);
                setGuestName("");
                setGuestPhone("");
                setMomoPhone("");
                setGuestEmail("");
                setCouponCode("");
                setCashTenderedStr("");
              }}
            >
              Take another order
            </Button>
            <Button variant="dark" className="flex-1" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submitOrder} className="grid gap-5" noValidate>
          <div className="grid gap-2">
            <p className="u-label">Order channel</p>
            <Segmented
              label="Order channel"
              value={channel}
              onChange={(c) => setChannel(c as "dine_in" | "walk_in" | "phone")}
              options={[
                { value: "dine_in", label: "Dine-in" },
                { value: "walk_in", label: "Walk-in" },
                { value: "phone", label: "Phone" },
              ]}
            />
          </div>

          {channel === "dine_in" ? (
            <Field label="Table">
              <Select
                value={tableId}
                onChange={setTableId}
                placeholder="Choose a table"
                options={tables.map((t) => ({
                  value: t.table.id,
                  label: `${t.table.label} (${t.table.seats || 4} seats · ${t.state})`,
                }))}
              />
            </Field>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Guest name" optional={channel !== "phone"}>
              <Input
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Ama Mensah"
                maxLength={60}
              />
            </Field>
            <Field label="Phone" optional={channel !== "phone"}>
              <Input
                type="tel"
                value={guestPhone}
                onChange={(e) => {
                  const v = e.target.value;
                  setGuestPhone(v);
                  if (!momoPhone || momoPhone === guestPhone) {
                    syncMoMoPhone(v);
                  }
                }}
                placeholder="055 123 4567"
                maxLength={24}
              />
            </Field>
          </div>

          {/* Photo-rich menu picker */}
          <div className="grid gap-3 rounded-2xl border border-[rgba(11,31,51,0.08)] bg-[#f6f8fb] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="label text-scan">Add items</p>
              <span className="text-[12px] text-slate">Tap a dish to add</span>
            </div>

            <Input
              start={<IconSearch size={16} />}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes…"
            />

            {categories.length > 0 ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setCatId("all")}
                  className={`shrink-0 rounded-full px-3 py-1 text-[12.5px] font-semibold ${
                    catId === "all"
                      ? "bg-midnight text-white"
                      : "bg-white text-midnight hover:bg-black/5"
                  }`}
                >
                  All
                </button>
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCatId(c.id)}
                    className={`shrink-0 rounded-full px-3 py-1 text-[12.5px] font-semibold ${
                      catId === c.id
                        ? "bg-midnight text-white"
                        : "bg-white text-midnight hover:bg-black/5"
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Inline modifier picker with live dish & flavor photo preview */}
            {pickingItem ? (
              <div className="grid gap-3 rounded-2xl border-2 border-scan bg-white p-3.5">
                {(() => {
                  let preview = itemCover(pickingItem);
                  for (const g of pickingItem.modifiers || []) {
                    for (const oid of pickedMods[g.id] || []) {
                      const opt = g.options.find((o) => o.id === oid);
                      if (opt?.photoUrl) preview = opt.photoUrl;
                    }
                  }
                  return preview ? (
                    <div className="aspect-[16/9] w-full overflow-hidden rounded-xl bg-[#eef2f7]">
                      <img
                        src={preview}
                        alt={pickingItem.name}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  ) : null;
                })()}
                <div className="flex items-center justify-between gap-2">
                  <p className="font-heading text-[15px] font-bold">{pickingItem.name}</p>
                  <Button size="sm" variant="ghost" onClick={() => setPickingItem(null)}>
                    Cancel
                  </Button>
                </div>
                {(pickingItem.modifiers || []).map((g) => (
                  <div key={g.id} className="grid gap-1.5">
                    <p className="text-[12.5px] font-semibold text-midnight">
                      {g.name}{" "}
                      {g.required ? (
                        <Badge tone="blue">Required</Badge>
                      ) : (
                        <span className="font-normal text-slate">(Optional)</span>
                      )}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(g.options || []).map((opt) => {
                        const selected = (pickedMods[g.id] || []).includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={opt.soldOut}
                            onClick={() => toggleModOption(g, opt.id)}
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-semibold transition ${
                              selected
                                ? "bg-scan text-white"
                                : "bg-[#f6f8fb] text-midnight hover:bg-black/10"
                            } ${opt.soldOut ? "opacity-40 line-through" : ""}`}
                          >
                            {opt.photoUrl ? (
                              <img
                                src={opt.photoUrl}
                                alt=""
                                width={20}
                                height={20}
                                className="h-5 w-5 rounded-full object-cover"
                              />
                            ) : null}
                            <span>
                              {opt.name}
                              {opt.price > 0 ? ` +${money(opt.price, currency)}` : ""}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <Input
                  value={pickedNote}
                  onChange={(e) => setPickedNote(e.target.value)}
                  placeholder="Kitchen note (e.g. no onions, extra spicy)…"
                  maxLength={120}
                />
                <Button size="sm" variant="primary" onClick={confirmPickedItem}>
                  Add to order
                </Button>
              </div>
            ) : (
              <div className="grid max-h-[260px] grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                {visibleItems.map((it) => {
                  const thumb = itemCover(it);
                  const rem = it.stockRemaining ?? 0;
                  const isOut = Boolean(it.soldOut || (it.trackStock && rem <= 0));
                  const isLow = Boolean(
                    !isOut && it.trackStock && rem > 0 && rem <= (it.lowStockAt || 3)
                  );
                  return (
                    <button
                      key={it.id}
                      type="button"
                      disabled={isOut}
                      onClick={() => addItemClick(it)}
                      className={`flex items-center gap-2.5 rounded-xl bg-white p-2 text-left shadow-[0_1px_2px_rgba(11,31,51,0.06)] transition hover:bg-scan/5 ${
                        isOut ? "opacity-45" : ""
                      }`}
                    >
                      <span className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-[10px] bg-[#eef2f7] text-slate/45">
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={it.name}
                            width={48}
                            height={48}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <IconImage size={18} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold text-midnight">
                          {it.name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <span className="money text-[12px] text-slate">
                            {isOut ? "Sold out" : money(it.price, currency)}
                          </span>
                          {isLow ? (
                            <span className="rounded-full bg-[#fef3c7] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#92400e]">
                              {rem} left
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-scan/10 text-scan">
                        <IconPlus size={14} />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Basket with dish thumbnails */}
          {basket.length > 0 ? (
            <div className="grid gap-2.5 rounded-2xl border border-[rgba(11,31,51,0.1)] bg-white p-4">
              <div className="flex items-center justify-between">
                <p className="label text-slate">
                  Order items ({basket.reduce((s, l) => s + l.qty, 0)})
                </p>
                <span className="money font-heading text-[16px] font-bold">
                  {money(subtotal, currency)}
                </span>
              </div>
              <ul className="grid gap-2.5">
                {basket.map((ln) => {
                  const unit = ln.item.price + ln.modifiers.reduce((s, m) => s + m.price, 0);
                  const thumb = ln.photoUrl || itemCover(ln.item);
                  return (
                    <li
                      key={ln.key}
                      className="flex items-center gap-2.5 border-t border-[rgba(11,31,51,0.06)] pt-2.5"
                    >
                      <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[10px] bg-[#eef2f7] text-slate/45">
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={ln.item.name}
                            width={40}
                            height={40}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <IconImage size={16} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-semibold">{ln.item.name}</p>
                        {ln.modifiers.length > 0 ? (
                          <p className="truncate text-[12px] text-slate">
                            {ln.modifiers.map((m) => m.name).join(", ")}
                          </p>
                        ) : null}
                        {ln.notes ? (
                          <p className="text-[11.5px] font-medium text-[#92400e]">
                            Note: {ln.notes}
                          </p>
                        ) : null}
                      </div>
                      <span className="money shrink-0 text-[13px] text-slate">
                        {money(unit * ln.qty, currency)}
                      </span>
                      <Stepper
                        size="sm"
                        label={`Qty ${ln.item.name}`}
                        value={ln.qty}
                        min={0}
                        max={20}
                        onChange={(n) => updateQty(ln.key, n)}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Coupon code" optional>
              <Input
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value.toUpperCase().replace(/\s/g, ""))}
                placeholder="FRIDAY15"
                className="font-mono uppercase tracking-wider"
              />
            </Field>
            <Field label="Payment">
              <Select
                value={paymentAction}
                onChange={(v) =>
                  setPaymentAction(
                    v as "momo_prompt" | "paid_cash" | "paid_card" | "pay_later" | "paystack_link"
                  )
                }
                options={[
                  ...(canTakePayment
                    ? [
                        { value: "momo_prompt", label: "MoMo Prompt (Paystack)" },
                        { value: "paid_cash", label: "Cash (0% fee)" },
                        { value: "paid_card", label: "Card terminal (POS)" },
                      ]
                    : []),
                  { value: "pay_later", label: "Open tab · Pay later" },
                  { value: "paystack_link", label: "Paystack payment link" },
                ]}
              />
            </Field>
          </div>

          {paymentAction === "momo_prompt" && canTakePayment ? (
            <div className="grid gap-3 rounded-2xl bg-[rgba(11,31,51,0.035)] p-3.5">
              <Field label="Guest MoMo number" hint="Prompt goes straight to their phone">
                <Input
                  type="tel"
                  inputMode="tel"
                  value={momoPhone}
                  onChange={(e) => syncMoMoPhone(e.target.value)}
                  placeholder="055 123 4567"
                  maxLength={16}
                />
              </Field>
              <div className="grid grid-cols-3 gap-1.5">
                {MOMO_PROVIDERS.map((net) => {
                  const active = momoProvider === net.id;
                  return (
                    <button
                      key={net.id}
                      type="button"
                      onClick={() => {
                        setMomoProvider(net.id);
                        setMomoPinned(true);
                      }}
                      className={`rounded-xl px-3 py-2 text-[12.5px] font-bold transition ${
                        active
                          ? "bg-midnight text-white ring-2 ring-scan"
                          : "bg-white text-midnight hover:bg-black/5"
                      }`}
                    >
                      {net.short}
                    </button>
                  );
                })}
              </div>
              <Switch
                label={
                  <span className="text-[12.5px] font-medium">
                    Auto-send receipt via WhatsApp / SMS
                  </span>
                }
                checked={autoReceipt}
                onChange={setAutoReceipt}
              />
            </div>
          ) : null}

          {paymentAction === "paid_cash" && canTakePayment ? (
            <div className="grid gap-2.5 rounded-2xl bg-[rgba(11,31,51,0.035)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-midnight">
                  Cash tendered (optional)
                </span>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setCashTenderedStr(subtotal > 0 ? (subtotal / 100).toFixed(2) : "")
                    }
                    className="rounded-full bg-white px-2.5 py-1 text-[11.5px] font-bold text-midnight shadow-sm"
                  >
                    Exact
                  </button>
                  {[50, 100, 200, 500].map((bill) => (
                    <button
                      key={bill}
                      type="button"
                      onClick={() => setCashTenderedStr(String(bill))}
                      className={`rounded-full px-2.5 py-1 font-mono text-[11.5px] font-bold ${
                        cashTenderedMinor === bill * 100
                          ? "bg-midnight text-white"
                          : "bg-white text-midnight shadow-sm"
                      }`}
                    >
                      {bill}
                    </button>
                  ))}
                </div>
              </div>
              <Input
                prefix={currency}
                inputMode="decimal"
                value={cashTenderedStr}
                onChange={(e) => setCashTenderedStr(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder="Amount received from guest"
                maxLength={10}
              />
              {cashTenderedMinor > 0 ? (
                <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-[13px] shadow-sm">
                  <span className="text-slate">
                    {cashTenderedMinor < subtotal ? "Short by" : "Change due"}
                  </span>
                  <span
                    className={`font-mono text-[15px] font-bold ${
                      cashTenderedMinor < subtotal ? "text-alert" : "text-[#148a4b]"
                    }`}
                  >
                    {money(
                      cashTenderedMinor < subtotal ? subtotal - cashTenderedMinor : cashChangeMinor,
                      currency
                    )}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {paymentAction === "paystack_link" ? (
            <Field label="Guest email (for Paystack receipt)" optional>
              <Input
                type="email"
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
                placeholder="guest@example.com"
              />
            </Field>
          ) : null}

          {err ? <Alert tone="error">{err}</Alert> : null}

          <Button type="submit" size="lg" block loading={busy} disabled={basket.length === 0}>
            {paymentAction === "momo_prompt" && canTakePayment
              ? `Send MoMo prompt · ${money(subtotal, currency)}`
              : paymentAction === "paystack_link"
                ? `Create Paystack link · ${money(subtotal, currency)}`
                : paymentAction === "paid_cash" && canTakePayment
                  ? `Collect cash & fire · ${money(subtotal, currency)}`
                  : paymentAction.startsWith("paid_") && canTakePayment
                    ? `Record payment & send to kitchen · ${money(subtotal, currency)}`
                    : `Send order to kitchen · ${money(subtotal, currency)}`}
          </Button>
        </form>
      )}
    </Sheet>
  );
}
