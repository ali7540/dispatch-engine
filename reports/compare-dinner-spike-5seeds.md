# SMART vs NEAREST — scenario `dinner-spike`

Generated 2026-12-05 by `npm run compare -w @de/simulator`. Offline discrete-event simulation (docs/SIMULATOR.md).

- Scenario: Demand ×1.6 between 19:00 and 21:00; 2000 riders; 18:00 IST for 180 min, first 30 min excluded as warm-up.
- Seeds: 1, 2, 3, 4, 5 (same demand for both variants per seed — a paired comparison).
- Δ = SMART − NEAREST, averaged over seeds; 95% CI by bootstrap over the per-seed differences.
- Invariant violations across all runs: **0**. Slowest single run: 17.1 s.

| Metric | NEAREST | SMART | Δ | 95% CI | Verdict |
|---|---:|---:|---:|---|---|
| Delivery time p50 (min) | 39.18 | 39.83 | +0.65 | [+0.52, +0.78] | **worse** |
| Delivery time p90 (min) | 52.36 | 52.89 | +0.53 | [+0.35, +0.73] | **worse** |
| Late or undelivered (%) | 28.74 | 26.84 | -1.90 | [-2.85, -0.98] | **better** |
| Rider wait at restaurant (s) | 584 | 203 | -380 | [-393, -368] | **better** |
| Food waiting for rider (s) | 24.19 | 51.33 | +27.14 | [+25.17, +29.67] | **worse** |
| Orders ever UNASSIGNABLE | 1443 | 939 | -504 | [-562, -461] | **better** |
| Offers per assigned order | 1.55 | 1.57 | +0.02 | [+0.01, +0.04] | **worse** |
| Offer acceptance rate | 0.65 | 0.64 | -0.01 | [-0.02, -0.00] | **worse** |
| Rider utilisation (%) | 64.60 | 60.21 | -4.39 | [-4.76, -4.03] | **better** |
| Batched deliveries (%) | 0.00 | 0.00 | 0.00 | [0.00, 0.00] | no significant difference |

## Per-seed runs

| Variant | Seed | Orders | Delivered | p50 min | Late/undelivered % | Rider wait s | Food wait s | Unassignable | Run time s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| NEAREST | 1 | 5760 | 4968 | 40.03 | 29.79 | 620 | 18.10 | 1640 | 17.1 |
| SMART | 1 | 5760 | 5370 | 40.82 | 26.32 | 221 | 42.19 | 1022 | 10.8 |
| NEAREST | 2 | 5654 | 4961 | 39.46 | 29.34 | 598 | 22.36 | 1436 | 11.7 |
| SMART | 2 | 5654 | 5249 | 40.26 | 28.30 | 203 | 54.31 | 933 | 9.1 |
| NEAREST | 3 | 5712 | 5077 | 39.13 | 28.50 | 566 | 27.85 | 1417 | 12.0 |
| SMART | 3 | 5712 | 5314 | 39.61 | 27.91 | 197 | 55.02 | 966 | 8.1 |
| NEAREST | 4 | 5526 | 4892 | 38.56 | 29.15 | 553 | 29.80 | 1425 | 11.8 |
| SMART | 4 | 5526 | 5175 | 39.04 | 26.37 | 192 | 57.03 | 973 | 8.3 |
| NEAREST | 5 | 5535 | 4962 | 38.70 | 26.94 | 581 | 22.83 | 1299 | 11.3 |
| SMART | 5 | 5535 | 5232 | 39.40 | 25.31 | 203 | 48.08 | 803 | 8.3 |

## How to read this

- "Rider wait" is time a rider stands at the restaurant before the food is ready; "food wait" is time ready food waits for its rider (it goes cold).
- "Late or undelivered" counts orders delivered after the promised time plus orders never delivered, over all orders placed after warm-up — so a strategy cannot look good by dropping hard orders.
- Lower utilisation for the same deliveries means the same fleet has spare capacity (or the same service needs fewer riders).
- The simulator is a model; absolute numbers are illustrative, differences between strategies on identical demand are the point.
