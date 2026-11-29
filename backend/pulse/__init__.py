"""Pulse — an AI agent for personal finance analytics.

The package is split into small layers that can be tested in isolation:

* ``db`` / ``categories`` / ``demo_data`` / ``monobank`` — data in.
* ``analytics`` — deterministic, classical algorithms (no LLM involved).
* ``llm`` — thin, dependency-free HTTP clients for several model providers.
* ``agent`` — tool-using agent loop with a sandboxed SQL tool and a
  layered prompt-injection defense.
* ``service`` — framework-agnostic application service used by the HTTP API.
"""

__version__ = "0.1.0"
