"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Portal } from "@/components/ui";
import { IconArrowLeft, IconArrowRight, IconImage, IconX } from "@/components/ui/icons";

export type GallerySlide = {
  id: string;
  url: string;
  caption?: string;
};

export function DishGallery({
  slides,
  activeIndex,
  onSelect,
  backHref,
  itemName,
}: {
  slides: GallerySlide[];
  activeIndex: number;
  onSelect: (index: number) => void;
  backHref: string;
  itemName: string;
}) {
  const [lightbox, setLightbox] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const safeIndex = slides.length ? Math.min(Math.max(0, activeIndex), slides.length - 1) : 0;
  const active = slides[safeIndex];

  useEffect(() => {
    if (!lightbox) {
      setZoomed(false);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(false);
      if (e.key === "ArrowRight" && slides.length > 1) onSelect((safeIndex + 1) % slides.length);
      if (e.key === "ArrowLeft" && slides.length > 1)
        onSelect((safeIndex - 1 + slides.length) % slides.length);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [lightbox, safeIndex, slides.length, onSelect]);

  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    if (t) swipe.current = { x: t.clientX, y: t.clientY };
  }

  function onTouchEnd(e: React.TouchEvent) {
    if (!swipe.current || slides.length < 2) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - swipe.current.x;
    const dy = t.clientY - swipe.current.y;
    swipe.current = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) onSelect((safeIndex + 1) % slides.length);
      else onSelect((safeIndex - 1 + slides.length) % slides.length);
    }
  }

  return (
    <>
      <div className="guest-hero -mt-2" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {active ? (
          <button
            type="button"
            className="block h-full w-full cursor-zoom-in"
            aria-label={`View ${active.caption || itemName} fullscreen`}
            onClick={() => setLightbox(true)}
          >
            <img
              key={active.url}
              src={active.url}
              alt={active.caption || itemName}
              decoding="async"
              fetchPriority="high"
              className="guest-hero-img"
            />
          </button>
        ) : (
          <div className="grid h-full place-items-center text-[#94a2b3]">
            <IconImage size={40} />
          </div>
        )}

        <Link
          href={backHref}
          className="u-btn u-btn-white u-btn-sm u-btn-icon absolute left-4 top-4 z-10"
          aria-label="Back to the menu"
        >
          <IconArrowLeft size={18} />
        </Link>

        {active?.caption ? (
          <span className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-full bg-midnight/80 px-3 py-1 text-[12px] font-semibold text-white backdrop-blur-sm">
            {active.caption}
          </span>
        ) : null}

        {slides.length > 1 ? (
          <span className="pointer-events-none absolute bottom-3 right-3 z-10 rounded-full bg-midnight/75 px-2.5 py-1 font-mono text-[11px] font-bold text-white backdrop-blur-sm">
            {safeIndex + 1} / {slides.length}
          </span>
        ) : null}
      </div>

      {slides.length > 1 ? (
        <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1">
          {slides.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelect(idx)}
              aria-label={s.caption || `Photo ${idx + 1}`}
              aria-current={idx === safeIndex ? "true" : undefined}
              className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-[14px] bg-[#e6ebf2] transition ${
                idx === safeIndex
                  ? "ring-2 ring-[#2e5bff] ring-offset-2 ring-offset-[#f6f8fb]"
                  : "opacity-70 hover:opacity-100"
              }`}
            >
              <img
                src={s.url}
                alt=""
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            </button>
          ))}
        </div>
      ) : null}

      {lightbox && active ? (
        <Portal>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={active.caption || itemName}
            className="fixed inset-0 z-[100] flex flex-col bg-[#061220]/95 text-white backdrop-blur-md"
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-4">
              <div className="min-w-0">
                <p className="truncate font-heading text-base font-bold">
                  {active.caption || itemName}
                </p>
                {slides.length > 1 ? (
                  <p className="font-mono text-xs text-white/60">
                    {safeIndex + 1} of {slides.length}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setZoomed((z) => !z)}
                  className="rounded-full bg-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/25"
                >
                  {zoomed ? "1× Fit" : "2× Zoom"}
                </button>
                <button
                  type="button"
                  aria-label="Close fullscreen image"
                  onClick={() => setLightbox(false)}
                  className="grid h-10 w-10 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
                >
                  <IconX size={20} />
                </button>
              </div>
            </div>

            <div
              className="relative flex flex-1 items-center justify-center overflow-auto p-4"
              onClick={() => setZoomed((z) => !z)}
            >
              <img
                src={active.url}
                alt={active.caption || itemName}
                className={`max-h-full max-w-full rounded-[16px] object-contain transition-transform duration-300 ${
                  zoomed ? "scale-[1.85] cursor-zoom-out" : "cursor-zoom-in"
                }`}
              />

              {slides.length > 1 ? (
                <>
                  <button
                    type="button"
                    aria-label="Previous photo"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect((safeIndex - 1 + slides.length) % slides.length);
                    }}
                    className="absolute left-3 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/15 text-white backdrop-blur-sm hover:bg-white/25"
                  >
                    <IconArrowLeft size={20} />
                  </button>
                  <button
                    type="button"
                    aria-label="Next photo"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect((safeIndex + 1) % slides.length);
                    }}
                    className="absolute right-3 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/15 text-white backdrop-blur-sm hover:bg-white/25"
                  >
                    <IconArrowRight size={20} />
                  </button>
                </>
              ) : null}
            </div>

            {slides.length > 1 ? (
              <div className="flex justify-center gap-2 overflow-x-auto px-4 pb-[calc(16px+var(--safe-b))] pt-2">
                {slides.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onSelect(idx)}
                    className={`h-12 w-12 shrink-0 overflow-hidden rounded-[12px] transition ${
                      idx === safeIndex
                        ? "ring-2 ring-lime ring-offset-2 ring-offset-[#061220]"
                        : "opacity-55 hover:opacity-100"
                    }`}
                  >
                    <img src={s.url} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </Portal>
      ) : null}
    </>
  );
}
