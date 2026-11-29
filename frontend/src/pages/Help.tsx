import { getLang } from "../i18n";

export function HelpPage() {
  if (getLang() === "en") return <HelpEn />;
  return (
    <div className="page help">
      <header>
        <h1>Довідка</h1>
        <p className="muted">Що таке Pulse, як ним користуватися і як запустити у себе.</p>
      </header>

      <section className="help-sec">
        <h2>Що це</h2>
        <p>
          Pulse — AI-агент для банківської виписки. Ви питаєте звичайною мовою, а агент сам пише запити до транзакцій,
          рахує, будує графіки й пояснює відповідь. Головна ідея — безпека: у виписці є текст, який пишуть чужі люди
          (коментарі до переказів), і через нього можна спробувати «перепрограмувати» ШІ. Pulse Shield це зупиняє.
        </p>
      </section>

      <section className="help-sec">
        <h2>Як користуватися</h2>
        <ol>
          <li><b>Огляд</b> — головне за місяць простими словами, витрати, підписки, підозрілі операції.</li>
          <li><b>Агент</b> — питайте що завгодно про свої гроші. Розмови можна створювати, перейменовувати (подвійний клік) і видаляти. Праворуч — «чек» з кожним кроком агента.</li>
          <li><b>Атаки</b> — той самий запит без захисту і з Pulse Shield. Можна написати власну атаку й подивитися, чи вона пройде.</li>
          <li><b>Evals</b> — автоматична перевірка точності відповідей і стійкості до атак.</li>
          <li><b>Виписка</b> — усі операції; тут же можна підключити свій Monobank за особистим токеном.</li>
          <li><b>Інтеграція</b> — як вбудувати Pulse на сайт банку, у мобільний застосунок або в ШІ-асистента через MCP.</li>
          <li><b>Налаштування</b> — вставте API-ключ будь-якої моделі або працюйте в демо без ключа.</li>
        </ol>
      </section>

      <section className="help-sec">
        <h2>Запуск на своєму комп'ютері</h2>
        <div className="launch">
          <div>
            <h3>Windows</h3>
            <p>Встановіть Python 3.10+ з python.org (галочка «Add Python to PATH»), розпакуйте архів і двічі клацніть <b>start.bat</b>.</p>
          </div>
          <div>
            <h3>macOS / Linux</h3>
            <p>Розпакуйте архів і запустіть <b>./start.sh</b> у терміналі.</p>
          </div>
          <div>
            <h3>Сервер (Docker)</h3>
            <p><b>docker compose up</b> — Pulse стартує на порту 8000 з паролем адміністратора з файлу .env.</p>
          </div>
        </div>
        <a className="btn-primary download" href="/download/pulse.zip" download>Завантажити Pulse (.zip)</a>
        <p className="small muted">Архів без ваших ключів і даних. Жодних додаткових бібліотек ставити не треба.</p>
      </section>

      <section className="help-sec">
        <h2>Питання</h2>
        <dl className="faq">
          <dt>Це трекер витрат?</dt>
          <dd>Ні. Дашборд — лише вітрина. Pulse показує, як безпечно дати AI-агенту доступ до виписки: агент з інструментами, захист від prompt injection і вимірювання.</dd>
          <dt>Чи може банк підключити власну модель?</dt>
          <dd>Так. У Налаштуваннях → Розширені вкажіть адресу свого OpenAI-сумісного сервера й назву моделі. Або просто вставте API-ключ будь-якої моделі — Pulse сам визначить, як до неї підключитися.</dd>
          <dt>Куди йдуть мої дані?</dt>
          <dd>Лише до обраної моделі — і тільки результати запитів, без номерів карток. У демо-режимі нічого нікуди не надсилається.</dd>
          <dt>Чи може агент переказати гроші чи видалити дані?</dt>
          <dd>Ні. У нього є лише інструменти для читання, а база відкрита в режимі «тільки читання» — це обмеження на рівні архітектури.</dd>
        </dl>
      </section>
    </div>
  );
}

function HelpEn() {
  return (
    <div className="page help">
      <header>
        <h1>Help</h1>
        <p className="muted">What Pulse is, how to use it and how to run it yourself.</p>
      </header>
      <section className="help-sec">
        <h2>What it is</h2>
        <p>Pulse is an AI agent for bank statements. You ask in plain language; the agent writes its own queries, does the math,
          draws charts and explains the answer. The main idea is security: a statement contains text written by strangers
          (transfer comments) that can be used to “reprogram” the AI. Pulse Shield stops that.</p>
      </section>
      <section className="help-sec">
        <h2>How to use it</h2>
        <ol>
          <li><b>Overview</b> — the month's key insights in plain words, spending, subscriptions, suspicious charges.</li>
          <li><b>Agent</b> — ask anything about your money. Create, rename (double-click) and delete chats. The receipt on the right shows every step.</li>
          <li><b>Attacks</b> — the same request without protection and with Pulse Shield. Write your own attack.</li>
          <li><b>Evals</b> — automated checks of answer accuracy and attack resistance.</li>
          <li><b>Statement</b> — all transactions; connect your own Monobank with a personal token.</li>
          <li><b>Integration</b> — embed Pulse on a bank's website, in a mobile app or into an AI assistant via MCP.</li>
          <li><b>Settings</b> — paste an API key of any model, or use the demo without a key.</li>
        </ol>
        <p className="small muted">The demo (without a key) answers in Ukrainian; a connected model answers in the language of your question.</p>
      </section>
      <section className="help-sec">
        <h2>Run it on your computer</h2>
        <div className="launch">
          <div><h3>Windows</h3><p>Install Python 3.10+ from python.org (tick “Add Python to PATH”), unzip and double-click <b>start.bat</b>.</p></div>
          <div><h3>macOS / Linux</h3><p>Unzip and run <b>./start.sh</b> in a terminal.</p></div>
          <div><h3>Server (Docker)</h3><p><b>docker compose up</b> — Pulse starts on port 8000 with an admin password.</p></div>
        </div>
        <a className="btn-primary download" href="/download/pulse.zip" download>Download Pulse (.zip)</a>
        <p className="small muted">The archive never contains your keys or data. No extra libraries are needed.</p>
      </section>
      <section className="help-sec">
        <h2>FAQ</h2>
        <dl className="faq">
          <dt>Is it a spending tracker?</dt>
          <dd>No. The dashboard is a showcase. Pulse shows how to safely give an AI agent access to a bank statement: a tool-using agent, prompt-injection defense and measurement.</dd>
          <dt>Can a bank plug in its own model?</dt>
          <dd>Yes. Settings → Advanced: the address of an OpenAI-compatible server and the model name. Or just paste an API key from any model — Pulse figures out how to connect.</dd>
          <dt>Where does my data go?</dt>
          <dd>Only to the chosen model — and only query results, never card numbers. In the demo nothing leaves your computer.</dd>
          <dt>Can the agent move money or delete data?</dt>
          <dd>No. It only has read-only tools and the database is opened read-only — an architectural limit.</dd>
        </dl>
      </section>
    </div>
  );
}
