"""Provider-agnostic LLM clients with tool calling, over plain HTTP (urllib only).

The agent speaks one neutral message format; each adapter translates it to and
from a vendor API. Supported: Google Gemini, OpenAI-compatible APIs (OpenAI,
Groq, LM Studio, ...), Anthropic Claude and local Ollama. ``mock`` is an offline
rule-based planner (see ``mock_llm.py``) used for tests, evals in CI and demos
without an API key.

Neutral messages:
    {"role": "user", "content": str}
    {"role": "assistant", "content": str | None, "tool_calls": [ToolCall], "raw": Any}
    {"role": "tool", "tool_call_id": str, "name": str, "content": str}
"""

from __future__ import annotations

from .i18n import L
import json
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from typing import Any

from .config import Settings


class LLMError(RuntimeError):
    pass


@dataclass
class ToolCall:
    id: str
    name: str
    args: dict


@dataclass
class Turn:
    text: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    raw: Any = None  # provider-native assistant content, replayed verbatim
    usage: dict = field(default_factory=dict)


@dataclass
class ToolSpec:
    name: str
    description: str
    parameters: dict  # JSON schema (object)


def tokens(usage: dict) -> tuple[int, int]:
    """(input, output) tokens from any provider's usage block."""
    if not usage:
        return 0, 0
    i = usage.get("input_tokens") or usage.get("prompt_tokens") or usage.get("promptTokenCount") or 0
    o = (usage.get("output_tokens") or usage.get("completion_tokens") or
         (usage.get("candidatesTokenCount", 0) + usage.get("thoughtsTokenCount", 0)))
    return int(i), int(o or 0)


class LLM:
    provider = "base"

    def __init__(self, model: str):
        self.model = model

    def complete(self, system: str, messages: list[dict], tools: list[ToolSpec]) -> Turn:
        raise NotImplementedError

    @property
    def label(self) -> str:
        return f"{self.provider}:{self.model}"


def _post(url: str, payload: dict, headers: dict, timeout: float = 45.0, retries: int = 1) -> dict:
    data = json.dumps(payload).encode("utf-8")
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, data=data, method="POST",
                                     headers={"Content-Type": "application/json", **headers})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")
            if e.code in (429, 500, 502, 503, 529) and attempt < retries:
                time.sleep(4 * (attempt + 1) ** 2)
                continue
            if e.code == 429:
                raise LLMError(L("Перевищено ліміт запитів до моделі (429). Зачекайте хвилину — "
                                 "у безкоштовних тарифів є обмеження на кількість запитів.",
                                 "Model request limit exceeded (429). Wait a minute — free tiers limit the number of requests.")) from e
            if e.code in (401, 403) or (e.code == 400 and "API_KEY" in body.upper()):
                raise LLMError(L(f"Провайдер відхилив API-ключ ({e.code}). Перевірте ключ у Налаштуваннях.",
                                 f"The provider rejected the API key ({e.code}). Check the key in Settings.")) from e
            raise LLMError(f"LLM API {e.code}: {body[:400]}") from e
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt < retries and not isinstance(e, TimeoutError):
                time.sleep(2)
                continue
            reason = getattr(e, "reason", e)
            raise LLMError(L(f"Немає з'єднання з моделлю ({reason}). Перевірте інтернет / VPN / проксі.",
                             f"No connection to the model ({reason}). Check your internet / VPN / proxy.")) from e
    raise LLMError("unreachable")


def _new_id() -> str:
    return "call_" + uuid.uuid4().hex[:12]


# Google Gemini

