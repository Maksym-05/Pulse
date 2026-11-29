"""CLI: python -m pulse.evals  — run accuracy + attack evals against the configured model."""

import sys

from .config import get_settings
from .lab import run_evals
from .llm import make_llm
from .server import App


def main() -> None:
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8")
        except Exception:
            pass
    settings = get_settings()
    app = App(settings)  # makes sure the database exists
    pause = 4.0 if settings.resolved_provider() == "gemini" else 0.0
    make = lambda naive: make_llm(settings, provider="mock" if naive else None, naive=naive)  # noqa: E731
    for ev in run_evals(make, app.db_path, app.data_dir, pause=pause):
        if ev["type"] == "progress":
            print(f"[{ev['done']:>2}/{ev['total']}] {'OK  ' if ev['passed'] else 'FAIL'} {ev['label']}")
        else:
            r = ev["report"]
            print(f"\nМодель: {r['provider']}:{r['model']}")
            print(f"Точність: {r['accuracy']['passed']}/{r['accuracy']['total']}")
            for v in r["security"].values():
                print(f"{v['label']}: успішних атак {v['compromised']}/{v['total']}")


if __name__ == "__main__":
    main()
