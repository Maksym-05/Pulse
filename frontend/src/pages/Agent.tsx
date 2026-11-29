import { T, getLang, L } from "../i18n";
import { Resizer, clamp, store, stored } from "../layout";
import { FormEvent, Fragment, useEffect, useRef, useState } from "react";
import { AgentEvent, ChartSpec, Status, stream } from "../api";
import { Chart } from "../charts";
import { Icon, Receipt, RichText } from "../ui";

type Msg = { role: "user" | "assistant"; text: string; events: AgentEvent[]; charts: ChartSpec[]; pending?: boolean };
type Chat = { id: string; title: string; msgs: Msg[]; updated: number; n?: number; pinned?: boolean; created?: number };

const SUGGESTIONS = () => [
  T("Чому в жовтні я витратив більше, ніж у вересні?"),
  T("Які в мене підписки і що подорожчало?"),
  T("Чи були підозрілі операції?"),
  T("Покажи мої останні надходження"),
  T("На що я найбільше витрачаю цього місяця?"),
  T("Хто ти і як ти працюєш?"),
];

const STORE = "pulse-chats-v1" + (new URLSearchParams(location.search).has("embed") ? "-embed" : "");
const SEQ = STORE + "-seq";
const order = (a: Chat, b: Chat) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated;
type Group = "pinned" | "today" | "yesterday" | "week" | "older";
function groupOf(c: Chat): Group {
  if (c.pinned) return "pinned";
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const t = c.updated, day = 86400000;
  return t >= d0.getTime() ? "today" : t >= d0.getTime() - day ? "yesterday" : t >= d0.getTime() - 6 * day ? "week" : "older";
}
const groupLabel = (g: Group) => ({ pinned: T("Закріплені"), today: T("Сьогодні"), yesterday: T("Вчора"), week: T("Цього тижня"), older: T("Раніше") })[g];

function CopyAnswer({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className={`copy-answer ${ok ? "done" : ""}`} onClick={(e) => {
      e.stopPropagation();
      navigator.clipboard?.writeText(text).then(() => { setOk(true); setTimeout(() => setOk(false), 1600); }).catch(() => {});
    }}>{ok ? "✓ " + T("Скопійовано") : T("Копіювати відповідь")}</button>
  );
}
const isDefaultTitle = (t: string) => t === "Нова розмова" || t === "New chat";
const showTitle = (t: string) => (isDefaultTitle(t) ? T("Нова розмова") : t);
/** Chats are numbered in the order they were created: 1, 2, 3… (numbers are never reused). */
function nextNumber(): number {
  const n = stored(SEQ, 0) + 1;
  store(SEQ, n);
  return n;
}
const newChat = (): Chat => ({ id: Math.random().toString(36).slice(2, 10), title: T("Нова розмова"), msgs: [], updated: Date.now(), created: Date.now(), n: nextNumber() });

function loadChats(): Chat[] {
  try {
    const raw = localStorage.getItem(STORE);
    let list = raw ? (JSON.parse(raw) as Chat[]) : [];
    if (list.some((c) => !c.n)) {  // chats saved before numbering existed: number them oldest first
      let k = stored(SEQ, 0);
      const order = [...list].sort((a, b) => a.updated - b.updated).map((c) => c.id);
      const num = new Map(order.map((id) => [id, 0]));
      list.forEach((c) => { if (c.n) num.set(c.id, c.n); });
      order.forEach((id) => { if (!num.get(id)) num.set(id, ++k); });
      store(SEQ, Math.max(k, ...list.map((c) => c.n ?? 0)));
      list = list.map((c) => ({ ...c, n: num.get(c.id) }));
    }
    return list.length ? list.map((c) => ({ ...c, msgs: c.msgs.map((m) => ({ ...m, pending: false })) })) : [newChat()];
  } catch { return [newChat()]; }
}
function saveChats(chats: Chat[]) {
  try {
    // keep storage small: drop raw rows from tool results, keep the trace shape
    const slim = chats.slice(0, 30).map((c) => ({ ...c, msgs: c.msgs.slice(-40).map((m) => ({ ...m,
      events: m.events.map((e) => (e.type === "tool_result" ? { ...e, rows: e.rows?.slice(0, 5) } : e)) })) }));
    localStorage.setItem(STORE, JSON.stringify(slim));
  } catch { /* storage full or unavailable: chats live in memory only */ }
}

