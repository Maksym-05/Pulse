import { Resizer, clamp, store, stored } from "./layout";
import { useCallback, useEffect, useState } from "react";
import { Status, getJSON } from "./api";
import { Lang, T, getLang, setLang } from "./i18n";
import { AgentPage } from "./pages/Agent";
import { EvalsPage } from "./pages/Evals";
import { HelpPage } from "./pages/Help";
import { HomePage } from "./pages/Home";
import { IntegrationPage } from "./pages/Integration";
import { LabPage } from "./pages/Lab";
import { OverviewPage } from "./pages/Overview";
import { SettingsPage } from "./pages/Settings";
import { StatementPage } from "./pages/Statement";
import { DEFAULT_PREFS, Prefs, applyPrefs, loadPrefs } from "./prefs";
import { PROFILE } from "./profile";
import { Icon } from "./ui";

const ROUTES = [
  { id: "home", label: "Головна", icon: Icon.home },
  { id: "overview", label: "Огляд", icon: Icon.overview },
  { id: "agent", label: "Агент", icon: Icon.agent },
  { id: "lab", label: "Атаки", icon: Icon.lab },
  { id: "evals", label: "Evals", icon: Icon.evals },
  { id: "statement", label: "Виписка", icon: Icon.statement },
  { id: "integration", label: "Інтеграція", icon: Icon.plug },
  { id: "settings", label: "Налаштування", icon: Icon.settings },
  { id: "help", label: "Довідка", icon: Icon.help },
] as const;
type Route = (typeof ROUTES)[number]["id"];

const routeFromHash = (): Route => {
  const h = location.hash.replace("#/", "") as Route;
  return ROUTES.some((r) => r.id === h) ? h : "home";
};

const EMBED = new URLSearchParams(location.search).has("embed");

