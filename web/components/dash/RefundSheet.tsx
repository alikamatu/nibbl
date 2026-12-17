"use client";

import { useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Button,
  Checkbox,
  Field,
  Input,
  Segmented,
  Sheet,
  Textarea,
  useToast,
} from "@/components/ui";
import { money } from "@/lib/format";
import { fromMinor, toMinor } from "@/lib/money";

export type RefundTarget = {
  orderId: string;
  number: string;
  total: number;
  refunded: number;
  currency: string;
};

/** Refund a paid order, in full or in part. Card and mobile money go back
 *  automatically; cash is recorded for staff to hand back. */
export function RefundSheet({
  target,
  onClose,
  onDone,
}: {
  target: RefundTarget | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<"full" | "part">("full");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [cancel, setCancel] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setKind("full");
    setAmount("");
    setReason("");
    setCancel(false);
    setErr("");
  }, [target]);

  if (!target) return <Sheet open={false} onClose={onClose} title="" />;
  const left = target.total - target.refunded;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    const minor = kind === "full" ? 0 : toMinor(amount);
    if (minor === null || (kind === "part" && (minor <= 0 || minor > left))) {
      return setErr(`Enter an amount up to ${money(left, target.currency)}.`);
    }
    if (reason.trim().length < 3) return setErr("Say why you're refunding. The customer sees it.");
    setBusy(true);
    setErr("");
    try {
      const res = await staffApi<{ message: string }>(`/api/orders/${target.orderId}/refund`, {
        method: "POST",
        body: JSON.stringify({ amount: minor, reason: reason.trim(), cancel }),
      });
      toast.success(res.message);
      onDone();
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={!!target}
      onClose={onClose}
      title={`Refund ${target.number}`}
      description={`Paid ${money(target.total, target.currency)}${
        target.refunded ? `, ${money(target.refunded, target.currency)} already refunded` : ""
      }. Card and mobile money go back to how the customer paid.`}
    >
      <form onSubmit={submit} className="grid gap-5" noValidate>
        <Segmented
          label="How much"
          value={kind}
          onChange={setKind}
          options={[
            { value: "full", label: `All ${money(left, target.currency)}` },
            { value: "part", label: "Part of it" },
          ]}
        />
        {kind === "part" ? (
          <Field label="Amount">
            <Input
              prefix={target.currency}
              inputMode="decimal"
              placeholder={fromMinor(left)}
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
              maxLength={9}
              data-autofocus
            />
          </Field>
        ) : null}
        <Field label="Reason" hint="Shown to the customer and kept in the activity log.">
          <Textarea
            rows={2}
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {kind === "full" ? (
          <Checkbox
            label="Also cancel the order"
            description="Takes it off the kitchen board if it hasn't been served."
            checked={cancel}
            onChange={setCancel}
          />
        ) : null}
        {err ? <Alert tone="error">{err}</Alert> : null}
        <Button type="submit" size="lg" variant="danger" block loading={busy}>
          Refund{" "}
          {kind === "full"
            ? money(left, target.currency)
            : amount
              ? `${target.currency} ${amount}`
              : ""}
        </Button>
      </form>
    </Sheet>
  );
}
