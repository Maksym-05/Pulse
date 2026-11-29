import { T, L } from "./i18n";
import { useEffect, useRef, useState } from "react";

/** Track the rendered width so SVG text stays at its real pixel size. */
function useWidth(fallback = 560) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
import { ChartSpec, money } from "./api";

const SERIES = ["#2D5BFF", "#7C93C9", "#1F8A5B", "#E0A526", "#8E5BD6", "#5B6B82", "#C7CEDB"];

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

const MONTH_RX = /^(січ|лют|бер|кві|тра|чер|лип|сер|вер|жов|лис|гру|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\S*\s+\d{4}$/i;
/** Fit a category label into `px` pixels: months become «жов», other labels are shortened. */
export function fitLabel(l: string, px: number) {
  const max = Math.max(3, Math.floor(px / 6.6));
  if (l.length <= max) return l;
  const m = l.match(MONTH_RX);
  if (m) return m[1];
  return l.slice(0, Math.max(2, max - 1)) + "…";
}

function compact(v: number) {
  const a = Math.abs(v);
  if (a >= 1000) return `${(v / 1000).toFixed(a >= 10000 ? 0 : 1)}k`;
  return `${Math.round(v)}`;
}

/** Bars, supports negative values (e.g. month-over-month deltas). */
const fmtVal = (v: number, unit?: string) => (!unit || unit === "₴" || unit === "грн" || unit === "UAH" ? money(v) : `${compact(v)} ${unit}`);

/** Floating label that unfolds next to the hovered mark: full name + exact value. */
function Tip({ x, y, label, value, sub }: { x: number; y: number; label: string; value: string; sub?: string }) {
  return (
    <div className="chart-tip" style={{ left: x, top: y }} key={label + value} role="tooltip">
      <b>{label}</b><span>{value}{sub ? <small>{sub}</small> : null}</span>
    </div>
  );
}

/** Long category names: horizontal bars, so every label is readable in full. */
export function HBars({ labels, values, unit }: { labels: string[]; values: number[]; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...values.map(Math.abs), 1);
  const total = values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
  return (
    <ul className="hbars" role="img" aria-label={T("Стовпчикова діаграма")} onMouseLeave={() => setHover(null)}>
      {labels.map((l, i) => {
        const v = values[i];
        return (
          <li key={l + i} className={hover === null ? "" : hover === i ? "on" : "dim"} style={{ "--i": i } as React.CSSProperties}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0}>
            <span className="hb-label" title={l}><span>{l}</span></span>
            <span className="hb-track"><i className={v < 0 ? "neg" : ""} style={{ width: `${(Math.abs(v) / max) * 100}%`, background: v < 0 ? "#1F8A5B" : SERIES[0] }} /></span>
            <span className="hb-val">{fmtVal(v, unit)}{v > 0 && <small>{Math.round((v / total) * 100)}%</small>}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function Bars({ labels, values, unit = "₴", height = 190, highlightLast = false, secondary }: {
  labels: string[]; values: number[]; unit?: string; height?: number; highlightLast?: boolean;
  secondary?: { values: number[]; name: string };
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth();
  const all = [...values, ...(secondary?.values ?? []), 0];
  const hi = niceMax(Math.max(...all)), lo = Math.min(...all) < 0 ? -niceMax(-Math.min(...all)) : 0;
  const H = height, padL = 40, padB = 26, padT = 18;
  const innerH = H - padB - padT, innerW = W - padL - 8;
  const y = (v: number) => padT + ((hi - v) / (hi - lo)) * innerH;
  const slot = innerW / labels.length;
  const bw = Math.min(46, slot * (secondary ? 0.34 : 0.56));
  const ticks = [lo, lo / 2, 0, hi / 2, hi].filter((t, i, a) => a.indexOf(t) === i && (lo < 0 || t >= 0));
  const cut = labels.some((l) => fitLabel(l, slot - 6) !== l && !MONTH_RX.test(l));
  if (cut && !secondary && W > 0) return <div ref={ref}><HBars labels={labels} values={values} unit={unit} /></div>;
  return (
    <div ref={ref} className="chart-wrap">
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="chart" role="img" aria-label={T("Стовпчикова діаграма")}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} x2={W - 8} y1={y(t)} y2={y(t)} className={t === 0 ? "axis0" : "grid"} />
          <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="tick">{compact(t)}</text>
        </g>
      ))}
      {labels.map((l, i) => {
        const cx = padL + slot * i + slot / 2;
        const v = values[i];
        const x = secondary ? cx - bw - 1 : cx - bw / 2;
        const active = hover === i;
        const fill = v < 0 ? "#1F8A5B" : highlightLast && i === labels.length - 1 ? "#2D5BFF" : highlightLast ? "#AEBBD9" : "#2D5BFF";
        return (
          <g key={l + i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect x={padL + slot * i} y={padT} width={slot} height={innerH} fill="transparent" />
            <rect x={x} width={bw} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))}
                  rx={3} fill={fill} opacity={hover === null || active ? 1 : 0.55}
                  className={`bar ${v < 0 ? "neg" : ""}`} style={{ "--i": i } as React.CSSProperties} />
            {secondary && (
              <rect x={cx + 1} width={bw} y={Math.min(y(secondary.values[i]), y(0))}
                    height={Math.max(1, Math.abs(y(secondary.values[i]) - y(0)))} rx={3} fill="#C9D3E6"
                    opacity={hover === null || active ? 1 : 0.55} className="bar bar2" style={{ "--i": i } as React.CSSProperties} />
            )}
            <text x={cx} y={H - 8} textAnchor="middle" className="tick"><title>{l}</title>{fitLabel(l, slot - 6)}</text>

          </g>
        );
      })}
    </svg>
    {hover !== null && (
      <Tip x={padL + slot * hover + slot / 2} y={Math.min(y(values[hover]), y(0))} label={labels[hover]}
           value={fmtVal(values[hover], unit)} sub={secondary ? `${secondary.name}: ${money(secondary.values[hover])}` : undefined} />
    )}
    </div>
  );
}

export function Line({ labels, values, height = 170 }: { labels: string[]; values: number[]; height?: number }) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const H = height, padL = 40, padB = 26, padT = 18;
  const hi = niceMax(Math.max(...values, 1));
  const x = (i: number) => padL + (i * (W - padL - 16)) / Math.max(1, labels.length - 1);
  const y = (v: number) => padT + (1 - v / hi) * (H - padB - padT);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
  return (
    <div ref={ref} className="chart-wrap" onMouseLeave={() => setHover(null)}>
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="chart" role="img" aria-label={T("Лінійний графік")}>
      {[0, hi / 2, hi].map((t) => (
        <g key={t}>
          <line x1={padL} x2={W - 8} y1={y(t)} y2={y(t)} className={t === 0 ? "axis0" : "grid"} />
          <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="tick">{compact(t)}</text>
        </g>
      ))}
      <path d={`${d} L${x(values.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill="#2D5BFF" opacity={0.08} className="line-area" />
      <path d={d} fill="none" stroke="#2D5BFF" strokeWidth={2.2} strokeLinejoin="round" pathLength={1} className="line-path" />
      {values.map((v, i) => {
        const step = (W - padL - 16) / Math.max(1, labels.length - 1);
        return (
          <g key={i} onMouseEnter={() => setHover(i)}>
            <rect x={x(i) - step / 2} y={padT} width={step} height={H - padT} fill="transparent" />
            <circle cx={x(i)} cy={y(v)} r={hover === i ? 6 : 3.5} stroke="#2D5BFF" strokeWidth={2} className="line-dot"
                    style={{ fill: hover === i ? "#2D5BFF" : "var(--card)", "--i": i } as React.CSSProperties} />
            <text x={x(i)} y={H - 8} textAnchor="middle" className={`tick ${hover === i ? "tick-on" : ""}`}>{fitLabel(labels[i], step - 6)}</text>
            {step >= 48 && hover !== i && <text x={x(i)} y={y(v) - 9} textAnchor="middle" className="val-sm">{compact(v)}</text>}
          </g>
        );
      })}
    </svg>
    {hover !== null && <Tip x={x(hover)} y={y(values[hover])} label={labels[hover]} value={money(values[hover])} />}
    </div>
  );
}

export function Donut({ labels, values: raw }: { labels: string[]; values: number[] }) {
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const values = raw.map((v, i) => (hidden.has(i) ? 0 : v));
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const R = 62, r = 40, C = 80;
  let acc = 0;
  const arcs = values.map((v, i) => {
    const a0 = (acc / total) * Math.PI * 2 - Math.PI / 2;
    acc += v;
    const a1 = (acc / total) * Math.PI * 2 - Math.PI / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad: number, a: number) => `${C + rad * Math.cos(a)},${C + rad * Math.sin(a)}`;
    return <path key={i} fill={SERIES[i % SERIES.length]} className={`arc ${hover === i ? "on" : hover !== null ? "dim" : ""}`}
                 style={{ "--i": i } as React.CSSProperties} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                 d={`M${p(R, a0)} A${R},${R} 0 ${large} 1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 ${large} 0 ${p(r, a0)} Z`} />;
  });
  return (
    <div className="donut">
      <svg viewBox="0 0 160 160" width={150} height={150} role="img" aria-label={T("Кругова діаграма")}>{arcs}
        <text x={80} y={78} textAnchor="middle" className="donut-total">{compact(hover !== null ? values[hover] : total)}</text>
        <text x={80} y={94} textAnchor="middle" className="tick">{hover !== null ? `${Math.round((values[hover] / total) * 100)}%` : T("усього, ₴")}</text>
      </svg>
      <ul>
        {labels.map((l, i) => (
          <li key={l} className={`${hidden.has(i) ? "off" : ""} ${hover === i ? "on" : ""}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <button type="button" title={T("Сховати / показати")} onClick={() => setHidden((h) => { const n = new Set(h); n.has(i) ? n.delete(i) : n.add(i); return n; })}>
              <i style={{ background: SERIES[i % SERIES.length] }} />{l}<b>{hidden.has(i) ? "—" : `${Math.round((values[i] / total) * 100)}%`}</b>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Order = "orig" | "desc" | "asc";
const ORDER_LABEL = (): Record<Order, string> => ({ orig: L("Як є", "As is"), desc: L("За спаданням", "Descending"), asc: L("За зростанням", "Ascending") });

function ChartBody({ spec, kind, order, big }: { spec: ChartSpec; kind: ChartSpec["kind"]; order: Order; big?: boolean }) {
  let pairs = spec.labels.map((l, i) => [l, spec.values[i]] as [string, number]);
  if (order !== "orig") pairs = [...pairs].sort((a, b) => (order === "desc" ? b[1] - a[1] : a[1] - b[1]));
  const labels = pairs.map((p) => p[0]), values = pairs.map((p) => p[1]);
  const h = big ? 420 : undefined;
  if (kind === "line") return <Line labels={labels} values={values} height={h} />;
  if (kind === "donut") return <Donut labels={labels} values={values} />;
  return <Bars labels={labels} values={values} unit={spec.unit} height={h} />;
}

export function Chart({ spec }: { spec: ChartSpec }) {
  const [kind, setKind] = useState<ChartSpec["kind"]>(spec.kind);
  const [order, setOrder] = useState<Order>("orig");
  const [big, setBig] = useState(false);
  const canDonut = spec.values.every((v) => v >= 0);
  const nextOrder = (o: Order): Order => (o === "orig" ? "desc" : o === "desc" ? "asc" : "orig");
  useEffect(() => {
    if (!big) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setBig(false);
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [big]);
  const tools = (
    <div className="chart-tools" onClick={(e) => e.stopPropagation()}>
      <button type="button" onClick={() => setOrder(nextOrder(order))} title={T("Змінити сортування")}>↕ {ORDER_LABEL()[order]}</button>
      <span className="seg-btns" role="group" aria-label={T("Тип графіка")}>
        <button type="button" className={kind === "bar" ? "on" : ""} onClick={() => setKind("bar")}>{T("Стовпчики")}</button>
        <button type="button" className={kind === "line" ? "on" : ""} onClick={() => setKind("line")}>{T("Лінія")}</button>
        {canDonut && <button type="button" className={kind === "donut" ? "on" : ""} onClick={() => setKind("donut")}>{T("Кільце")}</button>}
      </span>
      <button type="button" onClick={() => setBig(!big)} title={big ? L("Згорнути", "Collapse") : L("Розгорнути", "Expand")} aria-label={big ? L("Згорнути", "Collapse") : L("Розгорнути", "Expand")}>{big ? "✕" : "⤢"}</button>
    </div>
  );
  return (
    <>
      <figure className="answer-chart" onClick={(e) => e.stopPropagation()}>
        <figcaption><span>{spec.title}</span>{tools}</figcaption>
        <div className="chart-anim" key={kind + order}><ChartBody spec={spec} kind={kind} order={order} /></div>
      </figure>
      {big && (
        <div className="chart-modal" onClick={() => setBig(false)} role="dialog" aria-label={spec.title}>
          <figure className="answer-chart big" onClick={(e) => e.stopPropagation()}>
            <figcaption><span>{spec.title}</span>{tools}</figcaption>
            <div className="chart-anim" key={kind + order}><ChartBody spec={spec} kind={kind} order={order} big /></div>
          </figure>
        </div>
      )}
    </>
  );
}