const Logo = () => (
  <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" className="logo-bg" />
    <path d="M5 17h5l3-7 5 13 3-6h6" fill="none" className="logo-line" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

type RailMode = "full" | "icons" | "hidden";

export default function App() {
  const [route, setRoute] = useState<Route>(routeFromHash());
  const [status, setStatus] = useState<Status | null>(null);
  const [seed, setSeed] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [lang, setLangState] = useState<Lang>(getLang());
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  // rail: full (resizable width) → icons only → hidden completely
  const [railMode, setRailMode] = useState<RailMode>(() => { const v = stored("pulse-rail", "full"); return v === "collapsed" ? "icons" : (["full", "icons", "hidden"].includes(v) ? v as RailMode : "full"); });
  const [railW, setRailW] = useState<number>(() => clamp(stored("pulse-rail-w", 208), 176, 340));
  const collapsed = railMode === "icons";
  const [drawer, setDrawer] = useState(false);
  const [appearance, setAppearance] = useState(false);

  const refresh = useCallback(() => getJSON<Status>("/api/status").then(setStatus).catch(() => setStatus(null)), []);
  useEffect(() => { refresh(); }, [refresh, dataVersion]);
  useEffect(() => { applyPrefs(prefs); }, [prefs]);
  useEffect(() => {  // material-style ripple on buttons and menu items
    const down = (e: PointerEvent) => {
      if (document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const el = (e.target as HTMLElement)?.closest?.("button, .rail nav a, .btn-primary, .btn-ghost") as HTMLElement | null;
      if (!el || (el as HTMLButtonElement).disabled || el.closest(".resizer")) return;
      const r = el.getBoundingClientRect();
      const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
      const size = Math.max(r.width, r.height) * 2 / scale;
      const dot = document.createElement("span");
      dot.className = "ripple";
      dot.style.cssText = `width:${size}px;height:${size}px;left:${(e.clientX - r.left) / scale - size / 2}px;top:${(e.clientY - r.top) / scale - size / 2}px`;
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      el.classList.add("has-ripple");
      el.appendChild(dot);
      setTimeout(() => dot.remove(), 650);
    };
    addEventListener("pointerdown", down);
    return () => removeEventListener("pointerdown", down);
  }, []);
  useEffect(() => { document.documentElement.lang = lang === "uk" ? "uk" : "en"; }, [lang]);
  useEffect(() => {
    const on = () => { setRoute(routeFromHash()); setDrawer(false); window.scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    if (!drawer && !appearance) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { setDrawer(false); setAppearance(false); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [drawer, appearance]);

  const go = (r: Route) => { location.hash = `#/${r}`; };
  const ask = (q: string) => { setSeed(q); go("agent"); };
  const changeLang = (l: Lang) => { setLang(l); setLangState(l); };
  const setRail = (m: RailMode) => { setRailMode(m); store("pulse-rail", m); };
  const toggleRail = () => setRail(collapsed ? "full" : "icons");
  // dragging the edge: wide → full menu, narrow → icons, almost nothing → hidden
  const railDrag = (w: number) => {
    if (w < 40) { if (railMode !== "hidden") setRailMode("hidden"); return; }
    if (w < 130) { if (railMode !== "icons") setRailMode("icons"); return; }
    if (railMode !== "full") setRailMode("full");
    setRailW(clamp(w, 176, 340));
  };
  const railDragEnd = (w: number) => {
    const m: RailMode = w < 40 ? "hidden" : w < 130 ? "icons" : "full";
    setRail(m);
    if (m === "full") store("pulse-rail-w", clamp(w, 176, 340));
  };
  useEffect(() => {  // Ctrl/⌘ + B shows or hides the menu
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); setRail(railMode === "hidden" ? "full" : "hidden"); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [railMode]);

  if (EMBED) {
    return (
      <div className="shell embed" key={lang}>
        <main><AgentPage status={status} seed={seed} onSeedUsed={() => setSeed(null)} embed /></main>
      </div>
    );
  }

  const nav = (
    <nav aria-label={T("Меню")}>
      {ROUTES.map((r) => (
        <a key={r.id} href={`#/${r.id}`} className={route === r.id ? "active" : ""} aria-current={route === r.id ? "page" : undefined}
           title={collapsed ? T(r.label) : undefined}>
          {r.icon}<span>{T(r.label)}</span>
        </a>
      ))}
    </nav>
  );

  return (
    <div className={`shell rail-${railMode} ${collapsed ? "rail-collapsed" : ""}`} key={lang}
         style={{ "--rail-w": railMode === "full" ? `${railW}px` : railMode === "icons" ? "72px" : "0px" } as React.CSSProperties}>
      <header className="topbar">
        <button className="icon-btn" onClick={() => setDrawer(true)} aria-label={T("Меню")} aria-expanded={drawer}>{Icon.menu}</button>
        <a className="brand" href="#/home" aria-label="Pulse"><Logo /><span>Pulse</span></a>
        <button className="icon-btn" onClick={() => setAppearance(true)} aria-label={T("Вигляд")}>{Icon.type}</button>
      </header>

      <aside className={`rail ${drawer ? "open" : ""}`}>
        <div className="rail-top">
          <a className="brand" href="#/home" aria-label={`Pulse — ${T("Головна")}`}><Logo /><span>Pulse</span></a>
          <button className="icon-btn collapse-btn" onClick={toggleRail} aria-label={T(collapsed ? "Розгорнути меню" : "Згорнути меню")}
                  title={T(collapsed ? "Розгорнути меню" : "Згорнути меню")}>{collapsed ? Icon.chevronRight : Icon.chevronLeft}</button>
          <button className="icon-btn hide-btn" onClick={() => setRail("hidden")} aria-label={T("Сховати меню")}
                  title={`${T("Сховати меню")} (Ctrl+B)`}>{Icon.panelHide}</button>
          <button className="icon-btn drawer-close" onClick={() => setDrawer(false)} aria-label={T("Закрити")}>{Icon.close}</button>
        </div>
        {nav}
        <button className="rail-appearance" onClick={() => setAppearance(true)} title={T("Вигляд")}>{Icon.type}<span>{T("Вигляд")}</span></button>
        <div className="rail-status">
          {status ? (
            <>
              <span className={`dot ${status.offline ? "dot-off" : "dot-on"}`} />
              <a href="#/settings" className="status-link">{status.offline ? T("Демо без ключа") : T("ШІ підключено")}</a>
            </>
          ) : <span>{T("Немає зв'язку з сервером")}</span>}
        </div>
        <div className="rail-copy">© 2026 {lang === "en" ? PROFILE.nameEn : PROFILE.name}</div>
        <Resizer width={railMode === "full" ? railW : 72} onResize={railDrag} onEnd={railDragEnd} label={T("Змінити ширину меню")} />
      </aside>
      {railMode === "hidden" && (
        <button className="rail-reveal" onClick={() => setRail("full")} aria-label={T("Показати меню")} title={`${T("Показати меню")} (Ctrl+B)`}>
          <Logo />{Icon.panelShow}
        </button>
      )}
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} />}

      <main key={`${route}-${dataVersion}`}>
        {route === "home" && <HomePage />}
        {route === "overview" && <OverviewPage ask={ask} />}
        {route === "agent" && <AgentPage status={status} seed={seed} onSeedUsed={() => setSeed(null)} />}
        {route === "lab" && <LabPage status={status} />}
        {route === "evals" && <EvalsPage />}
        {route === "statement" && <StatementPage status={status} onDataChanged={() => setDataVersion((v) => v + 1)} />}
        {route === "integration" && <IntegrationPage />}
        {route === "settings" && <SettingsPage onChanged={refresh} />}
        {route === "help" && <HelpPage />}
      </main>

      {appearance && (
        <AppearancePanel prefs={prefs} setPrefs={setPrefs} lang={lang} setLang={changeLang} onClose={() => setAppearance(false)} />
      )}
    </div>
  );
}

function AppearancePanel({ prefs, setPrefs, lang, setLang: changeLang, onClose }: {
  prefs: Prefs; setPrefs: (p: Prefs) => void; lang: Lang; setLang: (l: Lang) => void; onClose: () => void;
}) {
  const set = (patch: Partial<Prefs>) => setPrefs({ ...prefs, ...patch });
  const Seg = <V extends string | number>({ value, options, onPick, label }: { value: V; options: [V, string][]; onPick: (v: V) => void; label: string }) => (
    <div className="ap-seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={String(v)} role="radio" aria-checked={value === v} className={value === v ? "on" : ""} onClick={() => onPick(v)}>{l}</button>
      ))}
    </div>
  );
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="appearance" role="dialog" aria-label={T("Вигляд і доступність")}>
        <div className="ap-head"><h2>{T("Вигляд і доступність")}</h2><button className="icon-btn" onClick={onClose} aria-label={T("Закрити")}>{Icon.close}</button></div>
        <label className="ap-row"><span>{T("Мова")}</span>
          <Seg value={lang} options={[["uk", "Українська"], ["en", "English"]]} onPick={changeLang} label={T("Мова")} /></label>
        <label className="ap-row"><span>{T("Тема")}</span>
          <Seg value={prefs.theme} options={[["light", T("Світла")], ["dark", T("Темна")], ["contrast", T("Висока контрастність")]]} onPick={(v) => set({ theme: v })} label={T("Тема")} /></label>
        <label className="ap-row"><span>{T("Розмір тексту")}</span>
          <Seg value={prefs.scale} options={[[0.9, "A−"], [1, "A"], [1.15, "A+"], [1.3, "A++"]]} onPick={(v) => set({ scale: v })} label={T("Розмір тексту")} /></label>
        <label className="ap-row"><span>{T("Інтервали")}</span>
          <Seg value={prefs.spacing} options={[["normal", T("Звичайні")], ["wide", T("Збільшені")]]} onPick={(v) => set({ spacing: v })} label={T("Інтервали")} /></label>
        <label className="ap-check">
          <input type="checkbox" checked={prefs.dyslexia} onChange={(e) => set({ dyslexia: e.target.checked })} />
          <span><b>{T("Режим для дислексії")}</b><small>{T("Теплий фон, шрифт без «дзеркальних» літер, більші інтервали")}</small></span>
        </label>
        <label className="ap-check">
          <input type="checkbox" checked={prefs.reduceMotion} onChange={(e) => set({ reduceMotion: e.target.checked })} />
          <span><b>{T("Менше анімації")}</b></span>
        </label>
        <button className="btn-ghost" onClick={() => setPrefs(DEFAULT_PREFS)}>{T("Скинути")}</button>
      </aside>
    </>
  );
}
