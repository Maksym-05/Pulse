import { T, L } from "../i18n";
import { useState } from "react";

const MCP_CONFIG = `{
  "mcpServers": {
    "pulse": {
      "command": "python",
      "args": ["-m", "pulse.mcp_server"],
      "cwd": "C:/path/to/pulse/backend"
    }
  }
}`;

const WIDGET = () => `<!-- ${L("на сторінці інтернет-банку", "on the online banking page")} -->
<script src="https://pulse.bank.example/widget.js" async></script>

# ${L("на сервері Pulse дозволити сайт банку:", "on the Pulse server, allow the bank site:")}
PULSE_EMBED_ORIGINS=https://www.bank.example
PULSE_ALLOWED_HOSTS=pulse.bank.example`;

const SSE_SAMPLE = () => `POST /api/chat
{"message": "${L("Скільки я витратив на таксі?", "How much did I spend on taxi?")}", "defense": true}

data: {"type": "tool_call", "name": "run_sql", ...}
data: {"type": "security", "layer": "${L("L3 · ізоляція даних", "L3 · data isolation")}", ...}
data: {"type": "answer", "text": "${L("У жовтні — 5 714 грн...", "In October — 5,714 UAH...")}"}`;

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button className="copy-btn" onClick={() => { navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? L("Скопійовано", "Copied") : T("Копіювати")}
    </button>
  );
}

function Code({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="r-toggle code-toggle" onClick={() => setOpen(!open)}>{open ? L("Сховати технічні деталі", "Hide technical details") : T("Показати технічні деталі")}</button>
      {open && <pre className="code">{text}</pre>}
    </>
  );
}

function tryWidget() {
  if (document.querySelector("script[data-pulse-widget]")) return;
  const s = document.createElement("script");
  s.src = "/widget.js";
  s.dataset.pulseWidget = "1";
  document.body.appendChild(s);
}

export function IntegrationPage() {
  return (
    <div className="page integration">
      <header className="int-head">
        <h1>{T("Інтеграція")}</h1>
        <p className="muted">
          {L("Pulse — це сервіс, а не лише сторінка. Його можна вбудувати в мобільний застосунок банку, підключити до ШІ-асистентів через MCP або викликати як API. Pulse Shield працює однаково на кожному з цих шляхів.",
             "Pulse is a service, not just a page. It can be embedded in the bank's mobile app, connected to AI assistants via MCP or called as an API. Pulse Shield works the same way on each of these paths.")}
        </p>
      </header>
      <div className="int-body">
        <div className="phone" aria-label={T("Мобільний вигляд")}>
          <div className="phone-notch" />
          <iframe src="/?embed=1#/agent" title={T("Pulse у мобільному застосунку")} />
        </div>
        <div className="int-cards">
          <section className="int-card">
            <h2>{T("У мобільному застосунку")}</h2>
            <p>
              {L("Компактний режим показує лише чат без навігації — його можна відкрити всередині застосунку банку (WebView). Ліворуч — живий приклад. Pulse також встановлюється на телефон як застосунок (PWA): «Додати на головний екран».",
                 "Compact mode shows only the chat without navigation — it can be opened inside the bank's app (WebView). On the left is a live example. Pulse can also be installed on a phone as an app (PWA): “Add to Home Screen”.")}
            </p>
          </section>
          <section className="int-card">
            <div className="int-card-head"><h2>{T("На сайті банку — один рядок")}</h2><Copy text={WIDGET()} /></div>
            <p>
              {L("Віджет додає кнопку асистента в кут сторінки інтернет-банку й відкриває Pulse у вікні поверх неї. Сайт банку має бути в списку дозволених, інакше браузер не покаже вбудовування — це захист від підробних сторінок.",
                 "The widget adds an assistant button to the corner of the online banking page and opens Pulse in a window over it. The bank's site must be on the allowed list, otherwise the browser won't show the embed — this protects against fake pages.")}
            </p>
            <button className="btn-ghost try-widget" onClick={tryWidget}>{T("Показати віджет на цій сторінці")}</button>
            <Code text={WIDGET()} />
          </section>
          <section className="int-card">
            <h2>{T("Своя модель банку")}</h2>
            <p>
              {L("Pulse не прив'язаний до конкретної моделі. Банк може підключити власну LLM через внутрішній OpenAI-сумісний шлюз — у Налаштуваннях → Розширені досить вказати адресу сервера й назву моделі. Дані тоді не залишають інфраструктуру банку.",
                 "Pulse isn't tied to a particular model. A bank can connect its own LLM through an internal OpenAI-compatible gateway — in Settings → Advanced, just enter the server address and the model name. The data then never leaves the bank's infrastructure.")}
            </p>
          </section>
          <section className="int-card">
            <div className="int-card-head"><h2>{T("Підключення до ШІ-асистентів (MCP)")}</h2><Copy text={MCP_CONFIG} /></div>
            <p>
              {L("Pulse можна підключити до ШІ-асистента як набір інструментів: огляд виписки, запити лише для читання, аномалії й підписки. Усі відповіді проходять через Pulse Shield — коментарі до переказів з інструкціями для ШІ вилучаються ще до моделі.",
                 "Pulse can be connected to an AI assistant as a set of tools: statement overview, read-only queries, anomalies and subscriptions. All answers go through Pulse Shield — transfer comments with instructions for the AI are removed before they reach the model.")}
            </p>
            <Code text={MCP_CONFIG} />
          </section>
          <section className="int-card">
            <div className="int-card-head"><h2>{T("HTTP API зі стрімінгом")}</h2><Copy text={SSE_SAMPLE()} /></div>
            <p>{T("Кожен крок агента приходить подією Server-Sent Events — бекенд банку може показувати хід думок у власному UI.")}</p>
            <Code text={SSE_SAMPLE()} />
          </section>
        </div>
      </div>
    </div>
  );
}
