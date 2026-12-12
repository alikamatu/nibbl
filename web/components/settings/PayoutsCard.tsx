"use client";

import { useEffect, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  Segmented,
  Select,
  Skeleton,
  useConfirm,
  useToast,
} from "@/components/ui";
import { IconCheckCircle } from "@/components/ui/icons";
import { when } from "@/lib/format";
import { useAccess } from "@/lib/rbac";

type PayoutAccount = {
  country: string;
  type: "bank" | "mobile_money";
  bankCode: string;
  bankName: string;
  accountNumberMasked: string;
  accountNumberLast4: string;
  accountName: string;
  subaccountCode: string;
  live: boolean;
  updatedAt?: string;
};

type PayoutStatus = {
  paystackMode: "live" | "test" | "mock";
  currency: string;
  defaultCountry: string;
  onlineFeeBps: number;
  configured: boolean;
  webhookUrl: string;
  payout: PayoutAccount | null;
};

type BankOpt = {
  name: string;
  code: string;
  currency: string;
  type: string;
  country: string;
};

const COUNTRIES = [
  { value: "ghana", label: "Ghana (GHS)" },
  { value: "nigeria", label: "Nigeria (NGN)" },
  { value: "kenya", label: "Kenya (KES)" },
  { value: "south africa", label: "South Africa (ZAR)" },
  { value: "cote d'ivoire", label: "Côte d'Ivoire (XOF)" },
];

