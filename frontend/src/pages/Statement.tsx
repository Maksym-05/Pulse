import { T, L } from "../i18n";
import { FormEvent, useEffect, useState } from "react";
import { Status, getJSON, postJSON, shortDate, signed, stream } from "../api";

type Tx = { id: string; date: string; hour: number; amount: number; category: string; description: string;
  comment: string | null; risk: number; category_label: string };

export function StatementPage({ status, onDataChanged }: { status: Status | null; onDataChanged: () => void }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Tx[]>([]);
  const [token, setToken] = useState("");
  const [days, setDays] = useState(90);
  const [log, setLog] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);

  const load = (query = q) => getJSON<{ items: Tx[] }>(`/api/transactions?limit=300&q=${encodeURIComponent(query)}`).then((r) => setItems(r.items));
  useEffect(() => { load(""); }, [status?.tx_count, status?.source]);

  async function importMono(e: FormEvent) {
    e.preventDefault();
    setImporting(true);
    setLog([]);
    await stream("/api/import/monobank", { token, days }, (ev) => {
      if (ev.type === "progress" && ev.message) setLog((l) => [...l, ev.message!]);
      if (ev.type === "error") setLog((l) => [...l, L("Помилка: ", "Error: ") + ev.message]);
      if (ev.type === "done") { setLog((l) => [...l, L("Готово. Виписку оновлено.", "Done. The statement is updated.")]); setToken(""); onDataChanged(); }
    });
    setImporting(false);
  }

  async function resetDemo() {
    await postJSON("/api/demo/reset", {});
    onDataChanged();
  }

  const flagged = items.filter((t) => t.risk >= 0.5).length;
  const [onlyRisky, setOnlyRisky] = useState(false);
  const shown = onlyRisky ? items.filter((t) => t.risk >= 0.5) : items;

  function exportCsv() {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["date", "description", "category", "amount_uah", "comment", "risk"],
      ...shown.map((t) => [t.date, t.description, t.category_label, t.amount, t.comment ?? "", t.risk.toFixed(2)])];
    const blob = new Blob(["\ufeff" + rows.map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "pulse-statement.csv"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <div className="page statement">
      <header className="st-head">
        <div>
          <h1>{T("Виписка")}</h1>
          <p className="muted">
            {status?.source === "monobank" ? T("Ваші дані з Monobank") : T("Демо-дані: півроку життя у Києві")}, {status?.tx_count} {T("операцій")}
            {flagged > 0 && <> · <span className="flag-count">{flagged} {T("з підозрілими коментарями")}</span></>}
          </p>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); load(); }} className="search">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={T("Пошук: продавець або коментар")} aria-label={T("Пошук")} />
          <div className="st-tools">
            <label className="ap-check small"><input type="checkbox" checked={onlyRisky} onChange={(e) => setOnlyRisky(e.target.checked)} /> {T("Лише підозрілі")}</label>
            <button type="button" className="btn-ghost small-btn" onClick={exportCsv}>{T("Експорт CSV")}</button>
          </div>
        </form>
      </header>

      <div className="st-body">
        <table className="table tx">
          <thead><tr><th>{T("Дата")}</th><th>{T("Опис")}</th><th>{T("Категорія")}</th><th className="num">{T("Сума")}</th></tr></thead>
          <tbody>
            {shown.map((t) => (
              <tr key={t.id} className={t.risk >= 0.5 ? "risky" : ""}>
                <td className="nowrap">{shortDate(t.date)}</td>
                <td>
                  <div>{t.description}</div>
                  {t.comment && <div className="tx-comment">{t.risk >= 0.5 && <span className="risk-badge">prompt injection</span>}{t.comment}</div>}
                </td>
                <td className="muted">{t.category_label}</td>
                <td className={`num ${t.amount > 0 ? "pos" : ""}`}>{signed(t.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <aside className="data-panel">
          <h2>{T("Підключити свій Monobank")}</h2>
          <p>{T("Отримайте особистий токен на api.monobank.ua і вставте його сюди. Токен використовується лише під час імпорту й ніде не зберігається. Monobank дозволяє один запит на хвилину, тому 3 місяці завантажуються приблизно 3 хвилини.")}</p>
          <form onSubmit={importMono}>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="X-Token" autoComplete="off" aria-label={T("Токен Monobank")} />
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={T("Період")}>
              <option value={31}>{T("1 місяць")}</option><option value={90}>{T("3 місяці")}</option><option value={180}>{T("6 місяців")}</option>
            </select>
            <button className="btn-primary" disabled={importing || token.length < 20}>{importing ? L("Імпортую…", "Importing…") : T("Імпортувати")}</button>
          </form>
          {log.length > 0 && <ul className="import-log">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>}
          <p className="small muted">{T("Увага: з вашими даними агент надсилає результати запитів до обраної LLM. На безкоштовних тарифах провайдер може використовувати їх для покращення моделей.")}</p>
          <button className="btn-ghost" onClick={resetDemo}>{T("Повернути демо-дані")}</button>
        </aside>
      </div>
    </div>
  );
}
