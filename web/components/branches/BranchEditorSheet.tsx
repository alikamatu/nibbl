"use client";

import { useEffect, useState } from "react";
import { HoursEditor } from "@/components/brand/HoursEditor";
import { errText, staffApi } from "@/components/dash/Shell";
import {
  Alert,
  Button,
  Field,
  Input,
  LinkButton,
  Sheet,
  Switch,
  useConfirm,
  useToast,
} from "@/components/ui";
import { IconCheck } from "@/components/ui/icons";
import { isPlanLimitError } from "@/lib/billing";
import { defaultHours, type DayHours } from "@/lib/profile";

export type BranchRecord = {
  id: string;
  name: string;
  address: string;
  city?: string;
  landmark?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  managerName?: string;
  mapsUrl?: string;
  googleReviewUrl?: string;
  timezone?: string;
  hours?: DayHours[];
  paused?: boolean;
  isPrimary?: boolean;
};

type Props = {
  open: boolean;
  branch: BranchRecord | null; // null = create new branch
  totalBranches: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLimitError?: (msg: string) => void;
};

export function BranchEditorSheet({
  open,
  branch,
  totalBranches,
  onClose,
  onSaved,
  onLimitError,
}: Props) {
  const toast = useToast();
  const confirm = useConfirm();

  const [name, setName] = useState("");
  const [managerName, setManagerName] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [landmark, setLandmark] = useState("");
  const [mapsUrl, setMapsUrl] = useState("");
  const [googleReviewUrl, setGoogleReviewUrl] = useState("");
  const [customHours, setCustomHours] = useState(false);
  const [hours, setHours] = useState<DayHours[]>(() => defaultHours());
  const [isPrimary, setIsPrimary] = useState(false);
  const [paused, setPaused] = useState(false);

  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [isLimit, setIsLimit] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(branch?.name || "");
    setManagerName(branch?.managerName || "");
    setPhone(branch?.phone || "");
    setWhatsapp(branch?.whatsapp || "");
    setEmail(branch?.email || "");
    setAddress(branch?.address || "");
    setCity(branch?.city || "");
    setLandmark(branch?.landmark || "");
    setMapsUrl(branch?.mapsUrl || "");
    setGoogleReviewUrl(branch?.googleReviewUrl || "");
    const hasCustom = Boolean(branch?.hours && branch.hours.length === 7);
    setCustomHours(hasCustom);
    setHours(hasCustom ? branch!.hours! : defaultHours());
    setIsPrimary(Boolean(branch?.isPrimary));
    setPaused(Boolean(branch?.paused));
    setErr("");
    setIsLimit(false);
    setBusy("");
  }, [open, branch]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setIsLimit(false);
    if (!name.trim()) {
      setErr("Name the branch, like East Legon or Osu.");
      return;
    }
    setBusy("save");
    try {
      const payload = {
        name: name.trim(),
        managerName: managerName.trim(),
        phone: phone.trim(),
        whatsapp: whatsapp.trim(),
        email: email.trim(),
        address: address.trim(),
        city: city.trim(),
        landmark: landmark.trim(),
        mapsUrl: mapsUrl.trim(),
        googleReviewUrl: googleReviewUrl.trim(),
        hours: customHours ? hours : [],
        isPrimary,
        paused,
      };
      if (branch) {
        await staffApi(`/api/branches/${branch.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        toast.success(`${name.trim()} updated.`);
      } else {
        await staffApi("/api/branches", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        toast.success(`${name.trim()} added.`);
      }
      await onSaved();
      onClose();
    } catch (ex) {
      const msg = errText(ex);
      setErr(msg);
      if (isPlanLimitError(ex)) {
        setIsLimit(true);
        onLimitError?.(msg);
      }
    } finally {
      setBusy("");
    }
  }

  async function handleDelete() {
    if (!branch) return;
    const ok = await confirm({
      title: `Delete ${branch.name}?`,
      body: "You can only delete a branch with no tables or active orders. This cannot be undone.",
      confirm: "Delete branch",
      tone: "danger",
    });
    if (!ok) return;
    setBusy("delete");
    setErr("");
    try {
      await staffApi(`/api/branches/${branch.id}`, { method: "DELETE" });
      toast.success(`${branch.name} deleted.`);
      await onSaved();
      onClose();
    } catch (ex) {
      setErr(errText(ex));
    } finally {
      setBusy("");
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={branch ? `Edit ${branch.name}` : "Add a branch"}
      description="Branch contact details appear on receipts, table menus, and Google Maps links for guests dining at this location."
    >
      <form onSubmit={save} className="grid gap-6 pb-2" noValidate>
        {err ? <Alert tone="error">{err}</Alert> : null}
        {isLimit ? (
          <LinkButton href="/dashboard/settings#billing" size="sm" variant="primary">
            Add extra branch or upgrade plan
          </LinkButton>
        ) : null}

        {/* Identity & Manager */}
        <section className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Branch name">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="East Legon"
                maxLength={60}
                data-autofocus
              />
            </Field>
            <Field label="Branch manager" optional>
              <Input
                value={managerName}
                onChange={(e) => setManagerName(e.target.value)}
                placeholder="Kwame Mensah"
                maxLength={60}
              />
            </Field>
          </div>
        </section>

        {/* Contact details */}
        <section className="grid gap-4 border-t border-[rgba(11,31,51,0.08)] pt-5">
          <div>
            <p className="u-label">Branch contact</p>
            <p className="u-hint">
              Overrides the main restaurant phone, WhatsApp, and email on this branch&apos;s guest
              menu and printed receipts.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Phone number" optional>
              <Input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+233 24 000 0000"
                maxLength={24}
                autoComplete="tel"
              />
            </Field>
            <Field label="WhatsApp number" optional>
              <Input
                type="tel"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="+233 55 000 0000"
                maxLength={24}
              />
            </Field>
          </div>
          <Field label="Branch email" optional>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="eastlegon@yourvenue.com"
              maxLength={100}
              autoComplete="email"
            />
          </Field>
        </section>

        {/* Location & Links */}
        <section className="grid gap-4 border-t border-[rgba(11,31,51,0.08)] pt-5">
          <p className="u-label">Location &amp; Google links</p>
          <Field label="Street address" optional>
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="12 Lagos Avenue"
              maxLength={140}
              autoComplete="street-address"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="City / Area" optional>
              <Input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Accra"
                maxLength={60}
              />
            </Field>
            <Field label="Landmark / Directions" optional>
              <Input
                value={landmark}
                onChange={(e) => setLandmark(e.target.value)}
                placeholder="Opposite A&C Mall"
                maxLength={100}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Google Maps link" optional>
              <Input
                type="url"
                value={mapsUrl}
                onChange={(e) => setMapsUrl(e.target.value)}
                placeholder="maps.google.com/…"
                maxLength={300}
              />
            </Field>
            <Field label="Google review link" optional>
              <Input
                type="url"
                value={googleReviewUrl}
                onChange={(e) => setGoogleReviewUrl(e.target.value)}
                placeholder="g.page/r/…"
                maxLength={300}
              />
            </Field>
          </div>
        </section>

        {/* Opening hours override */}
        <section className="grid gap-4 border-t border-[rgba(11,31,51,0.08)] pt-5">
          <Switch
            card
            label="Custom opening hours for this branch"
            description="Turn off to inherit your main restaurant opening hours from Settings."
            checked={customHours}
            onChange={setCustomHours}
          />
          {customHours ? <HoursEditor value={hours} onChange={setHours} /> : null}
        </section>

        {/* Status & Primary */}
        <section className="grid gap-3 border-t border-[rgba(11,31,51,0.08)] pt-5">
          <Switch
            card
            label="Accepting table orders"
            description="Pause this branch if it is temporarily closed — guests can still browse the menu."
            checked={!paused}
            onChange={(active) => setPaused(!active)}
          />
          <Switch
            card
            label="Primary / HQ branch"
            description="Pins this branch first across pickers and reports."
            checked={isPrimary}
            onChange={setIsPrimary}
          />
        </section>

        <div className="grid gap-2.5 border-t border-[rgba(11,31,51,0.08)] pt-4">
          <Button
            type="submit"
            size="lg"
            block
            loading={busy === "save"}
            leading={<IconCheck size={18} />}
          >
            {branch ? "Save branch details" : "Create branch"}
          </Button>
          {branch && totalBranches > 1 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              block
              loading={busy === "delete"}
              className="!text-[#b91c1c] hover:!bg-[#fee2e2]/60"
              onClick={handleDelete}
            >
              Delete branch
            </Button>
          ) : null}
        </div>
      </form>
    </Sheet>
  );
}
