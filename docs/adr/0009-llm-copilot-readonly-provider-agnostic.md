# ADR-0009: Read-only, provider-agnostic LLM copilot (Gemini default via OpenAI-compatible API)

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
Ops users benefit from natural-language explanations of dispatch decisions. LLMs are vulnerable to prompt injection and hallucination; free tiers and model names change frequently.

## Options
| Option | Pros | Cons |
|---|---|---|
| Agent that can take actions (reassign, suspend) | Impressive demo | Unsafe; injection via order notes could move real work |
| Text-to-SQL | Flexible | Data exfiltration risk; hard to ground |
| **Whitelisted read-only tools over PII-free views, separate read-only DB role, groundedness check, suggested actions only** | Safe, explainable, testable | Less flexible |

Provider: OpenAI SDK against any OpenAI-compatible endpoint; default Gemini free tier (`https://generativelanguage.googleapis.com/v1beta/openai/`), model id from env (copy from AI Studio; e.g. a current Flash or Flash-Lite model). Alternatives: Groq, OpenRouter, Ollama local.

## Decision
As in the bold row; budgets and per-user rate limits; full eval suite with hostile cases.

## Consequences
- Copilot can't "do" things, which is deliberate and is the interview talking point.
- Free-tier data may be used by the provider for training → only synthetic data; views exclude PII anyway.
- Model id must be re-checked when it is retired (PROGRESS env facts).
