"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { errText, staffApi } from "@/components/dash/Shell";
import { Alert, Button, FilePick, useToast } from "@/components/ui";
import { IconCheck, IconImage, IconX } from "@/components/ui/icons";
import { ACCEPTED_IMAGE_ATTR, canvasToOptimizedBlob } from "@/lib/image";
import { syncCachedRestaurant, type RestaurantProfile } from "@/lib/profile";

const STAGE = 224;
const EXPORT_SIZE = 512;

type CropState = {
  src: string;
  natW: number;
  natH: number;
  zoom: number;
  x: number;
  y: number;
};

export type LogoCropperHandle = {
  hasPending: () => boolean;
  savePending: () => Promise<RestaurantProfile | null>;
};

function clampOffset(x: number, y: number, natW: number, natH: number, zoom: number) {
  const baseScale = Math.max(STAGE / natW, STAGE / natH);
  const drawW = natW * baseScale * zoom;
  const drawH = natH * baseScale * zoom;
  const maxX = Math.max(0, (drawW - STAGE) / 2);
  const maxY = Math.max(0, (drawH - STAGE) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, x)),
    y: Math.min(maxY, Math.max(-maxY, y)),
  };
}

export const LogoCropper = forwardRef<
  LogoCropperHandle,
  {
    logoUrl?: string;
    restaurantName?: string;
    onChange: (rest: RestaurantProfile) => void;
    onPendingChange?: (pending: boolean) => void;
    compact?: boolean;
  }
