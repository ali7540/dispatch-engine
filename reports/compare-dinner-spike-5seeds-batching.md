# SMART+batching vs SMART — scenario `dinner-spike`

Generated 2026-12-05 by `npm run compare -w @de/simulator`. Offline discrete-event simulation (docs/SIMULATOR.md).

- Scenario: Demand ×1.6 between 19:00 and 21:00; 2000 riders; 18:00 IST for 180 min, first 30 min excluded as warm-up.
- Seeds: 1, 2, 3, 4, 5 (same demand for both variants per seed — a paired comparison).
- Δ = SMART+batching − SMART, averaged over seeds; 95% CI by bootstrap over the per-seed differences.
- Invariant violations across all runs: **0**. Slowest single run: 9.5 s.

| Metric | SMART | SMART+batching | Δ | 95% CI | Verdict |
|---|---:|---:|---:|---|---|
| Delivery time p50 (min) | 39.83 | 39.87 | +0.05 | [-0.03, +0.12] | no significant difference |
| Delivery time p90 (min) | 52.89 | 53.29 | +0.39 | [+0.20, +0.59] | **worse** |
| Late or undelivered (%) | 26.84 | 26.03 | -0.82 | [-1.39, -0.10] | **better** |
| Rider wait at restaurant (s) | 203 | 207 | +3.34 | [+1.46, +5.29] | **worse** |
| Food waiting for rider (s) | 51.33 | 53.91 | +2.58 | [+0.69, +4.42] | **worse** |
| Orders ever UNASSIGNABLE | 939 | 816 | -124 | [-146, -104] | **better** |
| Offers per assigned order | 1.57 | 1.57 | -0.00 | [-0.02, +0.01] | no significant difference |
| Offer acceptance rate | 0.64 | 0.64 | +0.00 | [-0.00, +0.01] | no significant difference |
| Rider utilisation (%) | 60.21 | 59.98 | -0.23 | [-0.39, -0.12] | **better** |
| Batched deliveries (%) | 0.00 | 3.17 | +3.17 | [+2.96, +3.38] | **better** |

## Per-seed runs

| Variant | Seed | Orders | Delivered | p50 min | Late/undelivered % | Rider wait s | Food wait s | Unassignable | Run time s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| SMART | 1 | 5760 | 5370 | 40.82 | 26.32 | 221 | 42.19 | 1022 | 9.5 |
| SMART+batching | 1 | 5760 | 5508 | 41.00 | 25.87 | 225 | 44.88 | 857 | 8.7 |
| SMART | 2 | 5654 | 5249 | 40.26 | 28.30 | 203 | 54.31 | 933 | 8.6 |
| SMART+batching | 2 | 5654 | 5371 | 40.22 | 26.83 | 204 | 57.58 | 840 | 8.7 |
| SMART | 3 | 5712 | 5314 | 39.61 | 27.91 | 197 | 55.02 | 966 | 8.1 |
| SMART+batching | 3 | 5712 | 5437 | 39.67 | 26.65 | 199 | 54.37 | 832 | 7.9 |
| SMART | 4 | 5526 | 5175 | 39.04 | 26.37 | 192 | 57.03 | 973 | 8.5 |
| SMART+batching | 4 | 5526 | 5263 | 39.13 | 26.84 | 196 | 58.72 | 857 | 8.2 |
| SMART | 5 | 5535 | 5232 | 39.40 | 25.31 | 203 | 48.08 | 803 | 7.4 |
| SMART+batching | 5 | 5535 | 5373 | 39.34 | 23.94 | 210 | 53.98 | 692 | 7.0 |

## How to read this

- "Rider wait" is time a rider stands at the restaurant before the food is ready; "food wait" is time ready food waits for its rider (it goes cold).
- "Late or undelivered" counts orders delivered after the promised time plus orders never delivered, over all orders placed after warm-up — so a strategy cannot look good by dropping hard orders.
- Lower utilisation for the same deliveries means the same fleet has spare capacity (or the same service needs fewer riders).
- The simulator is a model; absolute numbers are illustrative, differences between strategies on identical demand are the point.
