"use client";

export type PaperWidth = "80mm" | "58mm";

export type KitchenPrefs = {
  autoPrintOnAccept: boolean;
  paperWidth: PaperWidth;
  soundEnabled: boolean;
  lateChimeEnabled: boolean;
  copies: number;
};

const STORAGE_KEY = "nibbl.kitchen.prefs.v1";

export const DEFAULT_KITCHEN_PREFS: KitchenPrefs = {
  autoPrintOnAccept: true,
  paperWidth: "80mm",
  soundEnabled: true,
  lateChimeEnabled: true,
  copies: 1,
};

export function loadKitchenPrefs(): KitchenPrefs {
  if (typeof window === "undefined") return DEFAULT_KITCHEN_PREFS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_KITCHEN_PREFS;
    const parsed = JSON.parse(raw) as Partial<KitchenPrefs>;
    return {
      autoPrintOnAccept:
        typeof parsed.autoPrintOnAccept === "boolean"
          ? parsed.autoPrintOnAccept
          : DEFAULT_KITCHEN_PREFS.autoPrintOnAccept,
      paperWidth: parsed.paperWidth === "58mm" ? "58mm" : "80mm",
      soundEnabled:
        typeof parsed.soundEnabled === "boolean"
          ? parsed.soundEnabled
          : DEFAULT_KITCHEN_PREFS.soundEnabled,
      lateChimeEnabled:
        typeof parsed.lateChimeEnabled === "boolean"
          ? parsed.lateChimeEnabled
          : DEFAULT_KITCHEN_PREFS.lateChimeEnabled,
      copies: parsed.copies === 2 ? 2 : 1,
    };
  } catch {
    return DEFAULT_KITCHEN_PREFS;
  }
}

export function saveKitchenPrefs(next: KitchenPrefs) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event("nibbl:kitchen-prefs"));
  } catch {
    /* ignore quota */
  }
}

let sharedAudioCtx: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/** Synthesizes a clean kitchen bell chime without external audio assets. */
export function playKitchenChime(kind: "new" | "late" | "ready") {
  const ctx = audioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const tones =
    kind === "late"
      ? [
          { f: 660, t: 0, d: 0.14 },
          { f: 520, t: 0.16, d: 0.14 },
          { f: 660, t: 0.32, d: 0.18 },
        ]
      : kind === "ready"
        ? [
            { f: 880, t: 0, d: 0.12 },
            { f: 1175, t: 0.12, d: 0.18 },
          ]
        : [
            { f: 988, t: 0, d: 0.11 },
            { f: 1318, t: 0.13, d: 0.22 },
          ];
  for (const n of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === "late" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(n.f, now + n.t);
    gain.gain.setValueAtTime(0.001, now + n.t);
    gain.gain.exponentialRampToValueAtTime(0.18, now + n.t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + n.t);
    osc.stop(now + n.t + n.d + 0.02);
  }
}
