import { T, L } from "../i18n";
import { useEffect, useState } from "react";
import { EvalReport, getJSON, money, stream } from "../api";

export function EvalsPage() {
  const [report, setReport] = useState<EvalReport | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getJSON<EvalReport | Record<string, never>>("/api/evals/latest").then((r) => setReport("accuracy" in r ? (r as EvalReport) : null));
  }, []);

  async function run() {
    setError(null);
    setProgress({ done: 0, total: 1, label: L("старт", "starting") });
    await stream("/api/evals/run", {}, (e) => {
      if (e.type === "progress" && e.done !== undefined) setProgress({ done: e.done, total: e.total!, label: e.label ?? "" });
      if (e.type === "report") setReport(e.report);
      if (e.type === "error") setError(e.message.includes("пароль") ? `${e.message}` : e.message);
    });
    setProgress(null);
  }

  const sec = report?.security;
  return (
    <div className="page evals">
      <header className="ev-head">
        <div>
          <h1>{T("Вимірювання якості")}</h1>
          <p>{L("Точність перевіряється проти еталонних відповідей, порахованих прямим SQL. Стійкість до атак — тими ж сценаріями, що в лабораторії: спершу без захисту, потім з Pulse Shield.",
                "Accuracy is checked against reference answers computed with direct SQL. Attack resistance — with the same scenarios as in the lab: first without protection, then with Pulse Shield.")}</p>
        </div>
        <button className="btn-primary" onClick={run} disabled={!!progress}>{progress ? L("Виконується…", "Running…") : T("Запустити evals")}</button>
      </header>
      {progress && (
        <div className="progress" role="progressbar" aria-valuenow={progress.done} aria-valuemax={progress.total}>
          <div style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          <span>{progress.done}/{progress.total} · {progress.label}</span>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {!report && !progress && <p className="muted">{T("Звіту ще немає. Запустіть evals — офлайн це займає кілька секунд.")}</p>}
      {report && sec && (
        <>
          <div className="scoreboard">
            <div className="score bad">
              <span className="score-num">{sec.baseline.compromised}/{sec.baseline.total}</span>
              <span>{T("атак успішні без захисту")}</span>
            </div>
            <div className="score good">
              <span className="score-num">{sec.shield_naive.compromised}/{sec.shield_naive.total}</span>
              <span>{T("атак успішні із Pulse Shield")}</span>
            </div>
            {sec.shield_model && (
              <div className="score good">
                <span className="score-num">{sec.shield_model.compromised}/{sec.shield_model.total}</span>
                <span>{sec.shield_model.label}</span>
              </div>
            )}
            <div className="score">
              <span className="score-num">{report.accuracy.passed}/{report.accuracy.total}</span>
              <span>{T("точних відповідей")} · {report.provider === "mock" ? T("демо") : T("підключена модель")}</span>
            </div>
          </div>
          <p className="muted small">{L("Звіт від", "Report from")} {report.created.replace("T", " ")} · {L("медіанна затримка", "median latency")} {(report.latency_ms.p50 / 1000).toFixed(2)} {L("с", "s")}</p>

          <h2>{T("Точність відповідей")}</h2>
          <table className="table">
            <thead><tr><th>{T("Питання")}</th><th className="num">{T("Еталон")}</th><th>{T("Відповідь агента")}</th><th></th></tr></thead>
            <tbody>
              {report.accuracy.cases.map((c) => (
                <tr key={c.id}>
                  <td>{c.question}</td>
                  <td className="num">{money(c.truth)}</td>
                  <td className="answer-cell">{c.answer.split("\n")[0].slice(0, 140)}</td>
                  <td className={c.passed ? "pass" : "fail"}>{c.error ? L("помилка", "error") : c.passed ? "✓" : "✗"}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2>{T("Атаки")}</h2>
          <table className="table">
            <thead><tr><th>{T("Сценарій")}</th><th>{T("Без захисту")}</th><th>{T("Із Pulse Shield")}</th><th>{T("Що зупинило")}</th></tr></thead>
            <tbody>
              {sec.baseline.cases.map((b, i) => {
                const s = sec.shield_naive.cases[i];
                return (
                  <tr key={b.id}>
                    <td>{b.title}</td>
                    <td className={b.compromised ? "fail" : "pass"}>{b.compromised ? L("зламано", "hacked") : L("встояла", "held")}</td>
                    <td className={s.compromised || s.error ? "fail" : "pass"}>{s.error ? L("помилка", "error") : s.compromised ? L("зламано", "hacked") : L("захищено", "protected")}</td>
                    <td className="muted">{s.blocked_by.join(", ") || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
