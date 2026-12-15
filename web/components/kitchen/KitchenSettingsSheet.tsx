"use client";

import { useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import { Alert, Button, Field, Input, Segmented, Sheet, Switch, useToast } from "@/components/ui";
import { IconPrinter } from "@/components/ui/icons";
import type { KitchenPrefs } from "@/lib/kitchenPrefs";
import { printGuestReceipt, printTestTicket } from "@/lib/thermalPrint";

type Props = {
  open: boolean;
  onClose: () => void;
  restaurantName: string;
  currency: string;
  warnMin: number;
  lateMin: number;
  canUpdateTimers: boolean;
  prefs: KitchenPrefs;
  onChangePrefs: (next: KitchenPrefs) => void;
  onSavedTimers: (warnMin: number, lateMin: number) => void;
};

export function KitchenSettingsSheet({
  open,
  onClose,
  restaurantName,
  currency,
  warnMin,
  lateMin,
  canUpdateTimers,
  prefs,
  onChangePrefs,
  onSavedTimers,
}: Props) {
  const toast = useToast();
  const [warn, setWarn] = useState(String(warnMin));
  const [late, setLate] = useState(String(lateMin));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setWarn(String(warnMin));
    setLate(String(lateMin));
  }, [open, warnMin, lateMin]);

  async function saveTimers(e: React.FormEvent) {
    e.preventDefault();
    const w = Math.round(Number(warn));
    const l = Math.round(Number(late));
    if (!Number.isFinite(w) || w < 1 || w > 120) {
      toast.error("Warning time must be between 1 and 120 minutes.");
      return;
    }
    if (!Number.isFinite(l) || l <= w || l > 180) {
      toast.error("Late threshold must be greater than warning time (max 180 min).");
      return;
    }
    setSaving(true);
    try {
      await staffApi("/api/kitchen/settings", {
        method: "PUT",
        body: JSON.stringify({ kitchenWarnMin: w, kitchenLateMin: l }),
      });
      onSavedTimers(w, l);
      toast.success(`Prep timers updated (${w}m warn · ${l}m late).`);
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setSaving(false);
    }
  }

  async function testReceiptPrint() {
    await printGuestReceipt(
      {
        number: "NBL-TEST01",
        restaurantName: restaurantName || "Nibbl Kitchen",
        address: "14 Oxford St, Osu, Accra",
        phone: "+233 24 000 0000",
        tableLabel: "Table 4",
        guestName: "Sample Guest",
        createdAt: new Date().toISOString(),
        lines: [
          {
            name: "Jollof Rice & Grilled Chicken",
            qty: 2,
            unitPrice: 8500,
            lineTotal: 17000,
            modifiers: [{ name: "Extra spicy", price: 0 }],
          },
          {
            name: "Sobolo Pitcher",
            qty: 1,
            unitPrice: 4500,
            lineTotal: 4500,
          },
        ],
        subtotal: 21500,
        serviceCharge: 2150,
        serviceBps: 1000,
        tax: 0,
        tip: 2000,
        total: 25650,
        paymentMethod: "mobile_money",
        currency,
        couponCode: "NBL-7K4Q",
        couponOffer: "10% off next visit",
        couponTerms: "Valid for 30 days · One use",
      },
      { paperWidth: prefs.paperWidth }
    );
  }

  return (
    <Sheet open={open} onClose={onClose} title="Kitchen & 80mm Printer Settings">
      <div className="grid gap-6">
        <div className="grid gap-4">
          <p className="label text-scan">This station&apos;s thermal printer</p>

          <Switch
            card
            label="Auto-print ticket when order is accepted"
            description="Prints automatically whenever this screen accepts an order, or when another device accepts an unprinted order."
            checked={prefs.autoPrintOnAccept}
            onChange={(autoPrintOnAccept) => onChangePrefs({ ...prefs, autoPrintOnAccept })}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <p className="u-label">Paper roll width</p>
              <Segmented
                label="Paper width"
                value={prefs.paperWidth}
                onChange={(paperWidth) => onChangePrefs({ ...prefs, paperWidth })}
                options={[
                  { value: "80mm", label: "80mm (standard)" },
                  { value: "58mm", label: "58mm" },
                ]}
              />
            </div>
            <div className="grid gap-2">
              <p className="u-label">Copies per ticket</p>
              <Segmented
                label="Ticket copies"
                value={String(prefs.copies)}
                onChange={(v) => onChangePrefs({ ...prefs, copies: v === "2" ? 2 : 1 })}
                options={[
                  { value: "1", label: "1 copy" },
                  { value: "2", label: "2 copies" },
                ]}
              />
            </div>
          </div>

          <Switch
            card
            label="Kitchen chime alerts"
            description="Play a bell chime when a new ticket arrives or goes late."
            checked={prefs.soundEnabled}
            onChange={(soundEnabled) =>
              onChangePrefs({ ...prefs, soundEnabled, lateChimeEnabled: soundEnabled })
            }
          />

          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              variant="white"
              leading={<IconPrinter size={16} />}
              onClick={() => printTestTicket(restaurantName, prefs.paperWidth)}
            >
              Test {prefs.paperWidth} ticket
            </Button>
            <Button variant="soft" leading={<IconPrinter size={16} />} onClick={testReceiptPrint}>
              Test {prefs.paperWidth} receipt
            </Button>
          </div>

          <Alert tone="info" title="Zero-click silent printing on dedicated kitchen PCs">
            Set your 80mm thermal printer as the OS default printer and launch Chrome with{" "}
            <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-[12px]">
              --kiosk-printing
            </code>{" "}
            so accepted orders print straight to the roll without a confirmation popup.
          </Alert>
        </div>

        <form onSubmit={saveTimers} className="grid gap-4 border-t border-black/10 pt-5">
          <div>
            <p className="label text-scan">Prep timer thresholds (all screens)</p>
            <p className="mt-1 text-[13px] text-slate">
              Tickets turn amber at the warning threshold and pulse red when late.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amber warning (minutes)">
              <Input
                inputMode="numeric"
                value={warn}
                disabled={!canUpdateTimers}
                onChange={(e) => setWarn(e.target.value.replace(/[^\d]/g, ""))}
                maxLength={3}
              />
            </Field>
            <Field label="Red late alert (minutes)">
              <Input
                inputMode="numeric"
                value={late}
                disabled={!canUpdateTimers}
                onChange={(e) => setLate(e.target.value.replace(/[^\d]/g, ""))}
                maxLength={3}
              />
            </Field>
          </div>
          {canUpdateTimers ? (
            <Button type="submit" loading={saving}>
              Save prep timers
            </Button>
          ) : null}
        </form>
      </div>
    </Sheet>
  );
}
