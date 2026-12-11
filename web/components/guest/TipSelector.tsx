"use client";

import { ChipGroup, Field, Input } from "@/components/ui";
import { currencySymbol, money } from "@/lib/format";

export type TipChoice = "none" | "5" | "10" | "15" | "custom";

export function computeTipCents(subtotal: number, choice: TipChoice, customMajor: string): number {
  const base = Math.max(0, subtotal);
  switch (choice) {
    case "5":
      return Math.floor((base * 500 + 5000) / 10000);
    case "10":
      return Math.floor((base * 1000 + 5000) / 10000);
    case "15":
      return Math.floor((base * 1500 + 5000) / 10000);
    case "custom": {
      const cleaned = customMajor.replace(/[^0-9.]/g, "");
      const parsed = Number.parseFloat(cleaned);
      if (!Number.isFinite(parsed) || parsed <= 0) return 0;
      return Math.round(parsed * 100);
    }
    default:
      return 0;
  }
}

export function TipSelector({
  subtotal,
  currency = "GHS",
  choice,
  customMajor,
  onChoiceChange,
  onCustomChange,
}: {
  subtotal: number;
  currency?: string;
  choice: TipChoice;
  customMajor: string;
  onChoiceChange: (next: TipChoice) => void;
  onCustomChange: (next: string) => void;
}) {
  const tipCents = computeTipCents(subtotal, choice, customMajor);
  const sym = currencySymbol(currency);

  return (
    <section className="u-surface grid gap-3 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-heading text-[16px] font-bold">Add a tip for the team</p>
        {tipCents > 0 ? (
          <span className="money text-[14px] font-semibold text-scan">
            +{money(tipCents, currency)}
          </span>
        ) : (
          <span className="text-[12.5px] text-slate">Optional</span>
        )}
      </div>
      <ChipGroup
        label="Tip amount"
        value={choice}
        onChange={onChoiceChange}
        options={[
          { value: "none", label: "No tip" },
          { value: "5", label: "5%" },
          { value: "10", label: "10%" },
          { value: "15", label: "15%" },
          { value: "custom", label: "Custom" },
        ]}
      />
      {choice === "custom" ? (
        <Field label={`Custom tip (${sym})`}>
          <Input
            type="text"
            inputMode="decimal"
            start={<span className="font-mono text-[13px] text-slate">{sym}</span>}
            value={customMajor}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^0-9.]/g, "");
              const parts = raw.split(".");
              const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join("")}` : raw;
              onCustomChange(normalized);
            }}
            placeholder="10.00"
            maxLength={10}
          />
        </Field>
      ) : null}
      <p className="text-[12.5px] leading-5 text-slate">
        100% of your tip goes to the restaurant — never charged a platform fee.
      </p>
    </section>
  );
}
