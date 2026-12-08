"use client";

import { useEffect, useState } from "react";
import { staffApi } from "@/components/dash/Shell";

type Rest = { name: string; address: string; phone: string; plan: string; currency: string; serviceChargeBps: number; taxBps: number; taxLabel: string; googleReviewUrl: string; receiptQr: boolean; welcomePercent: number; messageCredits: number; timezone: string };

export default function SettingsPage() {
  const [rest, setRest] = useState<Rest | null>(null);
  const [branches, setBranches] = useState<{ id: string; name: string; address: string }[]>([]);
  const [branch, setBranch] = useState({ name: "", address: "" });
  const [msg, setMsg] = useState("");
  useEffect(() => {
    staffApi<Rest>("/api/settings").then(setRest);
    staffApi<typeof branches>("/api/branches").then(setBranches);
  }, []);
  if (!rest) return <p>Opening settings…</p>;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!rest) return;
    const next = await staffApi<Rest>("/api/settings", { method: "PUT", body: JSON.stringify({ ...rest, currency: (rest.currency || "").toUpperCase() }) });
    setRest(next);
    const raw = localStorage.getItem("nibbl.staff.profile");
    if (raw) {
      const profile = JSON.parse(raw);
      profile.restaurant = { ...profile.restaurant, ...next };
      localStorage.setItem("nibbl.staff.profile", JSON.stringify(profile));
    }
    setMsg("Saved.");
  }
  async function addBranch(e: React.FormEvent) {
    e.preventDefault();
    try {
      await staffApi("/api/branches", { method: "POST", body: JSON.stringify(branch) });
      setBranches(await staffApi("/api/branches"));
      setBranch({ name: "", address: "" });
    } catch (e) { setMsg(e instanceof Error ? e.message : ""); }
  }
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Settings</h1>
      <p className="mt-1">Plan <span className="rounded bg-lime px-2 py-0.5 font-semibold text-midnight">{rest.plan}</span> · {rest.messageCredits} message credits</p>
      <p className="mt-2 max-w-xl text-sm text-slate">Subscription billing is not connected to a processor. The plan stored here is what the product enforces. Message credits are logged locally; buying more is not connected either.</p>
      <form onSubmit={save} className="card mt-4 grid gap-3 p-4">
        <label className="text-sm">Currency
          <input className="mt-1 uppercase" maxLength={3} value={rest.currency || ""} onChange={(e) => setRest({ ...rest, currency: e.target.value.toUpperCase() })} list="currencies" />
          <datalist id="currencies"><option value="GHS" /><option value="NGN" /><option value="USD" /><option value="EUR" /><option value="GBP" /></datalist>
        </label>
        <input value={rest.name} onChange={(e) => setRest({ ...rest, name: e.target.value })} />
        <input value={rest.address} onChange={(e) => setRest({ ...rest, address: e.target.value })} />
        <input value={rest.googleReviewUrl} onChange={(e) => setRest({ ...rest, googleReviewUrl: e.target.value })} placeholder="Google review link" />
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">Service charge bps<input type="number" value={rest.serviceChargeBps} onChange={(e) => setRest({ ...rest, serviceChargeBps: Number(e.target.value) })} /></label>
          <label className="text-sm">Tax bps<input type="number" value={rest.taxBps} onChange={(e) => setRest({ ...rest, taxBps: Number(e.target.value) })} /></label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="w-auto" checked={rest.receiptQr} onChange={(e) => setRest({ ...rest, receiptQr: e.target.checked })} /> Verification QR on receipts</label>
        {msg && <p>{msg}</p>}
        <button className="btn btn-primary">Save</button>
      </form>
      <h2 className="mt-8 font-heading text-2xl font-bold">Branches</h2>
      <ul className="mt-2">{branches.map((b) => <li key={b.id}>{b.name} · {b.address}</li>)}</ul>
      <form onSubmit={addBranch} className="mt-3 flex flex-wrap gap-2">
        <input className="max-w-xs" placeholder="Branch name" value={branch.name} onChange={(e) => setBranch({ ...branch, name: e.target.value })} />
        <input className="max-w-xs" placeholder="Address" value={branch.address} onChange={(e) => setBranch({ ...branch, address: e.target.value })} />
        <button className="btn btn-dark">Add branch</button>
      </form>
    </div>
  );
}