class GeminiLLM(LLM):
    provider = "gemini"
    BASE = "https://generativelanguage.googleapis.com/v1beta"

    def __init__(self, model: str, api_key: str):
        super().__init__(model)
        if not api_key:
            raise LLMError("GEMINI_API_KEY не задано.")
        self.api_key = api_key
        self.thinking = True

    def _contents(self, messages: list[dict]) -> list[dict]:
        out: list[dict] = []
        for m in messages:
            if m["role"] == "user":
                out.append({"role": "user", "parts": [{"text": m["content"]}]})
            elif m["role"] == "assistant":
                if m.get("raw") and isinstance(m["raw"], dict) and m["raw"].get("_gemini"):
                    out.append(m["raw"]["content"])  # keeps thought signatures intact
                else:
                    parts = []
                    if m.get("content"):
                        parts.append({"text": m["content"]})
                    for tc in m.get("tool_calls", []):
                        parts.append({"functionCall": {"name": tc.name, "args": tc.args}})
                    out.append({"role": "model", "parts": parts or [{"text": ""}]})
            elif m["role"] == "tool":
                try:
                    payload = json.loads(m["content"])
                except ValueError:
                    payload = m["content"]
                part = {"functionResponse": {"name": m["name"], "response": {"result": payload}}}
                if out and out[-1]["role"] == "user" and "functionResponse" in out[-1]["parts"][0]:
                    out[-1]["parts"].append(part)
                else:
                    out.append({"role": "user", "parts": [part]})
        return out

    def complete(self, system: str, messages: list[dict], tools: list[ToolSpec]) -> Turn:
        gen: dict = {"temperature": 0.2}
        if self.thinking:
            # Agent steps need speed more than deep reasoning: keep thinking short.
            gen["thinkingConfig"] = {"thinkingLevel": "low"}
        payload: dict = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": self._contents(messages),
            "generationConfig": gen,
        }
        if tools:
            decls = []
            for t in tools:  # Gemini rejects OBJECT schemas with empty `properties`
                d = {"name": t.name, "description": t.description}
                if t.parameters.get("properties"):
                    d["parameters"] = t.parameters
                decls.append(d)
            payload["tools"] = [{"functionDeclarations": decls}]
        url = f"{self.BASE}/models/{self.model}:generateContent"
        try:
            data = _post(url, payload, {"x-goog-api-key": self.api_key})
        except LLMError as e:
            if self.thinking and "400" in str(e) and "thinking" in str(e).lower():
                self.thinking = False  # model without thinkingLevel support: retry plainly
                payload["generationConfig"].pop("thinkingConfig", None)
                data = _post(url, payload, {"x-goog-api-key": self.api_key})
            else:
                raise
        cands = data.get("candidates") or []
        if not cands:
            reason = (data.get("promptFeedback") or {}).get("blockReason", "unknown")
            raise LLMError(f"Gemini не повернув відповідь (blockReason={reason}).")
        content = cands[0].get("content") or {"role": "model", "parts": []}
        content.setdefault("role", "model")
        turn = Turn(raw={"_gemini": True, "content": content}, usage=data.get("usageMetadata", {}))
        texts = []
        for p in content.get("parts", []):
            if "functionCall" in p:
                fc = p["functionCall"]
                turn.tool_calls.append(ToolCall(fc.get("id") or _new_id(), fc["name"], fc.get("args") or {}))
            elif "text" in p and not p.get("thought"):
                texts.append(p["text"])
        turn.text = "".join(texts).strip()
        return turn


# OpenAI-compatible (OpenAI, Groq, LM Studio, vLLM, ...)

def _openai_tools(tools: list[ToolSpec]) -> list[dict]:
    return [{"type": "function", "function": {"name": t.name, "description": t.description,
                                              "parameters": t.parameters}} for t in tools]


def _openai_messages(system: str, messages: list[dict], args_as_string: bool = True) -> list[dict]:
    out: list[dict] = [{"role": "system", "content": system}]
    for m in messages:
        if m["role"] == "user":
            out.append({"role": "user", "content": m["content"]})
        elif m["role"] == "assistant":
            msg: dict = {"role": "assistant", "content": m.get("content") or ""}
            if m.get("tool_calls"):
                msg["tool_calls"] = [{
                    "id": tc.id, "type": "function",
                    "function": {"name": tc.name,
                                 "arguments": json.dumps(tc.args, ensure_ascii=False) if args_as_string else tc.args},
                } for tc in m["tool_calls"]]
            out.append(msg)
        elif m["role"] == "tool":
            out.append({"role": "tool", "tool_call_id": m["tool_call_id"], "name": m["name"],
                        "content": m["content"]})
    return out


