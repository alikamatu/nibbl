"use client";

import { useEffect, useRef } from "react";

type P = { x: number; y: number; c: number; ph: number; s: number };

const COLORS = ["#2E5BFF", "#0B1F33", "#7C97FF"];

/**
 * Hero background: a field of small rounded "modules" (the Nibbl mark is a grid of them).
 * Far from the pointer they rest as a faint dotted grid that breathes; near it they
 * stretch into dashes, swirl around it and push out into a ring. When the pointer is
 * idle (or on touch screens) a slow ghost cursor keeps the field moving.
 */
export function ModuleField({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let pts: P[] = [];
    let raf = 0;
    let running = false;
    const start = performance.now();
    const mouse = { x: NaN, y: NaN, tx: 0, ty: 0, last: -1e9 };

    function build() {
      const rect = canvas!.getBoundingClientRect();
      const nw = Math.round(rect.width);
      const nh = Math.round(rect.height);
      if (nw === w && nh === h && pts.length) return;
      w = nw;
      h = nh;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas!.width = Math.round(w * dpr);
      canvas!.height = Math.round(h * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const gap = w < 640 ? 22 : 28;
      pts = [];
      for (let y = gap / 2; y < h + gap; y += gap) {
        for (let x = gap / 2; x < w + gap; x += gap) {
          const r = Math.random();
          pts.push({
            x: x + (Math.random() - 0.5) * gap * 0.6,
            y: y + (Math.random() - 0.5) * gap * 0.6,
            c: r < 0.6 ? 0 : r < 0.85 ? 2 : 1,
            ph: Math.random() * Math.PI * 2,
            s: 0.7 + Math.random() * 0.6,
          });
        }
      }
    }

    function draw(now: number) {
      const t = (now - start) / 1000;
      if (now - mouse.last > 2200) {
        mouse.tx = w * (0.5 + 0.3 * Math.sin(t * 0.31));
        mouse.ty = h * (0.46 + 0.2 * Math.sin(t * 0.47 + 1.3));
      }
      if (Number.isNaN(mouse.x)) {
        mouse.x = mouse.tx;
        mouse.y = mouse.ty;
      }
      mouse.x += (mouse.tx - mouse.x) * 0.06;
      mouse.y += (mouse.ty - mouse.y) * 0.06;

      ctx!.clearRect(0, 0, w, h);
      ctx!.lineCap = "round";
      const R = Math.max(190, Math.min(340, w * 0.22));

      for (const p of pts) {
        const x0 = p.x + Math.sin(p.y * 0.011 + t * 0.7 + p.ph) * 3.2;
        const y0 = p.y + Math.cos(p.x * 0.009 + t * 0.55) * 3.2;
        const dx = x0 - mouse.x;
        const dy = y0 - mouse.y;
        const d = Math.hypot(dx, dy) || 1;
        const f = Math.max(0, 1 - d / R);
        const e = f * f * (3 - 2 * f);
        const nx = dx / d;
        const ny = dy / d;
        // ripple that travels out from the pointer
        const ripple = Math.max(0, Math.sin(d * 0.045 - t * 3.2)) * e;
        const push = e * 34 + ripple * 6;
        const swirl = e * 22;
        const x = x0 + nx * push - ny * swirl;
        const y = y0 + ny * push + nx * swirl;
        const len = (1 + e * 11 + ripple * 3) * p.s;
        const ang = Math.atan2(ny, nx) + Math.PI / 2 + e * 0.9;
        const ca = Math.cos(ang) * len * 0.5;
        const sa = Math.sin(ang) * len * 0.5;

        ctx!.globalAlpha = p.c === 1 ? 0.06 + e * 0.8 : 0.1 + e * 0.85;
        ctx!.strokeStyle = COLORS[p.c];
        ctx!.lineWidth = 2.2 + e * 0.8;
        ctx!.beginPath();
        ctx!.moveTo(x - ca, y - sa);
        ctx!.lineTo(x + ca, y + sa);
        ctx!.stroke();
      }
      ctx!.globalAlpha = 1;
    }

    function loop(now: number) {
      draw(now);
      raf = requestAnimationFrame(loop);
    }
    function play() {
      if (running || reduce) return;
      running = true;
      raf = requestAnimationFrame(loop);
    }
    function pause() {
      running = false;
      cancelAnimationFrame(raf);
    }

    function onMove(e: PointerEvent) {
      if (e.pointerType === "touch") return;
      const r = canvas!.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      if (x < 0 || y < 0 || x > r.width || y > r.height) return;
      mouse.tx = x;
      mouse.ty = y;
      mouse.last = performance.now();
    }

    build();
    if (reduce) draw(start + 4000);

    const ro = new ResizeObserver(() => {
      build();
      if (reduce) draw(start + 4000);
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([en]) => (en.isIntersecting ? play() : pause()));
    io.observe(canvas);
    const onVis = () => (document.hidden ? pause() : play());
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pointermove", onMove, { passive: true });

    return () => {
      pause();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={className}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        display: "block",
        pointerEvents: "none",
      }}
    />
  );
}