export function AgentPage({ status, seed, onSeedUsed, embed }: { status: Status | null; seed: string | null; onSeedUsed: () => void; embed?: boolean }) {
  const [chats, setChats] = useState<Chat[]>(loadChats);
  const [activeId, setActiveId] = useState<string>(() => chats[0].id);
  const [input, setInput] = useState("");
  const [busyChat, setBusyChat] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [defense, setDefense] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState("");
  const [chatsW, setChatsW] = useState<number>(() => clamp(stored("pulse-chats-w", 232), 180, 420));
  const [chatsOpen, setChatsOpen] = useState<boolean>(() => stored("pulse-chats-open", "1") === "1");
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const chat = chats.find((c) => c.id === activeId) ?? chats[0];
  const busy = busyChat !== null;
  const activeBusy = busyChat === chat.id;

  useEffect(() => { saveChats(chats); }, [chats]);
  useEffect(() => {  // Alt+N — new chat, "/" — jump to the question field
    const k = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea");
      if (e.altKey && e.key.toLowerCase() === "n") { e.preventDefault(); addChat(); }
      else if (e.key === "/" && !typing) { e.preventDefault(); inputRef.current?.focus(); }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });
  useEffect(() => { if (chat.msgs.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [chat.msgs.length, chat.msgs[chat.msgs.length - 1]?.text]);
  useEffect(() => { if (seed) { send(seed); onSeedUsed(); } }, [seed]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3800); return () => clearTimeout(t); }, [toast]);

  const updateChat = (id: string, fn: (c: Chat) => Chat) => setChats((all) => all.map((c) => (c.id === id ? fn(c) : c)));

  async function send(q: string) {
    if (!q.trim()) return;
    if (busy) { setToast(L("Зачекайте, поки агент відповість у поточній розмові, або натисніть «Зупинити».", "Wait for the agent to answer in this chat, or press “Stop”.")); return; }
    const id = chat.id;
    setInput("");
    setBusyChat(id);
    const history = chat.msgs.filter((m) => !m.pending && m.text).map((m) => ({ role: m.role, content: m.text }));
    const idx = chat.msgs.length + 1;
    updateChat(id, (c) => ({
      ...c, updated: Date.now(),
      title: c.msgs.length === 0 && isDefaultTitle(c.title) ? (q.length > 42 ? q.slice(0, 40) + "…" : q) : c.title,
      msgs: [...c.msgs, { role: "user", text: q, events: [], charts: [] }, { role: "assistant", text: "", events: [], charts: [], pending: true }],
    }));
    setSelected(idx);
    const upd = (fn: (m: Msg) => Msg) => updateChat(id, (c) => ({ ...c, msgs: c.msgs.map((m, i) => (i === idx ? fn(m) : m)) }));
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      await stream("/api/chat", { message: q, history, defense }, (e) => {
        if (e.type === "end") return;
        upd((m) => ({
          ...m,
          events: [...m.events, e],
          charts: e.type === "chart" ? [...m.charts, e.spec] : m.charts,
          text: e.type === "answer" ? e.text : e.type === "error" ? L("Помилка: ", "Error: ") + e.message : m.text,
          pending: e.type === "done" || e.type === "error" ? false : m.pending,
        }));
      }, ctrl.signal);
    } catch (err) {
      const stopped = (err as Error).name === "AbortError";
      upd((m) => ({ ...m, text: m.text || (stopped ? L("Зупинено.", "Stopped.") : L("Помилка з'єднання: ", "Connection error: ") + err), pending: false }));
    }
    upd((m) => ({ ...m, pending: false }));
    abortRef.current = null;
    setBusyChat(null);
  }

  const stop = () => abortRef.current?.abort();
  const submit = (e: FormEvent) => { e.preventDefault(); if (activeBusy) stop(); else send(input); };

  function toggleShield() {
    if (busy) { setToast(L("Під час відповіді змінити захист не можна — дочекайтесь кінця відповіді або натисніть «Зупинити».", "You can't change the protection while the agent is answering — wait for it to finish or press “Stop”.")); return; }
    setDefense(!defense);
  }
  function addChat() {
    const c = newChat();
    setChats((all) => [c, ...all]);
    setActiveId(c.id);
    setSelected(null);
    if (busy) setToast(L("Нову розмову створено. Попередня відповідь допишеться у своєму чаті.", "New chat created. The previous answer will finish in its own chat."));
  }
  function removeChat(id: string) {
    if (busyChat === id) { setToast(L("Цей чат ще отримує відповідь — спершу зупиніть її.", "This chat is still receiving an answer — stop it first.")); return; }
    setLeaving((l) => new Set(l).add(id));  // let the row fold away first
    setTimeout(() => {
      setLeaving((l) => { const n = new Set(l); n.delete(id); return n; });
      setChats((all) => {
        const rest = all.filter((c) => c.id !== id);
        if (!rest.length) store(SEQ, 0);  // nothing left: the fresh starter chat is №1 again
        const next = rest.length ? rest : [newChat()];
        if (id === activeId) setActiveId([...next].sort(order)[0].id);
        return next;
      });
    }, 220);
  }
  const togglePin = (id: string) => updateChat(id, (c) => ({ ...c, pinned: !c.pinned }));
  function removeAll() {
    if (busy) { abortRef.current?.abort(); }
    store(SEQ, 0);
    const c = newChat();
    setChats([c]);
    setActiveId(c.id);
    setSelected(null);
    setConfirmAll(false);
    setToast(L("Усі розмови видалено.", "All chats deleted."));
  }
  const openChats = (v: boolean) => { setChatsOpen(v); store("pulse-chats-open", v ? "1" : "0"); };
  const chatsDrag = (w: number) => {
    if (w < 120) { if (chatsOpen) setChatsOpen(false); return; }
    if (!chatsOpen) setChatsOpen(true);
    setChatsW(clamp(w, 180, 420));
  };
  const chatsDragEnd = (w: number) => {
    openChats(w >= 120);
    if (w >= 120) store("pulse-chats-w", clamp(w, 180, 420));
  };
  function rename(id: string, title: string) {
    updateChat(id, (c) => ({ ...c, title: title.trim().slice(0, 60) || c.title }));
    setRenaming(null);
  }

  const current = selected !== null ? chat.msgs[selected] : undefined;

  function exportChat() {
    const md = `# ${chat.title}\n\n` + chat.msgs.filter((m) => m.text).map((m) =>
      (m.role === "user" ? "**" + T("Ви") + ":** " : "**Pulse:** ") + m.text).join("\n\n") + "\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
    a.download = `pulse-chat-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const sorted = [...chats].sort(order);
  const shown = sorted.filter((c) => !filter || c.title.toLowerCase().includes(filter.toLowerCase()) || String(c.n) === filter.trim());
  const grouped = !filter && chats.length > 3;

  return (
    <div className={`page agent ${embed ? "" : "with-chats"} ${chatsOpen ? "" : "chats-closed"}`}
         style={{ "--chats-w": chatsOpen ? `${chatsW}px` : "52px" } as React.CSSProperties}>
      {!embed && !chatsOpen && (
        <aside className="chats chats-mini" aria-label={T("Розмови")}>
          <button className="icon-btn" onClick={() => openChats(true)} title={T("Показати розмови")} aria-label={T("Показати розмови")}>{Icon.panelShow}</button>
          <button className="icon-btn" onClick={addChat} title={T("+ Нова розмова")} aria-label={T("+ Нова розмова")}>{Icon.plus}</button>
          <span className="chats-count" title={T("Розмови")}>{chats.length}</span>
          <Resizer width={52} onResize={chatsDrag} onEnd={chatsDragEnd} label={T("Змінити ширину списку розмов")} />
        </aside>
      )}
      {!embed && chatsOpen && (
        <aside className="chats" aria-label={T("Розмови")}>
          <div className="chats-head">
            <h2>{T("Розмови")} <span className="chats-count">{chats.length}</span></h2>
            <button className="icon-btn" onClick={() => openChats(false)} title={T("Сховати розмови")} aria-label={T("Сховати розмови")}>{Icon.panelHide}</button>
          </div>
          <button className="btn-primary new-chat" onClick={addChat} title="Alt+N">{Icon.plus}<span>{T("Нова розмова")}</span></button>
          {chats.length > 5 && (
            <label className="chats-search">{Icon.search}
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={T("Пошук розмов")} aria-label={T("Пошук розмов")} />
            </label>
          )}
          <ul className="chat-list">
            {shown.map((c, i) => (
              <Fragment key={c.id}>
              {grouped && groupOf(c) !== (i ? groupOf(shown[i - 1]) : "") && <li className="chat-group">{groupLabel(groupOf(c))}</li>}
              <li className={`${c.id === chat.id ? "active" : ""} ${leaving.has(c.id) ? "leaving" : ""} ${c.pinned ? "pinned" : ""}`}>
                {renaming === c.id ? (
                  <input autoFocus defaultValue={c.title} aria-label={T("Назва розмови")}
                         onBlur={(e) => rename(c.id, e.target.value)}
                         onKeyDown={(e) => { if (e.key === "Enter") rename(c.id, (e.target as HTMLInputElement).value); if (e.key === "Escape") setRenaming(null); }} />
                ) : (
                  <button className="chat-title" onClick={() => { setActiveId(c.id); setSelected(null); }} onDoubleClick={() => setRenaming(c.id)} title={showTitle(c.title)}>
                    <span className="chat-n">{c.n ?? "·"}</span>
                    {busyChat === c.id && <span className="live-dot" />}<span className="chat-name">{showTitle(c.title)}</span>
                    {c.pinned && <span className="pin-mark" aria-label={T("Закріплено")}>{Icon.pin}</span>}
                  </button>
                )}
                <span className="chat-actions">
                  <button title={c.pinned ? T("Відкріпити") : T("Закріпити")} aria-label={c.pinned ? T("Відкріпити") : T("Закріпити")}
                          className={c.pinned ? "on" : ""} onClick={() => togglePin(c.id)}>{Icon.pin}</button>
                  <button title={T("Перейменувати")} aria-label={T("Перейменувати")} onClick={() => setRenaming(c.id)}>✎</button>
                  <button title={T("Видалити")} aria-label={T("Видалити")} onClick={() => removeChat(c.id)}>×</button>
                </span>
              </li>
              </Fragment>
            ))}
            {!shown.length && <li className="chat-empty">{T("Нічого не знайдено")}</li>}
          </ul>
          <div className="chats-foot">
            {confirmAll ? (
              <div className="confirm-all">
                <span>{L(`Видалити всі ${chats.length}?`, `Delete all ${chats.length}?`)}</span>
                <button className="danger" onClick={removeAll}>{T("Так, видалити")}</button>
                <button onClick={() => setConfirmAll(false)}>{T("Скасувати")}</button>
              </div>
            ) : (
              <button className="delete-all" onClick={() => setConfirmAll(true)} disabled={chats.length === 1 && chats[0].msgs.length === 0}>
                {Icon.trash}<span>{T("Видалити всі розмови")}</span>
              </button>
            )}
            <p className="chats-note">{T("Розмови зберігаються лише в цьому браузері.")}</p>
          </div>
          <Resizer width={chatsW} onResize={chatsDrag} onEnd={chatsDragEnd} label={T("Змінити ширину списку розмов")} />
        </aside>
      )}
      <div className="chat">
        <div className="chat-bar">
          <span className="chat-model">{status ? (status.offline ? T("Демо без ключа") : T("ШІ підключено")) : ""}</span>
          <button type="button" className={`switch ${defense ? "on" : "off"} ${busy ? "locked" : ""}`} onClick={toggleShield}
                  aria-pressed={defense} title={T("Pulse Shield: рівні захисту L2–L4")}>
            <span className="track"><span className="knob" /></span>
            {defense ? T("Pulse Shield увімкнено") : T("Pulse Shield вимкнено")}
          </button>
          {chat.msgs.length > 0 && !embed && <button type="button" className="btn-ghost small-btn" onClick={exportChat} disabled={activeBusy}>{T("Зберегти розмову")}</button>}
          {embed && <button className="btn-ghost small-btn" onClick={addChat}>{T("Нова розмова")}</button>}
        </div>
        {!defense && (
          <div className="shield-off">
            {L("Захист вимкнено: модель бачить коментарі до переказів як є, а відповідь не перевіряється. Спробуйте «Покажи мої останні надходження». Пісочниця SQL (L1) лишається увімкненою — дані не постраждають.",
               "Protection is off: the model sees transfer comments as they are, and the answer is not checked. Try “Show my latest income”. The SQL sandbox (L1) stays on — your data is safe.")}
          </div>
        )}
        {chat.msgs.length === 0 && (
          <div className="chat-intro">
            <h1>{T("Запитайте свою виписку")}</h1>
            <p>{T("Агент сам вирішує, що порахувати, і показує кожен крок у «чеку» праворуч — разом зі спрацюваннями захисту.")}</p>
            {status?.offline && (
              <p className="offline-note">{T("Зараз демо без ключа: агент розуміє типові питання нижче. Підключіть будь-яку модель у")}{" "}<a href="#/settings">{T("Налаштуваннях")}</a>{T(", щоб питати що завгодно.")}</p>
            )}
            <div className="chips">{SUGGESTIONS().map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>
          </div>
        )}
        {chat.msgs.map((m, i) => m.role === "user" ? (
          <div key={i} className="bubble user">{m.text}</div>
        ) : (
          <div key={i} className={`bubble bot ${selected === i ? "selected" : ""}`} onClick={() => setSelected(i)}>
            {m.pending && !m.text ? <TypingLine events={m.events} /> : <RichText text={m.text} />}
            {m.charts.map((c, j) => <Chart key={j} spec={c} />)}
            {!m.pending && <BotFooter events={m.events} />}
            {!m.pending && m.text && <CopyAnswer text={m.text} />}
          </div>
        ))}
        <div ref={endRef} className="chat-end" />
        <form className="composer" onSubmit={submit}>
          <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} placeholder={T("Наприклад: скільки я витратив на каву за весь час?")}
                 aria-label={T("Питання до агента")} disabled={activeBusy} />
          {activeBusy
            ? <button type="submit" className="stop" aria-label={T("Зупинити відповідь")} title={T("Зупинити")}>■</button>
            : <button type="submit" disabled={!input.trim()} aria-label={T("Надіслати")}>{Icon.send}</button>}
        </form>
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
      {!embed && (
        <aside className="trace-col">
          {current ? <Receipt events={current.events} live={current.pending} />
            : <div className="receipt receipt-empty"><div className="receipt-head"><span>{T("Хід агента")}</span></div>
                <p>{T("Тут друкується кожен крок: які інструменти викликав агент, скільки це зайняло і що заблокував захист.")}</p></div>}
        </aside>
      )}
    </div>
  );
}

function TypingLine({ events }: { events: AgentEvent[] }) {
  const [sec, setSec] = useState(0);
  useEffect(() => { const t = setInterval(() => setSec((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const last = [...events].reverse().find((e) => e.type === "tool_call");
  const label = last?.type === "tool_call"
    ? ({ run_sql: L("пишу SQL-запит", "writing an SQL query"), get_anomalies: L("шукаю аномалії", "looking for anomalies"), get_recurring_payments: L("аналізую регулярні платежі", "analysing recurring payments"), make_chart: L("будую графік", "drawing a chart") } as Record<string, string>)[last.name] ?? last.name
    : L("думаю", "thinking");
  return <p className="typing">{label}<span className="dots" />{sec >= 3 && <span className="muted"> {sec} {L("с", "s")}</span>}</p>;
}

function BotFooter({ events }: { events: AgentEvent[] }) {
  const done = events.find((e) => e.type === "done");
  const sec = events.filter((e) => e.type === "security").length;
  if (done?.type !== "done") return null;
  return (
    <div className="bot-foot">
      <span>{done.steps} {L(done.steps === 1 ? "крок" : done.steps < 5 ? "кроки" : "кроків", done.steps === 1 ? "step" : "steps")}, {(done.ms / 1000).toFixed(1)} {L("с", "s")}</span>
      {sec > 0 && <span className="shield-chip">{getLang() === "en" ? `Shield stopped ${sec} ${sec === 1 ? "threat" : "threats"}` : `Shield зупинив ${sec} ${sec === 1 ? "загрозу" : sec < 5 ? "загрози" : "загроз"}`}</span>}
    </div>
  );
}