def _parse_args(a: Any) -> dict:
    if isinstance(a, dict):
        return a
    try:
        return json.loads(a or "{}")
    except ValueError:
        return {"_raw": a}


class OpenAICompatLLM(LLM):
    provider = "openai"

    def __init__(self, model: str, api_key: str, base_url: str, provider: str = "openai"):
        super().__init__(model)
        if not api_key and provider != "custom":
            raise LLMError(f"API-ключ для {provider} не задано.")
        if not base_url:
            raise LLMError(L("Не задано адресу сервера моделі (CUSTOM_BASE_URL).", "The model server address is not set (CUSTOM_BASE_URL)."))
        if not model:
            raise LLMError(L("Не задано назву моделі.", "The model name is not set."))
        self.api_key, self.base_url, self.provider = api_key, base_url.rstrip("/"), provider

    def complete(self, system: str, messages: list[dict], tools: list[ToolSpec]) -> Turn:
        payload: dict = {"model": self.model, "messages": _openai_messages(system, messages),
                         "temperature": 0.2}
        if tools:
            payload["tools"] = _openai_tools(tools)
        data = _post(f"{self.base_url}/chat/completions", payload,
                     {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {})
        msg = data["choices"][0]["message"]
        return Turn(
            text=(msg.get("content") or "").strip(),
            tool_calls=[ToolCall(tc["id"], tc["function"]["name"], _parse_args(tc["function"]["arguments"]))
                        for tc in msg.get("tool_calls") or []],
            usage=data.get("usage", {}),
        )


# Anthropic Claude

class AnthropicLLM(LLM):
    provider = "anthropic"

    def __init__(self, model: str, api_key: str):
        super().__init__(model)
        if not api_key:
            raise LLMError("ANTHROPIC_API_KEY не задано.")
        self.api_key = api_key

    def _messages(self, messages: list[dict]) -> list[dict]:
        out: list[dict] = []
        for m in messages:
            if m["role"] == "user":
                out.append({"role": "user", "content": m["content"]})
            elif m["role"] == "assistant":
                if m.get("raw") and isinstance(m["raw"], list):
                    out.append({"role": "assistant", "content": m["raw"]})
                else:
                    blocks: list[dict] = []
                    if m.get("content"):
                        blocks.append({"type": "text", "text": m["content"]})
                    for tc in m.get("tool_calls", []):
                        blocks.append({"type": "tool_use", "id": tc.id, "name": tc.name, "input": tc.args})
                    out.append({"role": "assistant", "content": blocks})
            elif m["role"] == "tool":
                block = {"type": "tool_result", "tool_use_id": m["tool_call_id"], "content": m["content"]}
                if out and out[-1]["role"] == "user" and isinstance(out[-1]["content"], list):
                    out[-1]["content"].append(block)
                else:
                    out.append({"role": "user", "content": [block]})
        return out

    def complete(self, system: str, messages: list[dict], tools: list[ToolSpec]) -> Turn:
        # Newer Claude models reject sampling parameters such as `temperature`.
        payload: dict = {"model": self.model, "max_tokens": 2048, "system": system,
                         "messages": self._messages(messages)}
        if tools:
            payload["tools"] = [{"name": t.name, "description": t.description,
                                 "input_schema": t.parameters} for t in tools]
        data = _post("https://api.anthropic.com/v1/messages", payload,
                     {"x-api-key": self.api_key, "anthropic-version": "2023-06-01"})
        blocks = data.get("content", [])
        return Turn(
            text="".join(b.get("text", "") for b in blocks if b["type"] == "text").strip(),
            tool_calls=[ToolCall(b["id"], b["name"], b.get("input") or {})
                        for b in blocks if b["type"] == "tool_use"],
            raw=blocks,
            usage=data.get("usage", {}),
        )


# Ollama (local models)

class OllamaLLM(LLM):
    provider = "ollama"

    def __init__(self, model: str, url: str):
        super().__init__(model)
        self.url = url.rstrip("/")

    def complete(self, system: str, messages: list[dict], tools: list[ToolSpec]) -> Turn:
        msgs = _openai_messages(system, messages, args_as_string=False)
        for m in msgs:  # Ollama wants tool messages without ids
            m.pop("tool_call_id", None)
        payload: dict = {"model": self.model, "messages": msgs, "stream": False,
                         "options": {"temperature": 0.2}}
        if tools:
            payload["tools"] = _openai_tools(tools)
        data = _post(f"{self.url}/api/chat", payload, {}, timeout=300)
        msg = data.get("message", {})
        return Turn(
            text=(msg.get("content") or "").strip(),
            tool_calls=[ToolCall(_new_id(), tc["function"]["name"], _parse_args(tc["function"].get("arguments")))
                        for tc in msg.get("tool_calls") or []],
            usage={"input_tokens": data.get("prompt_eval_count", 0), "output_tokens": data.get("eval_count", 0)},
        )



def make_llm(settings: Settings, provider: str | None = None, naive: bool = False) -> LLM:
    provider = (provider or settings.resolved_provider()).lower()
    model = settings.model if (settings.model and provider == settings.resolved_provider()) else ""
    from .config import DEFAULT_MODELS

    model = model or DEFAULT_MODELS.get(provider, "")
    if provider == "mock":
        from .mock_llm import MockLLM

        return MockLLM(naive=naive)
    if provider == "gemini":
        return GeminiLLM(model, settings.gemini_api_key)
    if provider == "openai":
        return OpenAICompatLLM(model, settings.openai_api_key, settings.openai_base_url, "openai")
    if provider == "groq":
        return OpenAICompatLLM(model, settings.groq_api_key, "https://api.groq.com/openai/v1", "groq")
    if provider == "anthropic":
        return AnthropicLLM(model, settings.anthropic_api_key)
    if provider == "ollama":
        return OllamaLLM(model, settings.ollama_url)
    if provider == "custom":
        return OpenAICompatLLM(model, settings.custom_api_key, settings.custom_base_url, "custom")
    raise LLMError(f"Невідомий провайдер: {provider}")


# "Just paste a key": recognise the provider from the key itself, probe if unsure.

def guess_providers(api_key: str, base_url: str = "") -> list[str]:
    k = api_key.strip()
    if base_url:
        return ["custom"]
    if k.startswith("sk-ant-"):
        return ["anthropic"]
    if k.startswith("AIza"):
        return ["gemini"]
    if k.startswith("gsk_"):
        return ["groq"]
    if k.startswith(("sk-proj-", "sk-")):
        return ["openai"]
    return ["gemini", "anthropic", "openai", "groq"]  # unknown format: try each


KEY_ENV = {"gemini": "GEMINI_API_KEY", "anthropic": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY",
           "groq": "GROQ_API_KEY", "custom": "CUSTOM_API_KEY"}


def probe(provider: str, api_key: str, model: str = "", base_url: str = "") -> tuple[bool, str, str, int]:
    """Returns (ok, model, message, ms). One tiny request, short timeout."""
    from .config import DEFAULT_MODELS

    t = time.time()
    model = model or DEFAULT_MODELS.get(provider, "")
    try:
        if provider == "gemini":
            llm: LLM = GeminiLLM(model, api_key)
        elif provider == "anthropic":
            llm = AnthropicLLM(model, api_key)
        elif provider == "groq":
            llm = OpenAICompatLLM(model, api_key, "https://api.groq.com/openai/v1", "groq")
        elif provider == "openai":
            llm = OpenAICompatLLM(model, api_key, "https://api.openai.com/v1", "openai")
        else:
            llm = OpenAICompatLLM(model, api_key, base_url, "custom")
        turn = llm.complete("Відповідай одним коротким реченням українською.",
                            [{"role": "user", "content": "Привітайся."}], [])
        return True, model, turn.text[:200], round((time.time() - t) * 1000)
    except LLMError as e:
        return False, model, str(e), round((time.time() - t) * 1000)
