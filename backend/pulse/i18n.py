"""Per-request UI language (uk / en). Set once per HTTP request; read anywhere via L()."""
import contextvars

_lang: contextvars.ContextVar[str] = contextvars.ContextVar("pulse_lang", default="uk")


def set_lang(value: str | None) -> None:
    _lang.set("en" if (value or "").lower().startswith("en") else "uk")


def lang() -> str:
    return _lang.get()


def L(uk: str, en: str) -> str:
    """Pick the user-visible string for the current request's language."""
    return en if _lang.get() == "en" else uk
