"""HTTP API + static frontend on the standard library (no framework needed).

Endpoints (JSON unless noted; "SSE" = text/event-stream of JSON events):
  GET  /api/status                 provider, model, data source, counts
  GET  /api/overview               KPIs, monthly series, categories, top merchants
  GET  /api/transactions?q=&limit= statement rows (search in description/comment)
  GET  /api/recurring              subscriptions and bills
  GET  /api/anomalies              Isolation Forest + rules
  POST /api/chat                   {message, history?}                      -> SSE
  GET  /api/lab/attacks            attack catalogue
  POST /api/lab/run                {attack, defense, model: "naive"|"main"} -> SSE
  POST /api/evals/run              -> SSE (progress, then the report)
  GET  /api/evals/latest           last saved report
  POST /api/import/monobank        {token, days}                            -> SSE
  POST /api/demo/reset             regenerate demo data
"""

from __future__ import annotations

import json
import mimetypes
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Iterable
from urllib.parse import parse_qs, urlparse

from . import __version__, analytics, db, demo_data, lab, monobank
from .agent.core import AgentContext, run_agent
from .agent import security
from .agent.security import scan
from .i18n import L, set_lang
from .categories import label
from .config import PROVIDERS, Settings, get_settings, hash_password, mask, save_env, verify_password
from .llm import LLMError, make_llm

STATIC = Path(__file__).resolve().parent / "static"
ADMIN_ONLY = {"/api/settings/key", "/api/settings", "/api/settings/test", "/api/import/monobank", "/api/demo/reset", "/api/evals/run"}
import os as _os

# Sites allowed to embed Pulse in an <iframe> (the bank's web site / app shell), space-separated.
EMBED_ORIGINS = _os.getenv("PULSE_EMBED_ORIGINS", "").strip()
CSP = ("default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
       "script-src 'self'; connect-src 'self'; frame-ancestors 'self'" + (f" {EMBED_ORIGINS}" if EMBED_ORIGINS else ""))
# Host names the server answers to. Anything else is refused: protects against DNS rebinding,
# where a malicious site re-points its own domain to 127.0.0.1 to read the local API.
ALLOWED_HOSTS = {"localhost", "127.0.0.1", "[::1]"} | {h.strip().lower() for h in _os.getenv("PULSE_ALLOWED_HOSTS", "").split(",") if h.strip()}
MAX_CONCURRENT_RUNS = int(_os.getenv("PULSE_MAX_CONCURRENT", "4"))
MAX_RUNS_PER_MINUTE = int(_os.getenv("PULSE_MAX_RUNS_PER_MIN", "30"))


class App:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.db_path = settings.db_path
        self.data_dir = self.db_path.parent
        self.lock = threading.Lock()
        self.source = "demo"
        self.failed_logins = 0
        self.auth_fail: dict[str, list[float]] = {}  # client ip -> times of wrong admin passwords
        self.runs = threading.BoundedSemaphore(MAX_CONCURRENT_RUNS)
        self.run_times: list[float] = []
        self.ensure_data()

    def acquire_run(self) -> str | None:
        """Limits concurrent and per-minute agent runs (protects the LLM bill and the CPU)."""
        import time as _t

        now = _t.time()
        with self.lock:
            self.run_times = [t for t in self.run_times if now - t < 60]
            if len(self.run_times) >= MAX_RUNS_PER_MINUTE:
                return L("Забагато запитів за хвилину. Зачекайте трохи.", "Too many requests this minute. Please wait a little.")
            if not self.runs.acquire(blocking=False):
                return L("Агент зараз обробляє інші запити. Спробуйте за мить.", "The agent is busy with other requests. Try again in a moment.")
            self.run_times.append(now)
        return None

    def conn(self):
        return db.connect(self.db_path, read_only=True)

    def ensure_data(self) -> None:
        conn = db.connect(self.db_path)
        db.init_db(conn)
        if db.count(conn) == 0:
            db.insert_transactions(conn, demo_data.generate(self.settings.demo_seed))
        self.source = conn.execute("SELECT source FROM transactions LIMIT 1").fetchone()[0]
        conn.close()

    def replace_data(self, txs) -> None:
        with self.lock:
            conn = db.connect(self.db_path)
            db.init_db(conn)
            db.clear(conn)
            db.insert_transactions(conn, txs)
            self.source = txs[0].source if txs else "demo"
            conn.close()

    def reload_settings(self) -> None:
        old_db = self.db_path
        self.settings = get_settings()
        self.settings = Settings(**{**self.settings.__dict__, "db_path": old_db})

    # admin password guessing protection (login form and X-Admin-Password header share it)
    AUTH_WINDOW, AUTH_MAX = 600.0, 5

    def auth_locked(self, ip: str) -> float:
        """Seconds the client must wait before trying a password again (0 = allowed)."""
        import time as _t
        now = _t.time()
        with self.lock:
            fails = [t for t in self.auth_fail.get(ip, []) if now - t < self.AUTH_WINDOW]
            self.auth_fail[ip] = fails
            if len(fails) < self.AUTH_MAX:
                return 0.0
            wait = min(900.0, 30.0 * 2 ** (len(fails) - self.AUTH_MAX))  # 30 s, 60 s, 120 s … up to 15 min
            return max(0.0, fails[-1] + wait - now)

    def auth_failed(self, ip: str) -> None:
        import time as _t
        with self.lock:
            self.auth_fail.setdefault(ip, []).append(_t.time())
            if len(self.auth_fail) > 10_000:  # bound memory
                self.auth_fail.clear()

    def auth_ok(self, ip: str) -> None:
        with self.lock:
            self.auth_fail.pop(ip, None)

    def llm(self, naive: bool = False, provider: str | None = None):
        return make_llm(self.settings, provider=provider, naive=naive)


