"use client";

import { useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import { Alert, Button, FilePick, useToast } from "@/components/ui";
import { IconImage } from "@/components/ui/icons";
import { ACCEPTED_IMAGE_ATTR, optimizeImageFile } from "@/lib/image";
import { syncCachedRestaurant, type RestaurantProfile } from "@/lib/profile";

export function CoverUpload({
  coverUrl,
  logoUrl,
  restaurantName,
  description,
  onChange,
}: {
  coverUrl?: string;
  logoUrl?: string;
  restaurantName?: string;
  description?: string;
  onChange: (rest: RestaurantProfile) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function onPick(file: File) {
    setErr("");
    if (file.size > 15 * 1024 * 1024) {
      setErr("That photo is too large. Try one under 15 MB.");
      return;
    }

    setBusy(true);
    try {
      // Resize to max 1600×900 and convert to WebP before upload for instant guest loading.
      const optimized = await optimizeImageFile(file, {
        minWidth: 320,
        minHeight: 100,
        maxWidth: 1600,
        maxHeight: 900,
        quality: 0.82,
      });
      const body = new FormData();
      body.append("file", optimized.blob, optimized.filename);
      const updated = await staffApi<RestaurantProfile>("/api/profile/cover", {
        method: "POST",
        body,
      });
      syncCachedRestaurant(updated);
      onChange(updated);
      toast.success("Cover photo optimized and saved.");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function removeCover() {
    setBusy(true);
    setErr("");
    try {
      const updated = await staffApi<RestaurantProfile>("/api/profile/cover", {
        method: "DELETE",
      });
      syncCachedRestaurant(updated);
      onChange(updated);
      toast.success("Cover photo removed.");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="overflow-hidden rounded-[24px] bg-white shadow-[var(--ui-shadow-1)]">
        <div className="relative aspect-[16/7] w-full overflow-hidden bg-gradient-to-br from-[#0b1f33] via-[#173657] to-[#2e5bff]">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={`${restaurantName || "Restaurant"} cover banner`}
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="grid h-full w-full place-items-center text-white/60">
              <div className="grid justify-items-center gap-1.5 px-4 text-center">
                <IconImage size={28} />
                <span className="text-[13px] font-medium">
                  Wide banner · 600px+ · auto-optimized to WebP
                </span>
              </div>
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/45 to-transparent" />
        </div>
        <div className="flex items-center gap-3 p-4">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt=""
              decoding="async"
              className="h-12 w-12 shrink-0 rounded-[14px] object-cover shadow-[0_2px_8px_rgba(11,31,51,0.14)]"
            />
          ) : (
            <span className="dash-avatar shrink-0">
              {(restaurantName || "N").trim().charAt(0).toUpperCase() || "N"}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate font-heading text-[18px] font-bold tracking-tight">
              {restaurantName || "Your restaurant"}
            </p>
            <p className="truncate text-[13px] text-slate">
              {description || "Guest menu header preview"}
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FilePick
          accept={ACCEPTED_IMAGE_ATTR}
          onPick={onPick}
          variant={coverUrl ? "white" : "primary"}
          size="md"
          disabled={busy}
          leading={<IconImage size={18} />}
          label="Upload cover photo"
        >
          {busy ? "Optimizing…" : coverUrl ? "Change cover photo" : "Upload cover photo"}
        </FilePick>
        {coverUrl ? (
          <Button type="button" variant="ghost" size="sm" loading={busy} onClick={removeCover}>
            Remove
          </Button>
        ) : null}
      </div>

      {err ? <Alert tone="error">{err}</Alert> : null}
    </div>
  );
}
