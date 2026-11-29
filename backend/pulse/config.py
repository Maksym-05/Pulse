"""Runtime configuration, read from environment variables (and an optional .env)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader so the project has no hard dependency on python-dotenv."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


_load_dotenv(ROOT / ".env")
_load_dotenv(ROOT.parent / ".env")

DEFAULT_MODELS = {
    "gemini": "gemini-3.5-flash",
    "openai": "gpt-4.1-mini",
    "groq": "llama-3.3-70b-versatile",
    "anthropic": "claude-haiku-5-5",
    "ollama": "qwen2.5:7b",
    "mock": "rule-planner",
    "custom": "",
}


@dataclass(frozen=True)
class Settings:
    provider: str = field(default_factory=lambda: os.getenv("LLM_PROVIDER", "").lower())
    model: str = field(default_factory=lambda: os.getenv("LLM_MODEL", ""))
    gemini_api_key: str = field(default_factory=lambda: os.getenv("GEMINI_API_KEY", ""))
    openai_api_key: str = field(default_factory=lambda: os.getenv("OPENAI_API_KEY", ""))
    openai_base_url: str = field(
        default_factory=lambda: os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
    )
    groq_api_key: str = field(default_factory=lambda: os.getenv("GROQ_API_KEY", ""))
    anthropic_api_key: str = field(default_factory=lambda: os.getenv("ANTHROPIC_API_KEY", ""))
    custom_api_key: str = field(default_factory=lambda: os.getenv("CUSTOM_API_KEY", ""))
    custom_base_url: str = field(default_factory=lambda: os.getenv("CUSTOM_BASE_URL", ""))
    ollama_url: str = field(default_factory=lambda: os.getenv("OLLAMA_URL", "http://localhost:11434"))
    db_path: Path = field(
        default_factory=lambda: Path(os.getenv("PULSE_DB", str(ROOT / "data" / "pulse.db")))
    )
    demo_seed: int = field(default_factory=lambda: int(os.getenv("PULSE_DEMO_SEED", "7")))
    max_agent_steps: int = field(default_factory=lambda: int(os.getenv("PULSE_MAX_STEPS", "8")))
    admin_hash: str = field(default_factory=lambda: os.getenv("PULSE_ADMIN_HASH", "") or (
        hash_password(os.environ["PULSE_ADMIN_PASSWORD"]) if os.getenv("PULSE_ADMIN_PASSWORD") else ""))

    def resolved_provider(self) -> str:
        """Pick a provider: explicit setting wins, otherwise the first one with a key."""
        if self.provider:
            return self.provider
        if self.gemini_api_key:
            return "gemini"
        if self.anthropic_api_key:
            return "anthropic"
        if self.openai_api_key:
            return "openai"
        if self.groq_api_key:
            return "groq"
        return "mock"

    def resolved_model(self) -> str:
        return self.model or DEFAULT_MODELS.get(self.resolved_provider(), "")


def get_settings() -> Settings:
    return Settings()


ENV_PATH = ROOT / ".env"
EDITABLE = {"CUSTOM_API_KEY", "CUSTOM_BASE_URL", "PULSE_ADMIN_HASH", "LLM_PROVIDER", "LLM_MODEL", "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
            "GROQ_API_KEY", "OLLAMA_URL"}

PROVIDERS = [
    {"id": "gemini", "label": "Google Gemini", "key": "GEMINI_API_KEY", "note": "Безкоштовний тариф",
     "key_url": "https://aistudio.google.com/apikey",
     "models": ["gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-latest"]},
    {"id": "anthropic", "label": "Anthropic Claude", "key": "ANTHROPIC_API_KEY", "note": "Платно, окремо від claude.ai",
     "key_url": "https://console.anthropic.com/settings/keys",
     "models": ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]},
    {"id": "ollama", "label": "Ollama (локально)", "key": None, "note": "Безкоштовно, дані не залишають комп'ютер",
     "key_url": "https://ollama.com/download", "models": ["qwen2.5:7b", "llama3.1:8b"]},
    {"id": "openai", "label": "OpenAI", "key": "OPENAI_API_KEY", "note": "Платно",
     "key_url": "https://platform.openai.com/api-keys", "models": ["gpt-4.1-mini", "gpt-4.1"]},
    {"id": "groq", "label": "Groq", "key": "GROQ_API_KEY", "note": "Є безкоштовний тариф",
     "key_url": "https://console.groq.com/keys", "models": ["llama-3.3-70b-versatile"]},
    {"id": "custom", "label": "Своя модель банку", "key": "CUSTOM_API_KEY",
     "note": "Будь-який OpenAI-сумісний сервер: внутрішній LLM-шлюз, vLLM, Azure, LM Studio",
     "key_url": "", "models": []},
    {"id": "mock", "label": "Офлайн-режим", "key": None, "note": "Без LLM: типові питання й відтворювані атаки",
     "key_url": "", "models": ["rule-planner"]},
]


def save_env(updates: dict[str, str]) -> None:
    """Persist settings to backend/.env (keeping comments and unknown lines) and apply them now."""
    updates = {k: v.strip() for k, v in updates.items() if k in EDITABLE}
    lines = ENV_PATH.read_text(encoding="utf-8").splitlines() if ENV_PATH.exists() else []
    seen: set[str] = set()
    out: list[str] = []
    for line in lines:
        key = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
        if key in updates:
            seen.add(key)
            if updates[key]:
                out.append(f"{key}={updates[key]}")
            continue  # an empty value removes the line
        out.append(line)
    out += [f"{k}={v}" for k, v in updates.items() if k not in seen and v]
    ENV_PATH.write_text("\n".join(out).rstrip() + "\n", encoding="utf-8")
    for k, v in updates.items():
        if v:
            os.environ[k] = v
        else:
            os.environ.pop(k, None)


def mask(secret: str) -> str:
    return f"{secret[:6]}…{secret[-4:]}" if len(secret) > 12 else ("•" * len(secret))


# admin password
# Only a salted PBKDF2 hash is stored in .env, never the password itself.
import hashlib as _hashlib
import hmac as _hmac
import secrets as _secrets

_ITER = 200_000


def hash_password(password: str) -> str:
    salt = _secrets.token_hex(16)
    digest = _hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), _ITER).hex()
    return f"pbkdf2_sha256${_ITER}${salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iters, salt, digest = stored.split("$")
        got = _hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), int(iters)).hex()
        return algo == "pbkdf2_sha256" and _hmac.compare_digest(got, digest)
    except (ValueError, TypeError):
        return False
