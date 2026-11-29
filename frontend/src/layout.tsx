import { useEffect, useRef } from "react";

/* Drag handle for resizable side panels. Reports the new width while dragging and once on release.
   Works with mouse, touch and pen (pointer events); arrow keys resize too, for keyboard users. */
export function Resizer({ width, onResize, onEnd, label, side = "right" }: {
  width: number; onResize: (w: number) => void; onEnd?: (w: number) => void; label: string; side?: "right" | "left";
}) {
  const start = useRef<{ x: number; w: number } | null>(null);
  useEffect(() => () => document.documentElement.classList.remove("resizing"), []);
  const last = useRef(width);
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* old browsers */ }
    start.current = { x: e.clientX, w: width };
    document.documentElement.classList.add("resizing");
    // the drag must always end, even if the button is released outside the window or the tab loses focus
    const stop = () => { up(); removeEventListener("pointerup", stop); removeEventListener("blur", stop); };
    addEventListener("pointerup", stop);
    addEventListener("blur", stop);
  };
  const move = (e: React.PointerEvent) => {
    if (!start.current) return;
    const dx = (e.clientX - start.current.x) / (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1);
    last.current = Math.round(start.current.w + (side === "right" ? dx : -dx));
    onResize(last.current);
  };
  const up = () => {
    document.documentElement.classList.remove("resizing");
    if (!start.current) return;
    start.current = null;
    onEnd?.(last.current);
  };
  const key = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 12;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const w = width + ((e.key === "ArrowRight") === (side === "right") ? step : -step);
      onResize(w); onEnd?.(w);
    }
  };
  return (
    <div className={`resizer resizer-${side}`} role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
         title={label} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onKeyDown={key}>
      <i />
    </div>
  );
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function stored<T extends string | number>(key: string, def: T): T {
  try {
    const v = localStorage.getItem(key);
    if (v === null) return def;
    return (typeof def === "number" ? Number(v) || def : v) as T;
  } catch { return def; }
}
export function store(key: string, v: string | number) {
  try { localStorage.setItem(key, String(v)); } catch { /* ignore */ }
}
