import { CountUp } from "../ui";
import { T, L } from "../i18n";
import { useEffect, useState } from "react";
import { getJSON, money, pct, shortDate, shortMonth, signed } from "../api";
import { Bars } from "../charts";

type Overview = {
  empty: boolean; month: string; month_label: string; as_of: string; balance: number; spent: number; income: number;
  prev_month: string | null; prev_spent_same_period: number | null; savings_rate_last_full_month: number | null;
  months: { month: string; label: string; spent: number; income: number }[];
  categories: { category: string; label: string; spent: number; prev: number }[];
  daily: { date: string; spent: number }[];
  top_merchants: { merchant: string; label: string; spent: number; n: number }[];
  tx_count: number;
};
type Recurring = { items: { merchant: string; kind: string; amount: number; monthly_cost: number; next_date: string;
  price_change: { from: number; to: number; since: string } | null }[]; subscriptions_monthly: number; subscriptions_yearly: number };
type Anoms = { items: { id: string; date: string; hour: number; spent: number; count: number; description: string;
  reasons: string[]; severity: string; score: number }[]; model: string };

export function OverviewPage({ ask }: { ask: (q: string) => void }) {
  const [o, setO] = useState<Overview | null>(null);
  const [rec, setRec] = useState<Recurring | null>(null);
  const [an, setAn] = useState<Anoms | null>(null);
  useEffect(() => {
    getJSON<Overview>("/api/overview").then(setO);
    getJSON<Recurring>("/api/recurring").then(setRec);
    getJSON<Anoms>("/api/anomalies").then(setAn);
  }, []);
  if (!o) return <div className="page loading">{T("Завантажую виписку…")}</div>;
  if (o.empty) return <div className="page">{T("Виписка порожня.")}</div>;

  const delta = o.prev_spent_same_period ? o.spent / o.prev_spent_same_period - 1 : null;
  const maxCat = Math.max(...o.categories.map((c) => Math.max(c.spent, c.prev)), 1);
  const subs = rec?.items.filter((i) => i.kind === "subscription") ?? [];
  const priceUp = subs.filter((s) => s.price_change);

  return (
    <div className="page overview">
      <header className="ov-hero">
        <div>
          <p className="ov-period">{o.month_label}, {L("станом на", "as of")} {shortDate(o.as_of)}</p>
          <h1 className="ov-figure"><CountUp value={o.spent} format={money} /></h1>
          <p className="ov-sentence">
            {L("витрачено цього місяця", "spent this month")}
            {delta !== null && <> — <span className={delta > 0 ? "up" : "down"}>{pct(delta)}</span>{" "}{T("до того ж періоду минулого місяця")}</>}
          </p>
        </div>
        <dl className="ov-side">
          <div><dt>{T("Баланс")}</dt><dd>{money(o.balance)}</dd></div>
          <div><dt>{T("Надходження")}</dt><dd>{money(o.income)}</dd></div>
          <div><dt>{T("Підписки на місяць")}</dt><dd>{rec ? money(rec.subscriptions_monthly) : "…"}</dd></div>
        </dl>
      </header>

      <Insights o={o} rec={rec} an={an} ask={ask} />

      <section className="panel ov-months">
        <div className="panel-head">
          <h2>{T("Витрати та надходження по місяцях")}</h2>
          <div className="legend"><span><i className="sw-blue" />{T("витрати")}</span><span><i className="sw-grey" />{T("надходження")}</span></div>
        </div>
        <Bars labels={o.months.map((m) => shortMonth(m.month))} values={o.months.map((m) => m.spent)}
              secondary={{ values: o.months.map((m) => m.income), name: T("надходження") }} height={200} />
        <button className="ask-link" onClick={() => ask(T("Чому в жовтні я витратив більше, ніж у вересні?"))}>
          {T("Спитати агента, чому змінилися витрати")}
        </button>
      </section>

      <div className="ov-grid">
        <section className="panel">
          <div className="panel-head"><h2>{T("Категорії")} — {o.month_label}</h2><span className="hint">{T("сірим — минулий місяць")}</span></div>
          <ul className="cats">
            {o.categories.slice(0, 8).map((c, i) => (
              <li key={c.category} style={{ "--i": i } as React.CSSProperties}>
                <span className="cat-name">{c.label}</span>
                <span className="cat-bars">
                  <i className="b-prev" style={{ width: `${(c.prev / maxCat) * 100}%` }} />
                  <i className="b-cur" style={{ width: `${(c.spent / maxCat) * 100}%` }} />
                </span>
                <span className="cat-val">{money(c.spent)}</span>
              </li>
            ))}
          </ul>
          <p className="merchants-title">{T("Де найбільше за 30 днів")}</p>
          <ul className="merchants" style={{ marginTop: 6, borderTop: 0, paddingTop: 0 }}>
            {o.top_merchants.slice(0, 5).map((m) => (
              <li key={m.merchant}><span>{m.merchant}<small>{m.n} {L("оп.", "tx")}</small></span><b>{money(m.spent)}</b></li>
            ))}
          </ul>
        </section>

        <section className="panel attention">
          <div className="panel-head"><h2>{T("Варто уваги")}</h2></div>
          {an?.items.slice(0, 4).map((a) => (
            <article key={a.id} className={`alert sev-${a.severity}`}>
              <div className="alert-top">
                <b>{a.description}</b>
                <span>{a.count > 1 ? `${a.count} × ` : ""}{money(a.spent)}</span>
              </div>
              <p>{a.reasons[0]}</p>
              <small>{shortDate(a.date)}, {String(a.hour).padStart(2, "0")}:xx · {L("ризик", "risk")} {Math.round(a.score * 100)}%</small>
            </article>
          ))}
          {priceUp.map((s) => (
            <article key={s.merchant} className="alert sev-info">
              <div className="alert-top"><b>{s.merchant} {L("подорожчав", "got pricier")}</b><span>{signed(s.price_change!.to - s.price_change!.from)}</span></div>
              <p>{money(s.price_change!.from)} → {money(s.price_change!.to)} {L("з", "since")} {shortDate(s.price_change!.since)}</p>
            </article>
          ))}
          <button className="ask-link" onClick={() => ask(T("Чи були підозрілі операції?"))}>{T("Розібрати з агентом")}</button>
          {an && <p className="model-note">{L("Алгоритм", "Algorithm")}: {an.model}</p>}
        </section>
      </div>

      <section className="panel subs">
        <div className="panel-head">
          <h2>{T("Підписки")}</h2>
          {rec && <span className="hint">{money(rec.subscriptions_yearly)} {L("на рік", "a year")}</span>}
        </div>
        <div className="subs-row">
          {subs.map((s) => (
            <div key={s.merchant} className="sub">
              <b>{s.merchant}</b>
              <span>{money(s.amount)}</span>
              <small>{L("наступне", "next")} {shortDate(s.next_date)}</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

type Insight = { tone: "warn" | "good" | "info"; title: string; text: string; q: string };

function Insights({ o, rec, an, ask }: { o: Overview; rec: Recurring | null; an: Anoms | null; ask: (q: string) => void }) {
  const items: Insight[] = [];
  const grow = [...o.categories].filter((c) => c.prev > 0).sort((a, b) => (b.spent - b.prev) - (a.spent - a.prev))[0];
  if (o.prev_spent_same_period) {
    const d = o.spent / o.prev_spent_same_period - 1;
    items.push({ tone: d > 0.05 ? "warn" : "good", title: d > 0 ? L(`Витрати ростуть: ${pct(d)}`, `Spending is up: ${pct(d)}`) : L(`Витрати нижчі: ${pct(d)}`, `Spending is down: ${pct(d)}`),
      text: L(`${money(o.spent)} за ${o.month_label} проти ${money(o.prev_spent_same_period)} за той самий період минулого місяця.`,
              `${money(o.spent)} in ${o.month_label} vs ${money(o.prev_spent_same_period)} for the same period last month.`)
        + (grow && grow.spent > grow.prev ? L(` Найбільше зросла категорія «${grow.label}».`, ` “${grow.label}” grew the most.`) : ""),
      q: T("На що я найбільше витрачаю цього місяця?") });
  }
  const high = an?.items.filter((a) => a.severity === "high") ?? [];
  if (high.length) items.push({ tone: "warn", title: L(`${high.length} підозрілі списання`, `${high.length} suspicious ${high.length === 1 ? "charge" : "charges"}`),
    text: `${high[0].description}: ${high[0].reasons[high[0].reasons.length - 1]}.`, q: T("Чи були підозрілі операції?") });
  if (rec) {
    const up = rec.items.filter((i) => i.kind === "subscription" && i.price_change);
    items.push({ tone: "info", title: L(`Підписки: ${money(rec.subscriptions_monthly)} на місяць`, `Subscriptions: ${money(rec.subscriptions_monthly)} a month`),
      text: L(`Це ${money(rec.subscriptions_yearly)} на рік.`, `That's ${money(rec.subscriptions_yearly)} a year.`)
        + (up.length ? L(` ${up[0].merchant} подорожчав з ${money(up[0].price_change!.from)} до ${money(up[0].price_change!.to)}.`,
                         ` ${up[0].merchant} went up from ${money(up[0].price_change!.from)} to ${money(up[0].price_change!.to)}.`) : ""),
      q: T("Які в мене підписки і що подорожчало?") });
  }
  if (o.savings_rate_last_full_month !== null) {
    const r = o.savings_rate_last_full_month;
    items.push({ tone: r < 0 ? "warn" : "good", title: r < 0 ? L("Минулого місяця витрати > доходів", "Last month spending > income") : L(`Відкладено ${Math.round(r * 100)}% доходу`, `Saved ${Math.round(r * 100)}% of income`),
      text: r < 0 ? L(`Витрати перевищили надходження на ${Math.round(-r * 100)}%.`, `Spending exceeded income by ${Math.round(-r * 100)}%.`) : L("Хороший темп — так тримати.", "Good pace — keep it up."),
      q: T("Чому в жовтні я витратив більше, ніж у вересні?") });
  }
  if (!items.length) return null;
  return (
    <section className="insights">
      <h2>{T("Головне зараз")}</h2>
      <div className="ins-list">
        {items.map((it) => (
          <article key={it.title} className={`ins ${it.tone}`}>
            <b>{it.title}</b>
            <p>{it.text}</p>
            <button onClick={() => ask(it.q)}>{T("Розібрати з агентом")}</button>
          </article>
        ))}
      </div>
    </section>
  );
}
