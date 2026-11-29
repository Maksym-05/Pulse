import { T, L } from "../i18n";
import { FormEvent, useEffect, useState } from "react";
import { HttpError, getJSON, postJSON, setAdminPassword } from "../api";

type Provider = { id: string; label: string; key: string | null; has_key: boolean; key_mask: string };
type SettingsView = { protected: boolean; provider: string; model: string; ollama_url: string; custom_base_url: string; providers: Provider[] };
type ConnectResult = { ok: boolean; provider?: string; model?: string; ms?: number; text?: string; error?: string;
  tried?: { provider: string; ok: boolean; message: string }[] };

const NAMES = (): Record<string, string> => ({ gemini: "Google Gemini", anthropic: "Anthropic Claude", openai: "OpenAI", groq: "Groq",
  ollama: T("Ollama (локально)"), custom: T("Своя модель (сервер банку)"), mock: T("Демо без ключа") });

export function SettingsPage({ onChanged }: { onChanged: () => void }) {
  const [view, setView] = useState<SettingsView | null>(null);
  const [locked, setLocked] = useState(false);
  const [loginPw, setLoginPw] = useState("");
  const [loginError, setLoginError] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ConnectResult | null>(null);
  const [newPw, setNewPw] = useState("");
  const [pwMsg, setPwMsg] = useState("");

  const load = () => getJSON<SettingsView>("/api/settings").then((v) => { setLocked(false); setView(v); setBaseUrl(v.custom_base_url || ""); })
    .catch((e) => { if (e instanceof HttpError && e.status === 401) { setAdminPassword(""); setLocked(true); } });
  useEffect(() => { load(); }, []);

  async function login(e: FormEvent) {
    e.preventDefault();
    setLoginError("");
    try { await postJSON("/api/admin/login", { password: loginPw }); setAdminPassword(loginPw); setLoginPw(""); load(); }
    catch (err) { setLoginError((err as Error).message); }
  }

  async function connect(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const r = await postJSON<ConnectResult>("/api/settings/key", { api_key: apiKey, model: advanced ? model : "", base_url: advanced ? baseUrl : "" });
      setResult(r);
      if (r.ok) { setApiKey(""); load(); onChanged(); }
    } catch (err) { setResult({ ok: false, error: (err as Error).message }); }
    finally { setBusy(false); }
  }

  async function useMode(provider: "mock" | "ollama") {
    setBusy(true);
    setResult(null);
    try {
      await postJSON("/api/settings", { provider, model: provider === "ollama" ? (model || "qwen2.5:7b") : "" });
      if (provider === "ollama") setResult(await postJSON<ConnectResult>("/api/settings/test", {}).then((r) => ({ ...r, provider: "ollama" })));
      load(); onChanged();
    } catch (err) { setResult({ ok: false, error: (err as Error).message }); }
    finally { setBusy(false); }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwMsg("");
    try {
      await postJSON("/api/admin/password", { password: newPw });
      setAdminPassword(newPw); setNewPw("");
      setPwMsg(L("Пароль встановлено. Тепер налаштування, імпорт даних і evals доступні лише з ним.", "Password set. Settings, data import and evals now require it."));
      load();
    } catch (err) { setPwMsg((err as Error).message); }
  }

  if (locked) {
    return (
      <div className="page settings">
        <form className="login-card" onSubmit={login}>
          <h1>{T("Панель адміністратора")}</h1>
          <p className="muted">{T("Підключення моделі, ключі та імпорт даних доступні лише адміністратору.")}</p>
          <input type="password" value={loginPw} onChange={(e) => setLoginPw(e.target.value)} placeholder={T("Пароль")} autoFocus aria-label={T("Пароль адміністратора")} />
          <button className="btn-primary" disabled={!loginPw}>{T("Увійти")}</button>
          {loginError && <p className="error">{loginError}</p>}
        </form>
      </div>
    );
  }
  if (!view) return <div className="page loading">{T("Завантажую налаштування…")}</div>;
  const active = view.providers.find((p) => p.id === view.provider);

  return (
    <div className="page settings">
      <header className="set-head">
        <h1>{T("Налаштування")}</h1>
        <p className="muted">{T("Вставте API-ключ будь-якої моделі — Pulse сам визначить, чий він, підбере модель і перевірить зв'язок. Або працюйте в демо без ключа.")}</p>
      </header>

      <div className="now-card">
        <span className={`dot ${view.provider === "mock" ? "dot-off" : "dot-on"}`} />
        <div>
          <b>{T("Зараз")}: {view.provider === "mock" ? T("Демо без ключа") : view.provider === "custom" ? T("Своя модель (сервер банку)") : view.provider === "ollama" ? T("Локальна модель") : T("ШІ підключено")}</b>
          <span className="muted">{active?.key_mask ? ` · ${T("ключ")} ${active.key_mask}` : ""}</span>
        </div>
      </div>

      <div className="modes">
        <form className="mode-card" onSubmit={connect}>
          <h2>{T("Підключити модель")}</h2>
          <p className="muted small">{T("Підійде ключ будь-якого популярного провайдера; у деяких є безкоштовний тариф.")}</p>
          <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={T("Вставте API-ключ")} autoComplete="off" aria-label={T("API-ключ")} />
          <button className="r-toggle adv-toggle" type="button" onClick={() => setAdvanced(!advanced)}>
            {advanced ? L("Сховати розширені налаштування", "Hide advanced settings") : T("Розширені налаштування")}
          </button>
          {advanced && (
            <div className="adv">
              <label><span>{T("Назва моделі (необов'язково)")}</span>
                <input value={model} onChange={(e) => setModel(e.target.value)} placeholder={T("за замовчуванням — підібрати автоматично")} /></label>
              <label><span>{T("Свій сервер моделі — для банку (OpenAI-сумісний API)")}</span>
                <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://llm.bank.internal/v1" /></label>
              <button type="button" className="btn-ghost" onClick={() => useMode("ollama")} disabled={busy}>{T("Використати локальну модель (без ключа)")}</button>
            </div>
          )}
          <button className="btn-primary" disabled={busy || (!apiKey && !(advanced && baseUrl))}>{busy ? L("Перевіряю…", "Checking…") : T("Підключити")}</button>
        </form>

        <div className="mode-card demo">
          <h2>{T("Демо без ключа")}</h2>
          <p className="muted small">{T("Офлайн-режим: відповідає на типові питання, лабораторія атак і evals працюють повністю. Жодні дані нікуди не надсилаються.")}</p>
          <button className="btn-ghost" onClick={() => useMode("mock")} disabled={busy || view.provider === "mock"}>
            {view.provider === "mock" ? L("Демо вже увімкнено", "Demo is already on") : T("Перейти в демо")}
          </button>
        </div>
      </div>

      {result && (
        <div className={`test-result ${result.ok ? "ok" : "bad"}`}>
          {result.ok ? (
            <>
              <b>{T("Підключено")} · {((result.ms ?? 0) / 1000).toFixed(1)} {T("с")}</b>
              <p>«{result.text}»</p>
            </>
          ) : (
            <>
              <b>{T("Не вдалося підключитися")}</b>
              <p>{result.error}</p>
              {result.tried?.map((t) => <p key={t.provider} className="small">{NAMES()[t.provider] ?? t.provider}: {t.message}</p>)}
            </>
          )}
        </div>
      )}

      <section className="set-section">
        <h2>{T("Доступ адміністратора")}</h2>
        <p className="muted small" style={{ maxWidth: "70ch", marginBottom: 10 }}>
          {view.protected
            ? L("Пароль встановлено: без нього не можна змінити модель, ключі, імпортувати дані чи запускати evals.", "A password is set: without it you can't change the model or keys, import data or run evals.")
            : L("Зараз налаштування відкриті для будь-кого, хто має доступ до цього застосунку. Встановіть пароль, щоб закрити їх.", "Right now settings are open to anyone with access to this app. Set a password to lock them.")}
        </p>
        <form className="pw-form" onSubmit={changePassword}>
          <input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder={view.protected ? L("Новий пароль", "New password") : L("Пароль (мін. 8 символів)", "Password (min. 8 characters)")} aria-label={T("Новий пароль адміністратора")} autoComplete="new-password" />
          <button className="btn-ghost" disabled={newPw.length < 8}>{view.protected ? L("Змінити пароль", "Change password") : L("Встановити пароль", "Set password")}</button>
        </form>
        {pwMsg && <p className="small" style={{ marginTop: 8 }}>{pwMsg}</p>}
      </section>

      <section className="set-section">
        <h2>{T("Конфіденційність")}</h2>
        <ul className="privacy">
          <li>{T("Ключі зберігаються лише у файлі backend/.env на вашому комп'ютері й надсилаються тільки до API обраної моделі.")}</li>
          <li>{T("Модель отримує ваше питання й результати запитів до виписки. Безкоштовні тарифи деяких провайдерів можуть використовувати ці дані для навчання — для реальної виписки краще локальна модель або власний сервер.")}</li>
          <li>{T("Pulse Shield вилучає підозрілі коментарі до переказів ще до того, як їх побачить модель.")}</li>
        </ul>
      </section>
    </div>
  );
}