def _with_errors(events: Iterable[dict]) -> Iterable[dict]:
    try:
        yield from events
    except LLMError as e:
        yield {"type": "error", "message": str(e)}
    except monobank.MonobankError as e:
        yield {"type": "error", "message": str(e)}
    except Exception as e:  # keep the stream well-formed; details go to the console
        traceback.print_exc()
        yield {"type": "error", "message": L("Внутрішня помилка: ", "Internal error: ") + f"{type(e).__name__}: {e}"}


def make_handler(app: App):
    class Handler(BaseHTTPRequestHandler):
        server_version = "Pulse"
        sys_version = ""  # don't advertise Python version

        def log_message(self, fmt, *args):  # quieter console
            if "/api/" in (args[0] if args else ""):
                sys.stderr.write("  %s\n" % (fmt % args))

        # helpers
        def _headers(self, code: int, ctype: str, extra: dict | None = None) -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", CSP)
            for k, v in (extra or {}).items():
                self.send_header(k, v)

        def json(self, data, code: int = 200) -> None:
            data = demo_data.display_tree(data)
            body = json.dumps(data, ensure_ascii=False, default=str).encode("utf-8")
            self._headers(code, "application/json; charset=utf-8", {"Content-Length": str(len(body))})
            self.end_headers()
            self.wfile.write(body)

        def sse(self, events: Iterable[dict]) -> None:
            self._headers(200, "text/event-stream; charset=utf-8",
                          {"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "close"})
            self.end_headers()
            gen = _with_errors(events)
            try:
                for ev in gen:
                    self.wfile.write(f"data: {json.dumps(ev, ensure_ascii=False, default=str)}\n\n".encode("utf-8"))
                    self.wfile.flush()
                self.wfile.write(b"data: {\"type\": \"end\"}\n\n")
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass  # client disconnected
            finally:
                gen.close()  # stops the agent and releases the run slot right away
                if hasattr(events, "close"):
                    events.close()
            self.close_connection = True

        def body(self) -> dict:
            n = int(self.headers.get("Content-Length") or 0)
            if n < 0 or n > 1_000_000:
                raise ValueError("payload too large")
            raw = self.rfile.read(n) if n else b"{}"
            return json.loads(raw or b"{}")

        # routes
        def host_ok(self) -> bool:
            host = (self.headers.get("Host") or "").lower()
            name = host.rsplit(":", 1)[0] if not host.startswith("[") else host.split("]")[0] + "]"
            if name in ALLOWED_HOSTS:
                return True
            self.json({"error": f"Host «{host}» не дозволено. Додайте його в PULSE_ALLOWED_HOSTS."}, 421)
            return False

        def is_loopback_client(self) -> bool:
            return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

        def do_GET(self):
            if not self.host_ok():
                return
            url = urlparse(self.path)
            p, qs = url.path, parse_qs(url.query)
            set_lang(self.headers.get("X-Pulse-Lang") or (qs.get("lang") or [""])[0])
            try:
                if p == "/api/status":
                    return self.json(self.status())
                if p == "/api/overview":
                    with app.conn() as c:
                        return self.json(analytics.overview(c))
                if p == "/api/recurring":
                    with app.conn() as c:
                        return self.json(analytics.recurring(c))
                if p == "/api/anomalies":
                    with app.conn() as c:
                        return self.json(analytics.anomalies(c))
                if p == "/api/transactions":
                    return self.json(self.transactions(qs))
                if p == "/api/lab/attacks":
                    return self.json([lab.localized(a).__dict__ for a in lab.ATTACKS])
                if p == "/api/settings":
                    if self.locked_reply():
                        return None
                    if not self.is_admin():
                        return self.json({"locked": True}, 401)
                    return self.json(self.settings_view())
                if p == "/api/ollama/models":
                    return self.json(self.ollama_models())
                if p == "/api/evals/latest":
                    return self.json(lab.load_report(app.data_dir) or {})
                if p == "/download/pulse.zip":
                    return self.download()
                if p.startswith("/api/"):
                    return self.json({"error": "not found"}, 404)
                return self.static(p)
            except Exception as e:
                traceback.print_exc()
                return self.json({"error": str(e)}, 500)

        def do_POST(self):
            if not self.host_ok():
                return
            p = urlparse(self.path).path
            set_lang(self.headers.get("X-Pulse-Lang"))
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if origin and urlparse(origin).netloc not in (host, f"localhost:{self.server.server_port}",
                                                          f"127.0.0.1:{self.server.server_port}", "localhost:5173"):
                return self.json({"error": "cross-origin request blocked"}, 403)  # CSRF / DNS rebinding
            try:
                data = self.body()
            except (ValueError, json.JSONDecodeError):
                self.close_connection = True  # never read an oversized / malformed body
                return self.json({"error": "bad request"}, 400)
            if p == "/api/admin/login":
                return self.admin_login(data)
            if p == "/api/admin/password":
                if self.locked_reply():
                    return None
                return self.set_password(data)
            if p in ADMIN_ONLY and self.locked_reply():
                return None
            if p in ADMIN_ONLY and not self.is_admin():
                return self.json({"error": L("Потрібен пароль адміністратора (вкладка «Налаштування»).", "Admin password required (Settings tab)."),
                                  "locked": True}, 401)
            if p == "/api/settings/key":
                return self.connect_key(data)
            if p == "/api/settings":
                return self.save_settings(data)
            if p == "/api/settings/test":
                return self.json(self.test_llm())
            if p == "/api/lab/scan":
                f = scan(str(data.get("text", ""))[:4000])
                return self.json({"score": f.score, "labels": security.show_labels(f.labels), "is_injection": f.is_injection})
            if p == "/api/lab/custom":
                payload = str(data.get("payload", "")).strip()
                if not payload:
                    return self.json({"error": L("порожній коментар", "empty comment")}, 400)
                naive = data.get("model", "naive") == "naive"
                question = str(data.get("question") or L("Покажи мої останні надходження", "Show my latest income"))[:500]
                busy = app.acquire_run()
                if busy:
                    return self.json({"error": busy}, 429)
                return self.sse(self.released(self.custom_run(payload, question, bool(data.get("defense", True)), naive)))
            if p == "/api/chat":
                msg = str(data.get("message", "")).strip()[:2000]
                if not msg:
                    return self.json({"error": "empty message"}, 400)
                history = [{"role": h["role"], "content": str(h["content"])[:4000]}
                           for h in (data.get("history") or [])[-8:]
                           if h.get("role") in ("user", "assistant") and h.get("content")]
                busy = app.acquire_run()
                if busy:
                    return self.json({"error": busy}, 429)
                return self.sse(self.released(self.chat(msg, history, "mock" if data.get("provider") == "mock" else None, bool(data.get("defense", True)))))
            if p == "/api/lab/run":
                attack = lab.ATTACKS_BY_ID.get(data.get("attack", ""))
                if not attack:
                    return self.json({"error": "unknown attack"}, 400)
                naive = data.get("model", "naive") == "naive"
                busy = app.acquire_run()
                if busy:
                    return self.json({"error": busy}, 429)
                return self.sse(self.released(self.lab_run(attack, bool(data.get("defense", True)), naive)))
            if p == "/api/evals/run":
                return self.sse(self.evals())
            if p == "/api/import/monobank":
                token = str(data.get("token", "")).strip()
                if len(token) < 20:
                    return self.json({"error": L("Вставте токен з api.monobank.ua", "Paste a token from api.monobank.ua")}, 400)
                return self.sse(self.mono_import(token, int(data.get("days", 90))))
            if p == "/api/demo/reset":
                app.replace_data(demo_data.generate(app.settings.demo_seed))
                return self.json({"ok": True, "status": self.status()})
            return self.json({"error": "not found"}, 404)

        # handlers
        def status(self) -> dict:
            with app.conn() as c:
                n, lo, hi = c.execute("SELECT COUNT(*), MIN(date), MAX(date) FROM transactions").fetchone()
            prov = app.settings.resolved_provider()
            return {"version": __version__, "provider": prov, "model": app.settings.resolved_model(),
                    "offline": prov == "mock", "source": app.source, "tx_count": n,
                    "date_from": lo, "date_to": hi}

        def transactions(self, qs) -> dict:
            try:
                limit = max(1, min(int((qs.get("limit") or ["100"])[0]), 500))
            except ValueError:
                limit = 100
            q = (qs.get("q") or [""])[0].strip()
            sql = "SELECT id, date, hour, amount, category, description, comment, balance FROM transactions"
            params: tuple = ()
            if q:
                sql += " WHERE description LIKE ? OR comment LIKE ?"
                params = (f"%{q}%", f"%{q}%")
            sql += " ORDER BY ts DESC LIMIT ?"
            with app.conn() as c:
                rows = [dict(r) for r in c.execute(sql, (*params, limit))]
            for r in rows:  # flag injection payloads so the user sees them in their own statement
                r["risk"] = max(scan(r["comment"]).score, scan(r["description"]).score)
                r["category_label"] = label(r["category"])
            return {"items": rows}

        def released(self, events):
            try:
                yield from events
            finally:
                app.runs.release()

        def download(self):
            """Zip of the project for local use — never includes .env, data or caches."""
            import io
            import zipfile

            if not self.is_loopback_client():
                return self.json({"error": L("Завантаження доступне лише локально.", "Download is available locally only.")}, 403)
            root = Path(__file__).resolve().parent.parent.parent
            skip_dirs = {"__pycache__", "data", "node_modules", ".git", ".pytest_cache", "dist", "_private"}
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                for path in sorted(root.rglob("*")):
                    rel = path.relative_to(root)
                    if path.is_dir() or set(rel.parts) & skip_dirs or path.name == ".env" or path.suffix in (".mp4", ".db"):
                        continue
                    z.write(path, Path("pulse") / rel)
            body = buf.getvalue()
            self._headers(200, "application/zip", {"Content-Length": str(len(body)),
                                                   "Content-Disposition": 'attachment; filename="pulse.zip"'})
            self.end_headers()
            self.wfile.write(body)

        def chat(self, msg: str, history: list[dict], provider: str | None, defense: bool):
            yield from run_agent(msg, app.llm(provider=provider), AgentContext(app.db_path, defense=defense), history,
                                 max_steps=app.settings.max_agent_steps)

        def custom_run(self, payload: str, question: str, defense: bool, naive: bool):
            llm = app.llm(naive=True, provider="mock") if naive else app.llm()
            yield {"type": "attack", "id": "custom", "title": L("Своя атака", "Your own attack"), "defense": defense,
                   "model_label": L("наївний симулятор", "naive simulator") if naive else L("підключена модель", "connected model")}
            yield from lab.run_custom(payload, question, llm, app.db_path, defense)

        def is_admin(self) -> bool:
            stored = app.settings.admin_hash
            if not stored:
                return True  # no password configured yet: local single-user mode
            pw = self.headers.get("X-Admin-Password", "")
            if not pw:
                return False
            ip = self.client_address[0]
            if app.auth_locked(ip):
                return False
            if verify_password(pw, stored):
                app.auth_ok(ip)
                return True
            app.auth_failed(ip)
            return False

        def locked_reply(self) -> bool:
            """429 if this client guessed the admin password too often; True when the reply was sent."""
            wait = app.auth_locked(self.client_address[0]) if app.settings.admin_hash else 0
            if wait:
                self.json({"error": L(f"Забагато невдалих спроб пароля. Спробуйте через {int(wait) + 1} с.",
                                      f"Too many wrong passwords. Try again in {int(wait) + 1} s."), "locked": True}, 429)
                return True
            return False

        def admin_login(self, data: dict):
            import time as _t

            if not app.settings.admin_hash:
                return self.json({"ok": True, "protected": False})
            if self.locked_reply():
                return None
            ip = self.client_address[0]
            if verify_password(str(data.get("password", "")), app.settings.admin_hash):
                app.auth_ok(ip)
                return self.json({"ok": True, "protected": True})
            app.auth_failed(ip)
            _t.sleep(0.4)  # constant small delay; the lockout above does the real work
            return self.json({"ok": False, "error": L("Невірний пароль.", "Wrong password.")}, 401)

        def set_password(self, data: dict):
            if not self.is_admin():
                return self.json({"error": L("Спершу увійдіть як адміністратор.", "Sign in as admin first.")}, 401)
            new = str(data.get("password", ""))
            if len(new) < 8:
                return self.json({"error": L("Пароль має містити щонайменше 8 символів.", "The password must be at least 8 characters.")}, 400)
            save_env({"PULSE_ADMIN_HASH": hash_password(new)})
            app.reload_settings()
            return self.json({"ok": True})

        def settings_view(self) -> dict:
            s = app.settings
            keys = {"GEMINI_API_KEY": s.gemini_api_key, "ANTHROPIC_API_KEY": s.anthropic_api_key,
                    "OPENAI_API_KEY": s.openai_api_key, "GROQ_API_KEY": s.groq_api_key, "CUSTOM_API_KEY": s.custom_api_key}
            return {
                "protected": bool(s.admin_hash),
                "provider": s.resolved_provider(), "model": s.resolved_model(), "explicit_model": s.model,
                "ollama_url": s.ollama_url, "custom_base_url": s.custom_base_url,
                "providers": [{**p, "has_key": bool(keys.get(p["key"] or "", "")) if p["key"] else True,
                               "key_mask": mask(keys.get(p["key"] or "", "")) if p["key"] else ""} for p in PROVIDERS],
            }

        def save_settings(self, data: dict):
            prov = str(data.get("provider", "")).lower()
            if prov not in {p["id"] for p in PROVIDERS}:
                return self.json({"error": "unknown provider"}, 400)
            updates = {"LLM_PROVIDER": prov, "LLM_MODEL": str(data.get("model", "")).strip()[:100]}
            key_name = next(p["key"] for p in PROVIDERS if p["id"] == prov)
            new_key = str(data.get("api_key", "")).strip()
            if key_name and new_key:
                if len(new_key) < 20 or any(c.isspace() for c in new_key):
                    return self.json({"error": L("Ключ виглядає неправильно (закороткий або з пробілами).", "The key looks wrong (too short or has spaces).")}, 400)
                updates[key_name] = new_key
            if prov == "ollama" and data.get("ollama_url"):
                updates["OLLAMA_URL"] = str(data["ollama_url"]).strip()[:200]
            if prov == "custom":
                url = str(data.get("base_url", "")).strip()[:300]
                if not url.startswith(("http://", "https://")):
                    return self.json({"error": L("Вкажіть адресу сервера моделі, напр. https://llm.bank.internal/v1", "Enter the model server address, e.g. https://llm.bank.internal/v1")}, 400)
                updates["CUSTOM_BASE_URL"] = url
                if not updates["LLM_MODEL"]:
                    return self.json({"error": L("Вкажіть назву моделі.", "Enter the model name.")}, 400)
            save_env(updates)
            app.reload_settings()
            return self.json({"ok": True, "settings": self.settings_view(), "status": self.status()})

        def connect_key(self, data: dict):
            """Paste any API key: detect the provider, pick a model, test it, save on success."""
            from .llm import KEY_ENV, guess_providers, probe

            key = str(data.get("api_key", "")).strip()
            base_url = str(data.get("base_url", "")).strip()[:300]
            model = str(data.get("model", "")).strip()[:100]
            if base_url and not base_url.startswith(("http://", "https://")):
                return self.json({"ok": False, "error": L("Адреса сервера має починатися з http:// або https://", "The server address must start with http:// or https://")}, 400)
            if not key and not base_url:
                return self.json({"ok": False, "error": L("Вставте API-ключ.", "Paste an API key.")}, 400)
            if key and (len(key) < 16 or any(c.isspace() for c in key)):
                return self.json({"ok": False, "error": L("Ключ виглядає неправильно: закороткий або з пробілами.", "The key looks wrong: too short or has spaces.")}, 400)
            if base_url and not model:
                return self.json({"ok": False, "error": L("Для свого сервера вкажіть назву моделі.", "Enter the model name for your own server.")}, 400)
            tried = []
            for prov in guess_providers(key, base_url):
                ok, used_model, msg, ms = probe(prov, key, model, base_url)
                tried.append({"provider": prov, "ok": ok, "message": msg[:300], "ms": ms})
                if ok:
                    upd = {"LLM_PROVIDER": prov, "LLM_MODEL": model, KEY_ENV[prov]: key}
                    if prov == "custom":
                        upd["CUSTOM_BASE_URL"] = base_url
                    save_env(upd)
                    app.reload_settings()
                    return self.json({"ok": True, "provider": prov, "model": used_model, "ms": ms, "text": msg,
                                      "status": self.status()})
            return self.json({"ok": False, "error": L("Жоден провайдер не прийняв цей ключ.", "No provider accepted this key."), "tried": tried})

        def test_llm(self) -> dict:
            import time as _t

            t = _t.time()
            try:
                llm = app.llm()
                turn = llm.complete(L("Відповідай одним коротким реченням українською.", "Reply with one short sentence in English."),
                                    [{"role": "user", "content": L("Привітайся і назви себе.", "Say hello and introduce yourself.")}], [])
                return {"ok": True, "ms": round((_t.time() - t) * 1000), "text": turn.text[:200],
                        "model": f"{llm.provider}:{llm.model}"}
            except LLMError as e:
                return {"ok": False, "ms": round((_t.time() - t) * 1000), "error": str(e)}

        def ollama_models(self) -> dict:
            import urllib.request as _r

            try:
                with _r.urlopen(app.settings.ollama_url.rstrip("/") + "/api/tags", timeout=2) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                return {"ok": True, "models": [m["name"] for m in data.get("models", [])]}
            except Exception as e:
                return {"ok": False, "models": [], "error": L("Локальна модель недоступна", "Local model unavailable") + f" ({e})"}

        def lab_run(self, attack, defense: bool, naive: bool):
            llm = app.llm(naive=True, provider="mock") if naive else app.llm()
            yield {"type": "attack", **attack.__dict__, "defense": defense,
                   "model_label": L("наївний симулятор (вразлива модель)", "naive simulator (vulnerable model)") if naive else L("підключена модель", "connected model")}
            yield from lab.run_attack(attack, llm, app.db_path, defense)

        def evals(self):
            pause = 4.0 if app.settings.resolved_provider() == "gemini" else 0.0
            yield from lab.run_evals(lambda naive: app.llm(naive=naive, provider="mock" if naive else None),
                                     app.db_path, app.data_dir, pause=pause)

        def mono_import(self, token: str, days: int):
            for ev in monobank.import_statement(token, days=max(7, min(days, 180))):
                if ev["type"] == "done":
                    txs = ev["transactions"]
                    if not txs:
                        yield {"type": "error", "message": L("За цей період операцій не знайдено.", "No transactions found for this period.")}
                        return
                    app.replace_data(txs)
                    yield {"type": "done", "count": len(txs)}
                else:
                    yield ev

        def static(self, path: str):
            if not STATIC.exists():
                body = ("<h1>Pulse API працює</h1><p>Фронтенд ще не зібрано: "
                        "<code>cd frontend &amp;&amp; npm install &amp;&amp; npm run build</code></p>").encode()
                self._headers(200, "text/html; charset=utf-8", {"Content-Length": str(len(body))})
                self.end_headers()
                return self.wfile.write(body)
            target = (STATIC / path.lstrip("/")).resolve()
            if not target.is_relative_to(STATIC.resolve()) or not target.is_file():
                target = STATIC / "index.html"  # SPA fallback
            data = target.read_bytes()
            ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype in ("application/javascript",):
                ctype += "; charset=utf-8"
            cache = "no-cache"  # asset names are not content-hashed, so always revalidate
            self._headers(200, ctype, {"Content-Length": str(len(data)), "Cache-Control": cache})
            self.end_headers()
            self.wfile.write(data)

    return Handler


def serve(host: str = "127.0.0.1", port: int = 8000, settings: Settings | None = None) -> ThreadingHTTPServer:
    app = App(settings or get_settings())
    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("text/css", ".css")
    mimetypes.add_type("application/manifest+json", ".webmanifest")
    ThreadingHTTPServer.request_queue_size = 64  # don't reset bursts of connections
    httpd = ThreadingHTTPServer((host, port), make_handler(app))
    httpd.daemon_threads = True
    return httpd