>(function LogoCropper(
  { logoUrl, restaurantName, onChange, onPendingChange, compact = false },
  ref
) {
  const toast = useToast();
  const [crop, setCrop] = useState<CropState | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  useEffect(() => {
    onPendingChange?.(Boolean(crop));
  }, [crop, onPendingChange]);

  useEffect(() => {
    return () => {
      if (crop?.src) URL.revokeObjectURL(crop.src);
    };
  }, [crop?.src]);

  function onPick(file: File) {
    setErr("");
    if (file.type && !file.type.startsWith("image/")) {
      setErr("Choose an image file (WebP, PNG or JPG).");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErr("That photo is over 15 MB. Try a smaller one.");
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth < 64 || img.naturalHeight < 64) {
        URL.revokeObjectURL(url);
        setErr("Use a logo at least 64 pixels wide and tall.");
        return;
      }
      setCrop((prev) => {
        if (prev?.src) URL.revokeObjectURL(prev.src);
        return {
          src: url,
          natW: img.naturalWidth,
          natH: img.naturalHeight,
          zoom: 1,
          x: 0,
          y: 0,
        };
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setErr("That image couldn't be read. Try another PNG or JPG.");
    };
    img.src = url;
  }

  function cancelCrop() {
    if (crop?.src) URL.revokeObjectURL(crop.src);
    setCrop(null);
    setErr("");
  }

  async function saveCrop(throwOnError = false): Promise<RestaurantProfile | null> {
    if (!crop) return null;
    setBusy(true);
    setErr("");
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Could not read that image."));
        el.src = crop.src;
      });
      const canvas = document.createElement("canvas");
      canvas.width = EXPORT_SIZE;
      canvas.height = EXPORT_SIZE;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas is unavailable in this browser.");

      const ratio = EXPORT_SIZE / STAGE;
      const baseScale = Math.max(STAGE / crop.natW, STAGE / crop.natH);
      const drawW = crop.natW * baseScale * crop.zoom * ratio;
      const drawH = crop.natH * baseScale * crop.zoom * ratio;
      const dx = (EXPORT_SIZE - drawW) / 2 + crop.x * ratio;
      const dy = (EXPORT_SIZE - drawH) / 2 + crop.y * ratio;

      ctx.clearRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, dx, dy, drawW, drawH);

      const { blob, ext } = await canvasToOptimizedBlob(canvas, 0.88, "image/png");

      const body = new FormData();
      body.append("file", blob, `logo${ext}`);
      const updated = await staffApi<RestaurantProfile>("/api/profile/logo", {
        method: "POST",
        body,
      });
      syncCachedRestaurant(updated);
      onChange(updated);
      cancelCrop();
      toast.success("Logo saved.");
      return updated;
    } catch (e) {
      const msg = errText(e);
      setErr(msg);
      if (throwOnError) throw new Error(msg);
      return null;
    } finally {
      setBusy(false);
    }
  }

  useImperativeHandle(ref, () => ({
    hasPending: () => Boolean(crop),
    savePending: () => saveCrop(true),
  }));

  async function removeLogo() {
    setBusy(true);
    setErr("");
    try {
      const updated = await staffApi<RestaurantProfile>("/api/profile/logo", {
        method: "DELETE",
      });
      syncCachedRestaurant(updated);
      onChange(updated);
      toast.success("Logo removed.");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const initial = (restaurantName || "N").trim().charAt(0).toUpperCase() || "N";

  if (crop) {
    const baseScale = Math.max(STAGE / crop.natW, STAGE / crop.natH);
    const drawW = crop.natW * baseScale * crop.zoom;
    const drawH = crop.natH * baseScale * crop.zoom;
    return (
      <div className="grid justify-items-center gap-4 rounded-[24px] bg-[rgba(11,31,51,0.03)] p-5">
        <div className="text-center">
          <p className="text-[15px] font-semibold">Square crop preview</p>
          <p className="text-[13px] text-slate">Drag to centre your logo and adjust zoom.</p>
        </div>

        <div
          className="relative select-none overflow-hidden rounded-[24px] bg-white shadow-[0_0_0_2px_#2e5bff,0_16px_40px_-20px_rgba(11,31,51,0.35)]"
          style={{ width: STAGE, height: STAGE, touchAction: "none", cursor: "grab" }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              startX: e.clientX,
              startY: e.clientY,
              origX: crop.x,
              origY: crop.y,
            };
          }}
          onPointerMove={(e) => {
            if (!drag.current) return;
            const dx = e.clientX - drag.current.startX;
            const dy = e.clientY - drag.current.startY;
            const next = clampOffset(
              drag.current.origX + dx,
              drag.current.origY + dy,
              crop.natW,
              crop.natH,
              crop.zoom
            );
            setCrop((c) => (c ? { ...c, ...next } : c));
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        >
          <img
            src={crop.src}
            alt="Logo crop preview"
            draggable={false}
            style={{
              position: "absolute",
              left: (STAGE - drawW) / 2 + crop.x,
              top: (STAGE - drawH) / 2 + crop.y,
              width: drawW,
              height: drawH,
              maxWidth: "none",
              pointerEvents: "none",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-3 rounded-full border border-dashed border-white/80 shadow-[0_0_0_1px_rgba(11,31,51,0.18)]"
          />
        </div>

        <label className="flex w-full max-w-[260px] items-center gap-3 text-[13px] text-slate">
          <span>Zoom</span>
          <input
            type="range"
            min={1}
            max={3}
            step={0.02}
            value={crop.zoom}
            onChange={(e) => {
              const zoom = Number(e.target.value);
              setCrop((c) =>
                c ? { ...c, zoom, ...clampOffset(c.x, c.y, c.natW, c.natH, zoom) } : c
              );
            }}
            className="flex-1 accent-[#2e5bff]"
            aria-label="Logo zoom"
          />
          <span className="w-10 text-right font-mono">{Math.round(crop.zoom * 100)}%</span>
        </label>

        {err ? (
          <Alert tone="error" className="w-full">
            {err}
          </Alert>
        ) : null}

        <div className="flex w-full max-w-[300px] gap-2">
          <Button
            type="button"
            variant="soft"
            className="flex-1"
            onClick={cancelCrop}
            disabled={busy}
            leading={<IconX size={16} />}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            className="flex-1"
            onClick={() => void saveCrop(false)}
            loading={busy}
            leading={<IconCheck size={16} />}
          >
            Save logo
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <div
        className={`flex items-center gap-4 ${compact ? "" : "rounded-[24px] bg-[rgba(11,31,51,0.03)] p-4"}`}
      >
        <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-[22px] bg-white shadow-[0_1px_2px_rgba(11,31,51,0.06),0_8px_24px_-12px_rgba(11,31,51,0.22)]">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt={`${restaurantName || "Restaurant"} logo`}
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="font-heading text-2xl font-bold text-slate/60">{initial}</span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">Restaurant logo</p>
          <p className="mt-0.5 text-[13px] leading-[18px] text-slate">
            Shown on your guest menu and PDF receipts. Optimized to WebP automatically.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <FilePick
              accept={ACCEPTED_IMAGE_ATTR}
              onPick={onPick}
              variant={logoUrl ? "white" : "primary"}
              size="sm"
              disabled={busy}
              leading={<IconImage size={16} />}
              label="Upload restaurant logo"
            >
              {logoUrl ? "Change logo" : "Upload logo"}
            </FilePick>
            {logoUrl ? (
              <Button type="button" variant="ghost" size="sm" loading={busy} onClick={removeLogo}>
                Remove
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {err ? <Alert tone="error">{err}</Alert> : null}
    </div>
  );
});
