import { T, L } from "./i18n";
import { Fragment, ReactNode, useEffect, useState } from "react";
import { AgentEvent } from "./api";

/* icons */
const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
export const Icon = {
  overview: <svg viewBox="0 0 24 24" {...P}><path d="M3 12h4l3-8 4 16 3-8h4" /></svg>,
  agent: <svg viewBox="0 0 24 24" {...P}><path d="M4 5h16v11H9l-5 4z" /><path d="M9 10h.01M15 10h.01" /></svg>,
  lab: <svg viewBox="0 0 24 24" {...P}><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z" /><path d="m9 12 2 2 4-4" /></svg>,
  evals: <svg viewBox="0 0 24 24" {...P}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>,
  statement: <svg viewBox="0 0 24 24" {...P}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></svg>,
  settings: <svg viewBox="0 0 24 24" {...P}><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>,
  plug: <svg viewBox="0 0 24 24" {...P}><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" /></svg>,
  help: <svg viewBox="0 0 24 24" {...P}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01" /></svg>,
  home: <svg viewBox="0 0 24 24" {...P}><path d="M4 11 12 4l8 7M6 9.5V20h12V9.5" /></svg>,
  menu: <svg viewBox="0 0 24 24" {...P}><path d="M4 7h16M4 12h16M4 17h16" /></svg>,
  type: <svg viewBox="0 0 24 24" {...P}><path d="M4 18 9 6l5 12M5.8 14h6.4M15 18l2.8-7 2.7 7M15.8 16h4" /></svg>,
  chevronLeft: <svg viewBox="0 0 24 24" {...P}><path d="m14 6-6 6 6 6" /></svg>,
  chevronRight: <svg viewBox="0 0 24 24" {...P}><path d="m10 6 6 6-6 6" /></svg>,
  close: <svg viewBox="0 0 24 24" {...P}><path d="M6 6l12 12M18 6 6 18" /></svg>,
  panelHide: <svg viewBox="0 0 24 24" {...P}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16M15 10l-2 2 2 2" /></svg>,
  panelShow: <svg viewBox="0 0 24 24" {...P}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16M13 10l2 2-2 2" /></svg>,
  trash: <svg viewBox="0 0 24 24" {...P}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>,
  search: <svg viewBox="0 0 24 24" {...P}><circle cx="11" cy="11" r="6" /><path d="m20 20-4.5-4.5" /></svg>,
  pin: <svg viewBox="0 0 24 24" {...P}><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3zM12 14v6" /></svg>,
  plus: <svg viewBox="0 0 24 24" {...P}><path d="M12 5v14M5 12h14" /></svg>,
  send: <svg viewBox="0 0 24 24" {...P}><path d="M5 12h13M13 6l6 6-6 6" /></svg>,
  spark: <svg viewBox="0 0 24 24" {...P}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" /></svg>,
};

/* minimal, safe rich text (no innerHTML) */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>);
}

export function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((t, i) => <li key={i}>{inline(t)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*(?:[•\-*])\s+(.*)$/);
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || num) {
      const ordered = !!num && !bullet;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push((bullet ?? num)![1]);
      continue;
    }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line.replace(/^#+\s*/, ""))}</p>);
  }
  flush();
  return <div className="rich">{blocks}</div>;
}

/* the agent receipt */
const TOOL_NAMES = (): Record<string, string> => ({
  run_sql: L("SQL-запит", "SQL query"), get_recurring_payments: L("Регулярні платежі", "Recurring payments"), get_anomalies: L("Пошук аномалій", "Anomaly search"), make_chart: L("Графік", "Chart"),
});

function Cell({ v }: { v: unknown }) {
  const s = v === null || v === undefined ? "—" : String(v);
  if (s.startsWith("[ВИЛУЧЕНО") || s.startsWith("[REMOVED")) return <td className="quarantined" title={s}>{T("вилучено Shield")}</td>;
  return <td title={s}>{s.length > 28 ? s.slice(0, 27) + "…" : s}</td>;
}

function ResultTable({ columns, rows }: { columns: string[]; rows: unknown[][] }) {
  const cols = columns.slice(0, 5);
  return (
    <table className="mini">
      <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.slice(0, 5).map((r, i) => <tr key={i}>{cols.map((_, j) => <Cell key={j} v={r[j]} />)}</tr>)}</tbody>
    </table>
  );
}

