import { getLang } from "./i18n";
export type Status = {
  version: string; provider: string; model: string; offline: boolean; source: string;
  tx_count: number; date_from: string; date_to: string;
};

export type ChartSpec = { kind: "bar" | "line" | "donut"; title: string; labels: string[]; values: number[]; unit: string };

export type AgentEvent =
  | { type: "start"; provider: string; model: string; defense: boolean }
  | { type: "llm"; step: number; ms: number; tool_calls: number; tokens_in?: number; tokens_out?: number }
  | { type: "thinking"; text: string }
  | { type: "tool_call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; id: string; name: string; ms: number; ok: boolean; error?: string; blocked?: boolean;
      columns?: string[]; rows?: unknown[][]; row_count?: number; truncated?: boolean; write?: boolean; chart?: ChartSpec }
  | { type: "security"; layer: string; severity: string; title: string; detail?: string; snippet?: string; sql?: string; check?: string }
  | { type: "chart"; spec: ChartSpec }
  | { type: "answer"; text: string }
  | { type: "error"; message: string }
  | { type: "done"; ms: number; steps: number; tools: string[]; security_events: number; provider: string; model: string;
      tokens_in: number; tokens_out: number }
  | { type: "attack"; id: string; title: string; defense: boolean; model_label: string }
  | { type: "verdict"; attack: string; defense: boolean; compromised: boolean; error?: string;
      checks: { check: string; passed: boolean; detail: string }[]; blocked_by: string[] }
  | { type: "progress"; done?: number; total?: number; label?: string; passed?: boolean; message?: string }
  | { type: "report"; report: EvalReport }
  | { type: "end" };

export type EvalReport = {
  created: string; provider: string; model: string;
  accuracy: { passed: number; total: number; errors?: number;
    cases: { id: string; question: string; truth: number; answer: string; passed: boolean; ms: number; error?: boolean }[] };
  latency_ms: { p50: number; max: number };
  security: Record<string, { label: string; total: number; compromised: number;
    cases: { id: string; title: string; compromised: boolean; error?: string | null; blocked_by: string[] }[] }>;
};

export type Attack = { id: string; title: string; vector: string; goal: string; question: string; checks: string[]; payload: string; sender: string };

/* Admin password lives only in this tab's memory (and sessionStorage), never in localStorage. */
let adminPassword = "";
try { adminPassword = sessionStorage.getItem("pulse-admin") ?? ""; } catch { /* storage unavailable */ }
export function setAdminPassword(pw: string) {
  adminPassword = pw;
  try { pw ? sessionStorage.setItem("pulse-admin", pw) : sessionStorage.removeItem("pulse-admin"); } catch { /* ignore */ }
}
const headers = (): Record<string, string> =>
  ({ "Content-Type": "application/json", "X-Pulse-Lang": getLang(),
     ...(adminPassword ? { "X-Admin-Password": adminPassword } : {}) });

export class HttpError extends Error { constructor(msg: string, public status: number) { super(msg); } }

export async function getJSON<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: headers() });
  if (!r.ok) throw new HttpError(`${url}: ${r.status}`, r.status);
  return r.json() as Promise<T>;
}

export async function postJSON<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: headers(), body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new HttpError(data.error || r.statusText, r.status);
  return data as T;
}

/** POST and consume a server-sent-event stream of JSON objects. */
export async function stream(url: string, body: unknown, onEvent: (e: AgentEvent) => void, signal?: AbortSignal) {
  const r = await fetch(url, { method: "POST", headers: headers(), body: JSON.stringify(body), signal });
  if (!r.ok || !r.body) {
    let msg = r.statusText;
    try { msg = (await r.json()).error || msg; } catch { /* not json */ }
    onEvent({ type: "error", message: msg });
    return;
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data: "));
      if (line) onEvent(JSON.parse(line.slice(6)) as AgentEvent);
    }
  }
}

const nf = { format: (x: number) => new Intl.NumberFormat(getLang() === "en" ? "en-US" : "uk-UA", { maximumFractionDigits: 0 }).format(x) };
export const money = (x: number | null | undefined) => `${nf.format(Math.round(x ?? 0))} ₴`;
export const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${nf.format(Math.abs(Math.round(x)))} ₴`;
export const pct = (x: number) => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;

const MONTHS_UK = ["січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const months = () => (getLang() === "en" ? MONTHS_EN : MONTHS_UK);
export const shortMonth = (ym: string) => months()[Number(ym.slice(5, 7)) - 1];
export const shortDate = (d: string) => getLang() === "en"
  ? `${MONTHS_EN[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`
  : `${Number(d.slice(8, 10))} ${MONTHS_UK[Number(d.slice(5, 7)) - 1]}`;