export function PayoutsCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAccess();
  const canEdit = can("settings.update");

  const [status, setStatus] = useState<PayoutStatus | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [editing, setEditing] = useState(false);

  const [country, setCountry] = useState("ghana");
  const [kind, setKind] = useState<"mobile_money" | "bank">("mobile_money");
  const [banks, setBanks] = useState<BankOpt[]>([]);
  const [banksLoading, setBanksLoading] = useState(false);
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [verifiedName, setVerifiedName] = useState("");
  const [resolving, setResolving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    staffApi<PayoutStatus>("/api/payouts")
      .then((res) => {
        setStatus(res);
        setCountry(res.payout?.country || res.defaultCountry || "ghana");
        setKind(res.payout?.type === "bank" ? "bank" : "mobile_money");
        if (!res.configured) setEditing(true);
      })
      .catch((e) => setLoadErr(errText(e)));
  }, []);

  useEffect(() => {
    if (!editing) return;
    let alive = true;
    setBanksLoading(true);
    staffApi<BankOpt[]>(
      `/api/payouts/banks?country=${encodeURIComponent(country)}&type=${encodeURIComponent(kind)}`
    )
      .then((list) => {
        if (!alive) return;
        const safe = Array.isArray(list) ? list : [];
        setBanks(safe);
        setBankCode((prev) => (safe.some((b) => b.code === prev) ? prev : safe[0]?.code || ""));
      })
      .catch((e) => {
        if (alive) setErr(errText(e));
      })
      .finally(() => {
        if (alive) setBanksLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [editing, country, kind]);

  async function verifyAccount() {
    setErr("");
    setVerifiedName("");
    const digits = accountNumber.replace(/\D/g, "");
    if (!bankCode || digits.length < 8) {
      setErr("Choose a bank or mobile money network and enter a valid account number first.");
      return;
    }
    setResolving(true);
    try {
      const res = await staffApi<{ accountNumber: string; accountName: string }>(
        "/api/payouts/resolve",
        {
          method: "POST",
          body: JSON.stringify({ bankCode, accountNumber: digits }),
        }
      );
      setAccountNumber(res.accountNumber || digits);
      setAccountName(res.accountName);
      setVerifiedName(res.accountName);
      toast.success(`Verified: ${res.accountName}`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setResolving(false);
    }
  }

  async function savePayout(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const digits = accountNumber.replace(/\D/g, "");
    if (!bankCode) {
      setErr("Select a bank or mobile money network.");
      return;
    }
    if (digits.length < 8) {
      setErr("Enter a valid account or mobile money number.");
      return;
    }
    const selectedBank = banks.find((b) => b.code === bankCode);
    setSaving(true);
    try {
      const updated = await staffApi<PayoutStatus>("/api/payouts", {
        method: "PUT",
        body: JSON.stringify({
          country,
          type: kind,
          bankCode,
          bankName: selectedBank?.name || bankCode,
          accountNumber: digits,
          accountName: accountName.trim(),
        }),
      });
      setStatus(updated);
      setEditing(false);
      setAccountNumber("");
      setVerifiedName("");
      toast.success("Payout account connected to Paystack.");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setSaving(false);
    }
  }

  async function disconnect() {
    const ok = await confirm({
      title: "Disconnect payout account?",
      body: "Online payments will settle into the default platform Paystack account until you connect a new bank or mobile money account.",
      confirm: "Disconnect",
      tone: "danger",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const updated = await staffApi<PayoutStatus>("/api/payouts", { method: "DELETE" });
      setStatus(updated);
      setEditing(true);
      setAccountName("");
      setAccountNumber("");
      setVerifiedName("");
      toast.info("Payout account disconnected.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSaving(false);
    }
  }

  if (loadErr) {
    return (
      <section className="u-surface u-surface-pad">
        <h2 className="dash-section-title">Payouts &amp; Paystack</h2>
        <Alert tone="error" className="mt-4">
          {loadErr}
        </Alert>
      </section>
    );
  }

  if (!status) {
    return <Skeleton className="h-[260px] rounded-[24px]" />;
  }

  const isLive = status.paystackMode === "live";
  const isPaystackConnected = status.paystackMode === "live" || status.paystackMode === "test";
  const feePct = (status.onlineFeeBps / 100).toFixed(2).replace(/\.?0+$/, "");

  return (
    <section id="payouts" className="u-surface u-surface-pad scroll-mt-24 grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="dash-section-title">Payouts &amp; Paystack</h2>
          <p className="mt-1 text-[14px] leading-5 text-slate">
            Connect your bank or Mobile Money account so Card and Mobile Money orders settle
            directly via a Paystack subaccount.
          </p>
        </div>
        <Badge tone={isLive ? "green" : isPaystackConnected ? "blue" : "amber"} dot>
          {isLive ? "Paystack Live" : isPaystackConnected ? "Paystack Test" : "Paystack Mock Mode"}
        </Badge>
      </div>

      {!isPaystackConnected ? (
        <Alert tone="info" title="Running in offline mock mode">
          Set <code className="font-mono text-[12px]">PAYSTACK_MODE=test</code> (or{" "}
          <code className="font-mono text-[12px]">live</code>) and{" "}
          <code className="font-mono text-[12px]">PAYSTACK_SECRET_KEY</code> in your server
          environment to launch real Paystack Card &amp; Mobile Money checkout. Point your Paystack
          webhook to <code className="break-all font-mono text-[12px]">{status.webhookUrl}</code>.
        </Alert>
      ) : !isLive ? (
        <Alert tone="info" title="Connected to Paystack Test Mode">
          Real Paystack hosted checkout is active with your test keys. Switch{" "}
          <code className="font-mono text-[12px]">PAYSTACK_MODE=live</code> and your live keys when
          ready to charge real money.
        </Alert>
      ) : null}

      {status.payout && !editing ? (
        <div className="grid gap-4">
          {isPaystackConnected && !status.payout.live ? (
            <Alert tone="warning" title="Reconnect to activate Paystack subaccount">
              This payout account was saved while in offline mock mode. Click{" "}
              <strong>Update payout account</strong> and save again to create your Paystack
              subaccount.
            </Alert>
          ) : null}

          <div className="grid gap-3 rounded-[20px] border border-[rgba(11,31,51,0.08)] bg-[rgba(11,31,51,0.02)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <IconCheckCircle size={18} className="text-[#16a34a]" />
                <span className="font-semibold">{status.payout.bankName}</span>
                <Badge tone="neutral">
                  {status.payout.type === "mobile_money" ? "Mobile Money" : "Bank account"}
                </Badge>
              </div>
              <Badge tone={status.payout.live ? "green" : "amber"}>
                {status.payout.live ? "Live subaccount" : "Mock subaccount"}
              </Badge>
            </div>
            <div className="grid gap-1 text-[14px]">
              {status.payout.accountName ? (
                <p className="font-medium text-midnight">{status.payout.accountName}</p>
              ) : null}
              <p className="font-mono text-[13px] text-slate">
                {status.payout.accountNumberMasked} · {status.payout.subaccountCode}
              </p>
              <p className="text-[12.5px] text-slate">
                {status.onlineFeeBps > 0
                  ? `Platform fee: ${feePct}% kept automatically; you keep 100% of the menu bill.`
                  : "100% of guest payments route to this subaccount."}
                {status.payout.updatedAt ? ` · Updated ${when(status.payout.updatedAt)}` : ""}
              </p>
            </div>
          </div>

          {canEdit ? (
            <div className="flex flex-wrap gap-2.5">
              <Button
                type="button"
                variant="soft"
                onClick={() => {
                  setCountry(status.payout?.country || status.defaultCountry || "ghana");
                  setKind(status.payout?.type === "bank" ? "bank" : "mobile_money");
                  setBankCode(status.payout?.bankCode || "");
                  setAccountName(status.payout?.accountName || "");
                  setAccountNumber("");
                  setVerifiedName("");
                  setErr("");
                  setEditing(true);
                }}
              >
                Update payout account
              </Button>
              <Button type="button" variant="ghost" loading={saving} onClick={disconnect}>
                Disconnect
              </Button>
            </div>
          ) : null}
        </div>
      ) : canEdit ? (
        <form onSubmit={savePayout} className="grid gap-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Country">
              <Select
                value={country}
                onChange={(next) => {
                  setCountry(next);
                  setVerifiedName("");
                }}
                options={COUNTRIES}
                sheetTitle="Settlement country"
              />
            </Field>
            <Field label="Payout method">
              <Segmented
                label="Payout method"
                value={kind}
                onChange={(next) => {
                  setKind(next);
                  setVerifiedName("");
                }}
                options={[
                  { value: "mobile_money", label: "Mobile Money" },
                  { value: "bank", label: "Bank account" },
                ]}
              />
            </Field>
          </div>

          <Field
            label={kind === "mobile_money" ? "Mobile Money network" : "Bank"}
            hint={banksLoading ? "Loading providers from Paystack…" : undefined}
          >
            <Select
              value={bankCode}
              onChange={(next) => {
                setBankCode(next);
                setVerifiedName("");
              }}
              options={
                banks.length > 0
                  ? banks.map((b) => ({ value: b.code, label: b.name }))
                  : [{ value: "", label: banksLoading ? "Loading…" : "No providers found" }]
              }
              sheetTitle={kind === "mobile_money" ? "Mobile Money network" : "Settlement bank"}
            />
          </Field>

          <Field
            label={kind === "mobile_money" ? "Mobile Money number" : "Account number"}
            hint="Click Verify to confirm the account holder name directly with Paystack."
          >
            <div className="flex gap-2">
              <Input
                inputMode="numeric"
                value={accountNumber}
                onChange={(e) => {
                  setAccountNumber(e.target.value.replace(/[^\d\s-]/g, ""));
                  setVerifiedName("");
                }}
                placeholder={kind === "mobile_money" ? "024 000 0000" : "0123456789"}
                wrapClassName="flex-1"
                maxLength={24}
              />
              <Button
                type="button"
                variant="dark"
                loading={resolving}
                disabled={!bankCode || accountNumber.replace(/\D/g, "").length < 8}
                onClick={verifyAccount}
              >
                Verify
              </Button>
            </div>
          </Field>

          {verifiedName ? (
            <div className="flex items-center gap-2 rounded-[14px] bg-[rgba(22,163,74,0.08)] px-3.5 py-2.5 text-[13.5px] font-medium text-[#15803d]">
              <IconCheckCircle size={16} />
              <span>Account verified: {verifiedName}</span>
            </div>
          ) : null}

          <Field
            label="Account holder name"
            optional
            hint="Auto-filled when you click Verify above."
          >
            <Input
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder="Olive & Oak Kitchen Ltd"
              maxLength={100}
            />
          </Field>

          {err ? <Alert tone="error">{err}</Alert> : null}

          <div className="flex flex-wrap gap-2.5 pt-1">
            <Button type="submit" loading={saving} loadingText="Connecting to Paystack…">
              {status.configured ? "Save payout account" : "Connect payout account"}
            </Button>
            {status.payout ? (
              <Button
                type="button"
                variant="soft"
                disabled={saving}
                onClick={() => {
                  setEditing(false);
                  setErr("");
                }}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <p className="text-[14px] text-slate">
          No payout account is connected yet. Ask the restaurant owner to connect one.
        </p>
      )}
    </section>
  );
}
