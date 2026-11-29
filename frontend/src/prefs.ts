/* Appearance & accessibility preferences — per browser, applied as attributes on <html>. */
export type Prefs = {
  theme: "light" | "dark" | "contrast";
  scale: number;            // 0.9 … 1.3
  spacing: "normal" | "wide";
  dyslexia: boolean;
  reduceMotion: boolean;
};

export const DEFAULT_PREFS: Prefs = {
  theme: "light", scale: 1, spacing: "normal", dyslexia: false,
  reduceMotion: typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches,
};

export function loadPrefs(): Prefs {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem("pulse-prefs") || "{}") }; } catch { return DEFAULT_PREFS; }
}

export function applyPrefs(p: Prefs) {
  const el = document.documentElement;
  el.dataset.theme = p.theme;
  el.dataset.spacing = p.spacing;
  el.dataset.dyslexia = String(p.dyslexia);
  el.dataset.motion = p.reduceMotion ? "reduce" : "full";
  el.style.setProperty("--ui-scale", String(p.scale));
  try { localStorage.setItem("pulse-prefs", JSON.stringify(p)); } catch { /* ignore */ }
}
