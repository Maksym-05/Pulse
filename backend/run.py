"""Start Pulse:  python run.py  [--port 8000] [--host 127.0.0.1] [--no-browser]

No third-party packages are required. Configure the model in backend/.env
(Pulse → Settings writes it to backend/.env); without a key Pulse runs in offline mode.
"""

import argparse
import sys
import threading
import webbrowser

from pulse.config import get_settings
from pulse.server import serve


def main() -> None:
    if sys.version_info < (3, 10):
        sys.exit("Pulse потребує Python 3.10+")
    for stream in (sys.stdout, sys.stderr):  # Windows consoles: print Ukrainian safely
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    ap = argparse.ArgumentParser(description="Pulse — AI-агент для банківської виписки")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--check", action="store_true", help="перевірити підключення до моделі й вийти")
    args = ap.parse_args()

    s = get_settings()
    if args.host not in ("127.0.0.1", "localhost", "::1") and not s.admin_hash and not args.check:
        sys.exit("Відмовляюсь слухати мережу без пароля адміністратора: інакше будь-хто в мережі зможе змінити\n"
                 "модель, ключі та дані. Встановіть пароль у Налаштуваннях (локально) або залиште --host 127.0.0.1.")
    if args.check:
        check(s)
        return
    httpd = serve(args.host, args.port, s)
    url = f"http://{'localhost' if args.host in ('127.0.0.1', '0.0.0.0') else args.host}:{args.port}"
    prov = s.resolved_provider()
    print("\n  ◉ Pulse запущено →", url)
    print(f"    модель: {prov}:{s.resolved_model()}" + ("  (офлайн-режим: додайте GEMINI_API_KEY у backend/.env)"
                                                       if prov == "mock" else ""))
    print("    зупинити: Ctrl+C\n")
    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Pulse зупинено.")


GEMINI_CANDIDATES = ["gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-latest"]


def check(s) -> None:
    """Try the configured model (and, for Gemini, a few alternatives) and report timings."""
    import re
    import time
    from pathlib import Path

    from pulse.llm import GeminiLLM, LLMError, make_llm

    prov = s.resolved_provider()
    print(f"Провайдер: {prov}, модель: {s.resolved_model()}")
    if prov == "mock":
        print("Ключа немає — працює офлайн-режим. Додайте GEMINI_API_KEY у backend/.env")
        return

    def probe(llm) -> tuple[bool, str]:
        t = time.time()
        try:
            turn = llm.complete("Відповідай одним словом.", [{"role": "user", "content": "Скажи «привіт»"}], [])
            return True, f"OK за {time.time() - t:.1f} с: {turn.text!r}"
        except LLMError as e:
            return False, f"ПОМИЛКА за {time.time() - t:.1f} с: {e}"

    if prov != "gemini":
        print(probe(make_llm(s))[1])
        return
    k = s.gemini_api_key
    print(f"Ключ: {len(k)} символів, починається з «{k[:4]}…»")
    models = [s.resolved_model()] + [m for m in GEMINI_CANDIDATES if m != s.resolved_model()]
    working = None
    for m in models:
        ok, msg = probe(GeminiLLM(m, k))
        print(f"  {m}: {msg}")
        if ok:
            working = m
            break
    if working and working != s.resolved_model():
        env = Path(__file__).resolve().parent / ".env"
        text = env.read_text(encoding="utf-8") if env.exists() else ""
        text = re.sub(r"^\s*#?\s*LLM_MODEL=.*$\n?", "", text, flags=re.M).rstrip() + f"\nLLM_MODEL={working}\n"
        env.write_text(text, encoding="utf-8")
        print(f"\nЗаписав у .env: LLM_MODEL={working}. Перезапустіть start.bat.")
    elif working:
        print("\nВсе працює. Запускайте start.bat.")
    else:
        print("\nЖодна модель не відповіла. Перевірте ключ на aistudio.google.com/apikey та інтернет.")


if __name__ == "__main__":
    main()
