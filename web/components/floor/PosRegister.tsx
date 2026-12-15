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
  Skeleton,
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
  description?: string;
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

function itemCoverPhoto(it: MenuItem): string | undefined {
  return it.photoUrl || it.photos?.[0]?.url;
}

type PosResult = {
  order: ThermalKitchenOrder & {
    total: number;
    paymentStatus?: string;
    guestPhone?: string;
    cashTendered?: number;
    cashChange?: number;
  };
  receipt?: ThermalReceipt | null;
  authorizationUrl?: string;
  reference?: string;
  momoPrompt?: MoMoPromptResult | null;
};

type Props = {
  tables: FloorTable[];
  currency: string;
  restaurantName?: string;
  initialTableId?: string;
  initialChannel?: "dine_in" | "walk_in" | "phone";
  onCreated: () => Promise<void>;
  onDone?: () => void;
};

const TIP_PCTS = [0, 5, 10, 15];

export function PosRegister({
  tables,
  currency,
  restaurantName,
  initialTableId = "",
  initialChannel,
  onCreated,
}: Props) {
  const toast = useToast();
  const { can } = useAccess();

  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const [catId, setCatId] = useState("all");
  const [search, setSearch] = useState("");

  const [channel, setChannel] = useState<"dine_in" | "walk_in" | "phone">(
    initialChannel || (initialTableId ? "dine_in" : "walk_in")
  );
  const [tableId, setTableId] = useState(initialTableId || tables[0]?.table.id || "");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [tipPct, setTipPct] = useState(0);
  const [paymentAction, setPaymentAction] = useState<
    "pay_later" | "paid_cash" | "momo_prompt" | "paid_card" | "paystack_link"
  >("momo_prompt");

  // Direct Paystack MoMo Prompt state
  const [momoPhone, setMomoPhone] = useState("");
  const [momoProvider, setMomoProvider] = useState<MoMoProvider>("mtn");
  const [momoProviderPinned, setMomoProviderPinned] = useState(false);
  const [autoSendReceipt, setAutoSendReceipt] = useState(true);
  const [activePrompt, setActivePrompt] = useState<MoMoPromptResult | null>(null);
  const [promptOtp, setPromptOtp] = useState("");
  const [promptBusy, setPromptBusy] = useState("");

  // Cash tendered & change calculator
  const [cashTenderedStr, setCashTenderedStr] = useState("");

  const [basket, setBasket] = useState<BasketLine[]>([]);
  const [pickingItem, setPickingItem] = useState<MenuItem | null>(null);
  const [pickedMods, setPickedMods] = useState<Record<string, string[]>>({});
  const [pickedNote, setPickedNote] = useState("");

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [lastResult, setLastResult] = useState<PosResult | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (initialTableId) {
      setTableId(initialTableId);
      setChannel("dine_in");
    } else if (initialChannel) {
      setChannel(initialChannel);
    }
  }, [initialTableId, initialChannel]);

  useEffect(() => {
    if (!tableId && tables.length > 0) setTableId(tables[0].table.id);
  }, [tableId, tables]);

  useEffect(() => {
    const fetchMenu = () => {
      Promise.all([
        staffApi<MenuCategory[]>("/api/categories").catch(() => []),
        staffApi<MenuItem[]>("/api/items").catch(() => []),
      ]).then(([cats, menuItems]) => {
        setCategories((cats || []).filter((c) => c.active !== false));
        setItems((menuItems || []).filter((i) => i.active !== false));
      });
    };
    fetchMenu();
    const onLive = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: string }>).detail;
      if (detail?.type === "menu.changed") {
        fetchMenu();
      }
    };
    window.addEventListener("nibbl:live", onLive);
    return () => window.removeEventListener("nibbl:live", onLive);
  }, []);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items || []).filter((it) => {
      if (catId !== "all" && it.categoryId !== catId) return false;
      if (q && !it.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, catId, search]);

  const itemQtyMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const ln of basket) {
      m.set(ln.item.id, (m.get(ln.item.id) || 0) + ln.qty);
    }
    return m;
  }, [basket]);

  const subtotal = useMemo(() => {
    return basket.reduce((sum, ln) => {
      const modSum = ln.modifiers.reduce((ms, m) => ms + m.price, 0);
      return sum + (ln.item.price + modSum) * ln.qty;
    }, 0);
  }, [basket]);

  const tipAmount = tipPct > 0 ? Math.round((subtotal * tipPct) / 100) : 0;
  const estTotal = subtotal + tipAmount;
  const cashTenderedMinor = useMemo(() => {
    const num = Number(cashTenderedStr.replace(",", "."));
    if (!cashTenderedStr.trim() || !Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100);
  }, [cashTenderedStr]);
  const cashChangeMinor = cashTenderedMinor >= estTotal ? cashTenderedMinor - estTotal : 0;

  function syncMoMoPhoneInput(raw: string) {
    const clean = raw.replace(/[^\d+\s-]/g, "");
    setMomoPhone(clean);
    if (!momoProviderPinned) {
      const det = detectMoMoProvider(clean);
      if (det) setMomoProvider(det);
    }
  }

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
          setLastResult({
            order: res.order,
            receipt: res.receipt,
            reference: res.reference,
            momoPrompt: res,
          });
          setActivePrompt(null);
          await onCreated();
          toast.success(`MoMo approved! Order ${res.order.number} is now live in the kitchen.`);
        } else if (res.chargeStatus === "failed" && !silent) {
          toast.error(res.displayText || "MoMo prompt was declined or timed out.");
        }
      } catch (e) {
        if (!silent) toast.error(errText(e));
      } finally {
        if (!silent) setPromptBusy("");
      }
    },
    [activePrompt, onCreated, toast]
  );

  // Auto-poll Paystack verify while waiting for the guest to approve the MoMo PIN prompt.
  useEffect(() => {
    if (!activePrompt) return;
    if (activePrompt.chargeStatus === "success" || activePrompt.chargeStatus === "failed") return;
    const t = setInterval(() => {
      void verifyPrompt(true);
    }, 3500);
    return () => clearInterval(t);
  }, [activePrompt, verifyPrompt]);

  function addItemClick(it: MenuItem) {
    if (it.soldOut || (it.trackStock && (it.stockRemaining ?? 0) <= 0)) return;
    if (it.trackStock && (itemQtyMap.get(it.id) || 0) >= (it.stockRemaining ?? 0)) {
      toast.error(`Only ${it.stockRemaining} left of ${it.name} today.`);
      return;
    }
    setLastResult(null);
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
    const linePhoto = photoUrl || itemCoverPhoto(it);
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
      if (group.max === 1) return { ...prev, [group.id]: [optionId] };
      if (cur.includes(optionId))
        return { ...prev, [group.id]: cur.filter((id) => id !== optionId) };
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
      setErr("Tap dishes on the left to build the order.");
      return;
    }
    if (channel === "dine_in" && !tableId) {
      setErr("Choose a table for this dine-in order.");
      return;
    }
    if (channel === "phone" && !guestName.trim() && !guestPhone.trim()) {
      setErr("Enter a caller name or phone number for phone orders.");
      return;
    }
    const effectiveAction = canTakePayment
      ? paymentAction
      : paymentAction === "paid_cash" ||
          paymentAction === "momo_prompt" ||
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
    if (effectiveAction === "paid_cash" && cashTenderedMinor > 0 && cashTenderedMinor < estTotal) {
      setErr("Cash tendered is less than the total due.");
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
          tip: tipAmount,
          paymentAction: effectiveAction,
          momoPhone: effectiveAction === "momo_prompt" ? effectiveMoMo : "",
          momoProvider: effectiveAction === "momo_prompt" ? momoProvider : "",
          cashTendered: effectiveAction === "paid_cash" ? cashTenderedMinor : 0,
          autoSendReceipt: effectiveAction === "momo_prompt" ? autoSendReceipt : false,
          lines: basket.map((ln) => ({
            itemId: ln.item.id,
            qty: ln.qty,
            modifiers: ln.modifiers.map((m) => ({ groupId: m.groupId, optionId: m.optionId })),
            notes: ln.notes,
          })),
        }),
      });
      setBasket([]);
      setCouponCode("");
      setTipPct(0);
      setCashTenderedStr("");
      if (res.momoPrompt && res.momoPrompt.chargeStatus !== "success") {
        setActivePrompt(res.momoPrompt);
        setLastResult(null);
        setPromptOtp("");
        toast.info(
          `MoMo prompt pushed to ${res.momoPrompt.phone} (${providerLabel(res.momoPrompt.provider)}).`
        );
      } else {
        setActivePrompt(null);
        setLastResult(res);
        await onCreated();
        toast.success(
          effectiveAction === "paid_cash"
            ? `Cash collected · ${res.order.number} sent to kitchen.`
            : effectiveAction === "momo_prompt"
              ? `MoMo confirmed · ${res.order.number} sent to kitchen.`
              : `Order ${res.order.number} sent to the kitchen.`
        );
      }
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitPromptOtp() {
    if (!activePrompt || !promptOtp.trim()) return;
    setPromptBusy("otp");
    try {
      const res = await staffApi<MoMoPromptResult>("/api/pos/momo/otp", {
        method: "POST",
        body: JSON.stringify({ reference: activePrompt.reference, otp: promptOtp.trim() }),
      });
      setActivePrompt(res);
      if (res.chargeStatus === "success") {
        setLastResult({
          order: res.order,
          receipt: res.receipt,
          reference: res.reference,
          momoPrompt: res,
        });
        setActivePrompt(null);
        await onCreated();
        toast.success(`MoMo confirmed · ${res.order.number} sent to kitchen.`);
      } else if (res.chargeStatus === "failed") {
        toast.error(res.displayText || "Voucher / OTP was declined.");
      }
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function resendActivePrompt() {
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
            autoSendReceipt,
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

  async function simulateActivePrompt() {
    if (!activePrompt) return;
    setPromptBusy("sim");
    try {
      const res = await staffApi<MoMoPromptResult>("/api/pos/momo/simulate", {
        method: "POST",
        body: JSON.stringify({ reference: activePrompt.reference }),
      });
      setLastResult({
        order: res.order,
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

  async function switchActiveToCash() {
    if (!activePrompt) return;
    setPromptBusy("cash");
    try {
      const res = await staffApi<{ order: PosResult["order"]; receipt?: ThermalReceipt | null }>(
        `/api/orders/${activePrompt.order.id}/settle-cash`,
        { method: "POST", body: JSON.stringify({ cashTendered: 0 }) }
      );
      setLastResult({ order: res.order, receipt: res.receipt });
      setActivePrompt(null);
      await onCreated();
      toast.success(`${res.order.number} settled in Cash and sent to kitchen.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function releaseActiveToOpenTab() {
    if (!activePrompt) return;
    setPromptBusy("tab");
    try {
      const ord = await staffApi<PosResult["order"]>(
        `/api/orders/${activePrompt.order.id}/open-tab`,
        { method: "POST", body: "{}" }
      );
      setLastResult({ order: ord });
      setActivePrompt(null);
      await onCreated();
      toast.success(`${ord.number} moved to Open Tab and sent to kitchen.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function cancelActivePrompt() {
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

  async function sendLastReceiptPhone() {
    if (!lastResult) return;
    const targetPhone =
      lastResult.momoPrompt?.phone || lastResult.order.guestPhone || momoPhone || guestPhone;
    if (!targetPhone.trim()) {
      toast.error("No phone number on this order.");
      return;
    }
    setPromptBusy("send-rec");
    try {
      await staffApi(`/api/orders/${lastResult.order.id}/send-receipt`, {
        method: "POST",
        body: JSON.stringify({ phone: targetPhone.trim() }),
      });
      toast.success(`Receipt sent to ${targetPhone.trim()}.`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setPromptBusy("");
    }
  }

  async function copyPayLink() {
    if (!lastResult?.authorizationUrl) return;
    try {
      await navigator.clipboard.writeText(lastResult.authorizationUrl);
      setCopiedLink(true);
      toast.success("Paystack payment link copied.");
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      toast.error("Couldn't copy link.");
    }
  }

  const canTakePayment = can("orders.payment");

  return (
    <div className="pos-workspace">
      {/* Left pane: Photo-rich menu grid */}
      <section className="grid gap-4">
        <div className="u-surface flex flex-col gap-3 rounded-[24px] p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <Input
                start={<IconSearch size={17} />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search menu items…"
              />
            </div>
            {basket.length > 0 ? (
              <Button size="sm" variant="ghost" onClick={() => setBasket([])}>
                Clear check
              </Button>
            ) : null}
          </div>

          {categories.length > 0 ? (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setCatId("all")}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
                  catId === "all"
                    ? "bg-midnight text-white"
                    : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.12)]"
                }`}
              >
                All dishes
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCatId(c.id)}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
                    catId === c.id
                      ? "bg-midnight text-white"
                      : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.12)]"
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {items === null ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-[196px] rounded-[20px]" />
            ))}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="u-surface rounded-[24px] p-10 text-center text-slate">
            No dishes match &ldquo;{search}&rdquo;.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {visibleItems.map((it) => {
              const inCartQty = itemQtyMap.get(it.id) || 0;
              const hasMods = (it.modifiers || []).some((g) => g.options?.length > 0);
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
                  className="pos-dish"
                  data-in-cart={inCartQty > 0 ? "true" : undefined}
                  onClick={() => addItemClick(it)}
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#eef2f7]">
                    {itemCoverPhoto(it) ? (
                      <img
                        src={itemCoverPhoto(it)}
                        alt={it.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center text-slate/40">
                        <IconImage size={28} />
                      </div>
                    )}
                    {isLow ? (
                      <span className="absolute left-2 top-2 rounded-full bg-[#b45309] px-2 py-0.5 font-mono text-[10.5px] font-bold text-white shadow-sm">
                        {rem} left
                      </span>
                    ) : null}
                    {inCartQty > 0 ? (
                      <span className="absolute right-2 top-2 grid h-7 min-w-7 place-items-center rounded-full bg-scan px-2 font-mono text-[12px] font-bold text-white shadow-md">
                        {inCartQty}
                      </span>
                    ) : null}
                    {isOut ? (
                      <div className="absolute inset-0 grid place-items-center bg-midnight/65">
                        <Badge tone="red">Sold out</Badge>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-1 flex-col justify-between gap-1.5 p-3">
                    <p className="line-clamp-2 font-heading text-[14.5px] font-bold leading-snug text-midnight">
                      {it.name}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="money text-[13.5px] font-semibold text-midnight">
                        {money(it.price, currency)}
                      </span>
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-scan/10 text-scan">
                        <IconPlus size={14} />
                      </span>
                    </div>
                    {hasMods ? (
                      <p className="text-[11px] font-medium text-slate">Options available</p>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Right pane: Nibbl Midnight Live Register Check Rail */}
      <form onSubmit={submitOrder} className="pos-rail grid gap-4" noValidate>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="label text-lime">POS Register</p>
            <h2 className="mt-0.5 font-heading text-[22px] font-bold tracking-tight text-white">
              Current check
            </h2>
          </div>
          <Badge tone="lime">{basket.reduce((s, l) => s + l.qty, 0)} items</Badge>
        </div>

        {/* Live Paystack MoMo approval waiting banner */}
        {activePrompt ? (
          <div className="grid gap-3 rounded-2xl bg-scan/20 p-4 ring-1 ring-lime/60">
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
              <span className="money text-[14px] font-bold text-lime">
                {money(activePrompt.order.total, currency)}
              </span>
            </div>

            <div className="text-[12.5px] leading-5 text-white/90">
              <p className="font-semibold text-white">
                {activePrompt.order.number} · {activePrompt.phone} (
                {providerLabel(activePrompt.provider)})
              </p>
              <p className="mt-0.5 text-white/75">
                {activePrompt.displayText ||
                  "Ask the guest to approve the Paystack Mobile Money prompt on their phone. Order fires to the kitchen automatically on approval."}
              </p>
            </div>

            {activePrompt.chargeStatus === "send_otp" ? (
              <div className="flex gap-2">
                <Input
                  inputMode="numeric"
                  value={promptOtp}
                  onChange={(e) => setPromptOtp(e.target.value.replace(/\s/g, ""))}
                  placeholder="Enter voucher / OTP"
                  maxLength={12}
                  wrapClassName="flex-1"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="lime"
                  loading={promptBusy === "otp"}
                  onClick={submitPromptOtp}
                >
                  Confirm
                </Button>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="white"
                loading={promptBusy === "verify"}
                onClick={() => verifyPrompt(false)}
              >
                Check status
              </Button>
              <Button
                type="button"
                size="sm"
                variant="white"
                loading={promptBusy === "resend"}
                onClick={resendActivePrompt}
              >
                Resend prompt
              </Button>
            </div>

            {activePrompt.canSimulate ? (
              <Button
                type="button"
                size="sm"
                variant="lime"
                block
                loading={promptBusy === "sim"}
                onClick={simulateActivePrompt}
              >
                Simulate MoMo approval ({activePrompt.paystackMode} mode)
              </Button>
            ) : null}

            <div className="grid grid-cols-3 gap-1.5 border-t border-white/15 pt-2.5">
              <button
                type="button"
                disabled={Boolean(promptBusy)}
                onClick={switchActiveToCash}
                className="rounded-lg bg-white/12 px-2 py-1.5 text-[11.5px] font-bold text-white hover:bg-white/20 disabled:opacity-50"
              >
                Switch to Cash
              </button>
              <button
                type="button"
                disabled={Boolean(promptBusy)}
                onClick={releaseActiveToOpenTab}
                className="rounded-lg bg-white/12 px-2 py-1.5 text-[11.5px] font-bold text-white hover:bg-white/20 disabled:opacity-50"
              >
                Open tab
              </button>
              <button
                type="button"
                disabled={Boolean(promptBusy)}
                onClick={cancelActivePrompt}
                className="rounded-lg bg-[#e5483b]/25 px-2 py-1.5 text-[11.5px] font-bold text-[#ffb4ae] hover:bg-[#e5483b]/40 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {/* Last submitted order quick-print banner */}
        {lastResult ? (
          <div className="grid gap-2.5 rounded-2xl bg-white/10 p-3.5 ring-1 ring-lime/40">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[13px] font-bold text-lime">
                ✓ {lastResult.order.number} sent
              </span>
              <span className="money text-[13px] font-semibold">
                {money(lastResult.order.total, currency)}
              </span>
            </div>
            {lastResult.order.cashTendered && lastResult.order.cashTendered > 0 ? (
              <div className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-1.5 text-[12px]">
                <span className="text-white/75">
                  Cash {money(lastResult.order.cashTendered, currency)}
                </span>
                <span className="font-mono font-bold text-lime">
                  Change due: {money(lastResult.order.cashChange || 0, currency)}
                </span>
              </div>
            ) : null}
            {lastResult.authorizationUrl ? (
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  variant="lime"
                  leading={copiedLink ? <IconCheck size={14} /> : undefined}
                  onClick={copyPayLink}
                >
                  {copiedLink ? "Copied" : "Copy Paystack link"}
                </Button>
                <Button
                  size="sm"
                  variant="white"
                  onClick={() => window.open(lastResult.authorizationUrl, "_blank", "noopener")}
                >
                  Open Paystack
                </Button>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                size="sm"
                variant="white"
                leading={<IconPrinter size={14} />}
                onClick={async () => {
                  const prefs = loadKitchenPrefs();
                  await printKitchenTicket(lastResult.order, {
                    restaurantName,
                    paperWidth: prefs.paperWidth,
                    reprint: false,
                    copies: prefs.copies,
                  });
                  await staffApi(`/api/orders/${lastResult.order.id}/printed`, {
                    method: "POST",
                    body: "{}",
                  }).catch(() => {});
                  toast.success("80mm ticket printed.");
                }}
              >
                Print 80mm
              </Button>
              <Button
                size="sm"
                variant="white"
                leading={<IconReceipt size={14} />}
                onClick={async () => {
                  const prefs = loadKitchenPrefs();
                  const rec =
                    lastResult.receipt ||
                    (await staffApi<ThermalReceipt>(`/api/orders/${lastResult.order.id}/receipt`));
                  await printGuestReceipt(rec, { paperWidth: prefs.paperWidth });
                  toast.success("80mm receipt printed.");
                }}
              >
                Receipt
              </Button>
            </div>
            {lastResult.receipt && (lastResult.momoPrompt?.phone || lastResult.order.guestPhone) ? (
              <Button
                type="button"
                size="sm"
                variant="lime"
                block
                loading={promptBusy === "send-rec"}
                leading={<IconSend size={13} />}
                onClick={sendLastReceiptPhone}
              >
                Send receipt to {lastResult.momoPrompt?.phone || lastResult.order.guestPhone}
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Channel & Table */}
        <Segmented
          label="Order channel"
          size="sm"
          value={channel}
          onChange={(c) => setChannel(c as "dine_in" | "walk_in" | "phone")}
          options={[
            { value: "dine_in", label: "Dine-in" },
            { value: "walk_in", label: "Walk-in" },
            { value: "phone", label: "Phone" },
          ]}
        />

        {channel === "dine_in" ? (
          <Select
            value={tableId}
            onChange={setTableId}
            placeholder="Select table"
            options={tables.map((t) => ({
              value: t.table.id,
              label: `${t.table.label} (${t.table.seats || 4} seats · ${t.state})`,
            }))}
          />
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <Input
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder={channel === "phone" ? "Caller name" : "Guest name (opt)"}
            maxLength={60}
          />
          <Input
            type="tel"
            value={guestPhone}
            onChange={(e) => {
              const v = e.target.value;
              setGuestPhone(v);
              if (!momoPhone || momoPhone === guestPhone) {
                syncMoMoPhoneInput(v);
              }
            }}
            placeholder={channel === "phone" ? "Phone number" : "Phone (opt)"}
            maxLength={24}
          />
        </div>

        {/* Basket lines */}
        <div className="max-h-[240px] overflow-y-auto rounded-2xl bg-white/6 px-3.5 py-2">
          {basket.length === 0 ? (
            <p className="py-6 text-center text-[13.5px] text-white/55">
              Tap dishes on the left to add them to this check.
            </p>
          ) : (
            basket.map((ln) => {
              const unit = ln.item.price + ln.modifiers.reduce((s, m) => s + m.price, 0);
              const thumb = ln.photoUrl || itemCoverPhoto(ln.item);
              return (
                <div key={ln.key} className="pos-rail-line">
                  <div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-white/10 text-white/45">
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
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-semibold text-white">{ln.item.name}</p>
                    {ln.modifiers.length > 0 ? (
                      <p className="truncate text-[11.5px] text-white/65">
                        {ln.modifiers.map((m) => m.name).join(", ")}
                      </p>
                    ) : null}
                    {ln.notes ? (
                      <p className="truncate text-[11.5px] font-medium text-lime">
                        Note: {ln.notes}
                      </p>
                    ) : null}
                    <p className="money text-[12px] text-white/75">
                      {money(unit * ln.qty, currency)}
                    </p>
                  </div>
                  <div className="shrink-0 rounded-full bg-white p-0.5 text-midnight">
                    <Stepper
                      size="sm"
                      label={`Qty ${ln.item.name}`}
                      value={ln.qty}
                      min={0}
                      max={20}
                      onChange={(n) => updateQty(ln.key, n)}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Tip chips + Coupon */}
        <div className="grid gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-white/70">Tip</span>
            <div className="flex gap-1">
              {TIP_PCTS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setTipPct(pct)}
                  className={`rounded-full px-2.5 py-1 text-[12px] font-bold transition ${
                    tipPct === pct
                      ? "bg-lime text-midnight"
                      : "bg-white/10 text-white/80 hover:bg-white/20"
                  }`}
                >
                  {pct === 0 ? "No tip" : `${pct}%`}
                </button>
              ))}
            </div>
          </div>

          <Input
            value={couponCode}
            onChange={(e) => setCouponCode(e.target.value.toUpperCase().replace(/\s/g, ""))}
            placeholder="Coupon code (optional)"
            className="font-mono uppercase tracking-wider"
          />
        </div>

        {/* Settlement mode */}
        <div className="grid gap-2">
          <span className="text-[12px] font-semibold text-white/70">Payment method</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ...(canTakePayment
                  ? [
                      ["momo_prompt", "MoMo Prompt"],
                      ["paid_cash", "Cash"],
                      ["paid_card", "Card (POS)"],
                    ]
                  : []),
                ["pay_later", "Open tab"],
                ["paystack_link", "Paystack link"],
              ] as [typeof paymentAction, string][]
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setPaymentAction(val)}
                className={`rounded-xl px-3 py-2 text-[12.5px] font-bold transition ${
                  paymentAction === val
                    ? val === "momo_prompt"
                      ? "bg-lime text-midnight shadow-sm"
                      : "bg-white text-midnight shadow-sm"
                    : "bg-white/10 text-white/80 hover:bg-white/15"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Direct Paystack MoMo Prompt fields */}
          {paymentAction === "momo_prompt" && canTakePayment ? (
            <div className="grid gap-2.5 rounded-2xl bg-white/8 p-3 ring-1 ring-white/12">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-lime">
                  Paystack Direct MoMo Prompt
                </span>
                <span className="text-[11px] text-white/60">Waits for PIN before kitchen</span>
              </div>
              <Input
                type="tel"
                inputMode="tel"
                value={momoPhone}
                onChange={(e) => syncMoMoPhoneInput(e.target.value)}
                placeholder="Guest MoMo number (e.g. 055 123 4567)"
                maxLength={16}
              />
              <div className="grid grid-cols-3 gap-1.5">
                {MOMO_PROVIDERS.map((net) => {
                  const active = momoProvider === net.id;
                  return (
                    <button
                      key={net.id}
                      type="button"
                      onClick={() => {
                        setMomoProvider(net.id);
                        setMomoProviderPinned(true);
                      }}
                      className={`rounded-lg px-2 py-1.5 text-[12px] font-bold transition ${
                        active
                          ? "bg-lime text-midnight"
                          : "bg-white/10 text-white/80 hover:bg-white/20"
                      }`}
                    >
                      {net.short}
                    </button>
                  );
                })}
              </div>
              <Switch
                label={
                  <span className="text-[12px] font-medium text-white/85">
                    Auto-send receipt via WhatsApp / SMS
                  </span>
                }
                checked={autoSendReceipt}
                onChange={setAutoSendReceipt}
              />
            </div>
          ) : null}

          {/* Cash Tendered & Change calculator */}
          {paymentAction === "paid_cash" && canTakePayment ? (
            <div className="grid gap-2 rounded-2xl bg-white/8 p-3 ring-1 ring-white/12">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-white/85">
                  Cash tendered (optional)
                </span>
                <span className="text-[11px] text-white/55">0% online fee</span>
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setCashTenderedStr(estTotal > 0 ? (estTotal / 100).toFixed(2) : "")
                  }
                  className="rounded-full bg-white/12 px-2.5 py-1 text-[11.5px] font-bold text-white hover:bg-white/20"
                >
                  Exact
                </button>
                {[50, 100, 200, 500].map((bill) => (
                  <button
                    key={bill}
                    type="button"
                    onClick={() => setCashTenderedStr(String(bill))}
                    className={`rounded-full px-2.5 py-1 font-mono text-[11.5px] font-bold transition ${
                      cashTenderedMinor === bill * 100
                        ? "bg-lime text-midnight"
                        : "bg-white/12 text-white hover:bg-white/20"
                    }`}
                  >
                    {bill}
                  </button>
                ))}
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
                <div className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-2 text-[13px]">
                  <span className="text-white/75">
                    {cashTenderedMinor < estTotal ? "Short by" : "Change due"}
                  </span>
                  <span
                    className={`font-mono text-[15px] font-bold ${
                      cashTenderedMinor < estTotal ? "text-[#ff857d]" : "text-lime"
                    }`}
                  >
                    {money(
                      cashTenderedMinor < estTotal ? estTotal - cashTenderedMinor : cashChangeMinor,
                      currency
                    )}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {paymentAction === "paystack_link" ? (
            <Input
              type="email"
              value={guestEmail}
              onChange={(e) => setGuestEmail(e.target.value)}
              placeholder="Guest email for Paystack receipt (optional)"
            />
          ) : null}
        </div>

        {/* Total & Submit */}
        <div className="border-t border-white/12 pt-3">
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] text-white/70">
              {couponCode.trim() ? "Est. total (before coupon)" : "Total"}
            </span>
            <span className="money font-heading text-[26px] font-bold text-lime">
              {money(estTotal, currency)}
            </span>
          </div>
        </div>

        {err ? <Alert tone="error">{err}</Alert> : null}

        <Button
          type="submit"
          variant="lime"
          size="lg"
          block
          loading={busy}
          disabled={basket.length === 0 || Boolean(activePrompt)}
        >
          {paymentAction === "momo_prompt" && canTakePayment
            ? `Send MoMo prompt · ${money(estTotal, currency)}`
            : paymentAction === "paystack_link"
              ? `Create Paystack link · ${money(estTotal, currency)}`
              : paymentAction === "paid_cash" && canTakePayment
                ? `Collect cash & fire · ${money(estTotal, currency)}`
                : paymentAction.startsWith("paid_") && canTakePayment
                  ? `Collect & fire to kitchen · ${money(estTotal, currency)}`
                  : `Fire order to kitchen · ${money(estTotal, currency)}`}
        </Button>
      </form>

      {/* Modifier & kitchen note Sheet */}
      <Sheet
        open={Boolean(pickingItem)}
        onClose={() => setPickingItem(null)}
        title={pickingItem?.name || "Customize dish"}
      >
        {pickingItem ? (
          <div className="grid gap-5">
            {(() => {
              let previewPhoto = itemCoverPhoto(pickingItem);
              for (const g of pickingItem.modifiers || []) {
                for (const oid of pickedMods[g.id] || []) {
                  const found = g.options.find((o) => o.id === oid);
                  if (found?.photoUrl) previewPhoto = found.photoUrl;
                }
              }
              return previewPhoto ? (
                <div className="aspect-[16/9] w-full overflow-hidden rounded-[20px] bg-[#eef2f7]">
                  <img
                    src={previewPhoto}
                    alt={pickingItem.name}
                    className="h-full w-full object-cover"
                  />
                </div>
              ) : null;
            })()}
            {(pickingItem.modifiers || []).map((g) => (
              <div key={g.id} className="grid gap-2">
                <div className="flex items-center justify-between">
                  <p className="text-[14px] font-semibold text-midnight">{g.name}</p>
                  {g.required ? (
                    <Badge tone="blue">Required</Badge>
                  ) : (
                    <Badge tone="neutral">Optional</Badge>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(g.options || []).map((opt) => {
                    const selected = (pickedMods[g.id] || []).includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={opt.soldOut}
                        onClick={() => toggleModOption(g, opt.id)}
                        className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-[13.5px] font-semibold transition ${
                          selected
                            ? "bg-midnight text-white"
                            : "bg-[#f6f8fb] text-midnight hover:bg-black/10"
                        } ${opt.soldOut ? "opacity-40 line-through" : ""}`}
                      >
                        {opt.photoUrl ? (
                          <img
                            src={opt.photoUrl}
                            alt=""
                            width={24}
                            height={24}
                            className="h-6 w-6 rounded-full object-cover"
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
            <Field label="Kitchen note" optional>
              <Input
                value={pickedNote}
                onChange={(e) => setPickedNote(e.target.value)}
                placeholder="No onions, extra spicy, sauce on side…"
                maxLength={120}
              />
            </Field>
            <Button size="lg" block onClick={confirmPickedItem}>
              Add to check · {money(pickingItem.price, currency)}
            </Button>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
