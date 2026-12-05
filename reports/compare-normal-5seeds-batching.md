# SMART+batching vs SMART — scenario `normal`

Generated 2026-12-05 by `npm run compare -w @de/simulator`. Offline discrete-event simulation (docs/SIMULATOR.md).

- Scenario: Typical evening, 2,000 riders; 2000 riders; 18:00 IST for 180 min, first 30 min excluded as warm-up.
- Seeds: 1, 2, 3, 4, 5 (same demand for both variants per seed — a paired comparison).
- Δ = SMART+batching − SMART, averaged over seeds; 95% CI by bootstrap over the per-seed differences.
- Invariant violations across all runs: **0**. Slowest single run: 3.7 s.

| Metric | SMART | SMART+batching | Δ | 95% CI | Verdict |
|---|---:|---:|---:|---|---|
| Delivery time p50 (min) | 39.43 | 39.53 | +0.10 | [-0.07, +0.28] | no significant difference |
| Delivery time p90 (min) | 52.63 | 52.77 | +0.14 | [-0.16, +0.48] | no significant difference |
| Late or undelivered (%) | 20.48 | 20.96 | +0.48 | [+0.10, +0.95] | **worse** |
| Rider wait at restaurant (s) | 216 | 218 | +2.29 | [+0.03, +4.54] | **worse** |
| Food waiting for rider (s) | 34.84 | 34.87 | +0.03 | [-2.17, +2.25] | no significant difference |
| Orders ever UNASSIGNABLE | 185 | 134 | -50.40 | [-65.40, -38.20] | **better** |
| Offers per assigned order | 1.53 | 1.52 | -0.01 | [-0.01, -0.00] | **better** |
| Offer acceptance rate | 0.65 | 0.66 | +0.00 | [0.00, +0.01] | no significant difference |
| Rider utilisation (%) | 41.94 | 41.82 | -0.12 | [-0.19, -0.06] | **better** |
| Batched deliveries (%) | 0.00 | 1.22 | +1.22 | [+1.07, +1.39] | **better** |

## Per-seed runs

| Variant | Seed | Orders | Delivered | p50 min | Late/undelivered % | Rider wait s | Food wait s | Unassignable | Run time s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| SMART | 1 | 3755 | 3695 | 40.70 | 20.88 | 235 | 28.51 | 178 | 3.7 |
| SMART+batching | 1 | 3755 | 3724 | 40.56 | 20.83 | 238 | 26.53 | 140 | 3.0 |
| SMART | 2 | 3628 | 3610 | 39.84 | 21.25 | 219 | 35.91 | 131 | 2.7 |
| SMART+batching | 2 | 3628 | 3614 | 40.03 | 21.42 | 222 | 35.29 | 97 | 2.7 |
| SMART | 3 | 3715 | 3695 | 39.19 | 20.46 | 205 | 37.04 | 195 | 3.2 |
| SMART+batching | 3 | 3715 | 3709 | 39.10 | 21.05 | 211 | 33.90 | 115 | 2.6 |
| SMART | 4 | 3662 | 3613 | 38.59 | 20.43 | 208 | 35.26 | 232 | 3.0 |
| SMART+batching | 4 | 3662 | 3628 | 38.69 | 20.70 | 206 | 38.93 | 185 | 3.2 |
| SMART | 5 | 3589 | 3547 | 38.85 | 19.39 | 212 | 37.47 | 188 | 3.0 |
| SMART+batching | 5 | 3589 | 3571 | 39.28 | 20.79 | 214 | 39.71 | 135 | 2.8 |

## How to read this

- "Rider wait" is time a rider stands at the restaurant before the food is ready; "food wait" is time ready food waits for its rider (it goes cold).
- "Late or undelivered" counts orders delivered after the promised time plus orders never delivered, over all orders placed after warm-up — so a strategy cannot look good by dropping hard orders.
- Lower utilisation for the same deliveries means the same fleet has spare capacity (or the same service needs fewer riders).
- The simulator is a model; absolute numbers are illustrative, differences between strategies on identical demand are the point.