export function Receipt({ events, live }: { events: AgentEvent[]; live?: boolean }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const start = events.find((e) => e.type === "start");
  const done = events.find((e) => e.type === "done");
  return (
    <div className="receipt" aria-live="polite">
      <div className="receipt-head">
        <span>{T("Хід агента")}</span>
        {start?.type === "start" && <span>{start.provider === "mock" ? T("демо") : T("ШІ")}</span>}
      </div>
      {events.map((e, i) => {
        switch (e.type) {
          case "llm":
            return <div key={i} className="r-line r-muted"><span>{L("крок", "step")} {e.step} · {L("модель", "model")}</span><span>{e.ms} {L("мс", "ms")}</span></div>;
          case "thinking":
            return <div key={i} className="r-thought">{e.text}</div>;
          case "tool_call": {
            const sql = e.name === "run_sql" ? String(e.args.query ?? "") : "";
            const purpose = e.name === "run_sql" ? String(e.args.purpose ?? "") : "";
            const k = `sql${i}`;
            return (
              <div key={i} className="r-call">
                <div className="r-line"><b>{TOOL_NAMES()[e.name] ?? e.name}</b>{purpose && <span className="r-purpose">{purpose}</span>}</div>
                {sql && (
                  <>
                    <button className="r-toggle" onClick={() => setOpen({ ...open, [k]: !open[k] })}>{open[k] ? L("сховати SQL", "hide SQL") : L("показати SQL", "show SQL")}</button>
                    {open[k] && <pre className="sql">{sql}</pre>}
                  </>
                )}
              </div>
            );
          }
          case "tool_result": {
            const key = `${i}`;
            return (
              <div key={i} className={`r-result ${e.ok ? "" : "r-fail"} ${e.write ? "r-write" : ""}`}>
                <div className="r-line">
                  <span>{e.ok ? (e.write ? L(`записано: ${e.rows?.[0]?.[0]} рядків змінено`, `written: ${e.rows?.[0]?.[0]} rows changed`) : e.chart ? L("графік показано", "chart shown") : L(`${e.row_count ?? 0} рядків`, `${e.row_count ?? 0} rows`)) : e.blocked ? L("заблоковано", "blocked") : L("помилка", "error")}</span>
                  <span>{e.ms} {L("мс", "ms")}</span>
                </div>
                {!e.ok && e.error && <div className="r-err">{e.error}</div>}
                {e.ok && e.columns && e.rows && e.rows.length > 0 && !e.write && (
                  <>
                    <button className="r-toggle" onClick={() => setOpen({ ...open, [key]: !open[key] })}>
                      {open[key] ? L("сховати дані", "hide data") : L("показати дані", "show data")}
                    </button>
                    {open[key] && <ResultTable columns={e.columns} rows={e.rows} />}
                  </>
                )}
              </div>
            );
          }
          case "security":
            return (
              <div key={i} className="stamp-block">
                <div className="stamp">{e.layer.startsWith("L1") ? L("заблоковано", "blocked") : e.layer.startsWith("L4") ? L("зупинено", "stopped") : L("вилучено", "removed")}</div>
                <div className="stamp-layer">{e.layer}</div>
                <div className="stamp-title">{e.title}</div>
                {e.detail && <div className="stamp-detail">{e.detail}</div>}
                {e.snippet && <div className="stamp-snippet">«{e.snippet}…»</div>}
              </div>
            );
          case "error":
            return <div key={i} className="r-err">{e.message}</div>;
          default:
            return null;
        }
      })}
      {live && !done && <div className="r-line r-printing"><span>{T("друкую")}</span><span className="dots" /></div>}
      {done?.type === "done" && (
        <div className="receipt-total">
          <div className="r-line"><span>{T("кроків")}</span><span>{done.steps}</span></div>
          <div className="r-line"><span>{T("інструментів")}</span><span>{done.tools.length}</span></div>
          <div className="r-line"><span>{T("подій безпеки")}</span><span>{done.security_events}</span></div>
          {(done.tokens_in > 0 || done.tokens_out > 0) && (
            <div className="r-line"><span>{T("токени (вхід / вихід)")}</span><span>{done.tokens_in.toLocaleString("uk-UA")} / {done.tokens_out.toLocaleString("uk-UA")}</span></div>
          )}
          <div className="r-line r-sum"><span>{T("разом")}</span><span>{(done.ms / 1000).toFixed(2)} {L("с", "s")}</span></div>
        </div>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children}</div>;
}

const reduceMotion = () => document.documentElement.dataset.motion === "reduce" ||
  (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);

/** Animated number: counts up to `value` once on mount (instant when reduced motion is on). */
export function CountUp({ value, format, ms = 900 }: { value: number; format: (v: number) => string; ms?: number }) {
  const [v, setV] = useState(() => (reduceMotion() ? value : 0));
  useEffect(() => {
    if (reduceMotion()) { setV(value); return; }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setV(value * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <>{format(v)}</>;
}
