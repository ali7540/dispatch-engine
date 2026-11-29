# ADR-0008: Separate Python ML service; every model must beat a baseline

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
Want practical ML (ETA, demand) without risking dispatch reliability. Python has the best tooling; the server is Node.

## Options
| Option | Pros | Cons |
|---|---|---|
| ML in Node (onnxruntime / js libs) | One language | Weaker training ecosystem |
| **Python FastAPI service, Node client with timeout + circuit breaker + heuristic fallback** | Best tooling; clear boundary | Extra service |
| LLM for ETA | Trendy | Wrong tool, slow, costly |

## Decision
`services/ml` (FastAPI, LightGBM/scikit-learn), batch predictions, 150 ms timeout, heuristic fallback, feature flag, versioned artifacts; baselines implemented identically in Python and TS.

## Consequences
- Dispatch works with ML down (tested).
- Models enabled only after passing EVAL.md targets (👤 confirms).
- Synthetic data caveat stated everywhere.
