# SMART vs NEAREST — scenario `rider-shortage`

Generated 2026-12-05 by `npm run compare -w @de/simulator`. Offline discrete-event simulation (docs/SIMULATOR.md).

- Scenario: 40% fewer riders (1,200); 1200 riders; 18:00 IST for 180 min, first 30 min excluded as warm-up.
- Seeds: 1, 2, 3, 4, 5 (same demand for both variants per seed — a paired comparison).
- Δ = SMART − NEAREST, averaged over seeds; 95% CI by bootstrap over the per-seed differences.
- Invariant violations across all runs: **0**. Slowest single run: 5.8 s.

| Metric | NEAREST | SMART | Δ | 95% CI | Verdict |
|---|---:|---:|---:|---|---|
| Delivery time p50 (min) | 39.33 | 40.19 | +0.86 | [+0.79, +0.96] | **worse** |
| Delivery time p90 (min) | 52.63 | 53.66 | +1.03 | [+0.86, +1.20] | **worse** |
| Late or undelivered (%) | 28.11 | 28.33 | +0.22 | [-0.77, +1.05] | no significant difference |
| Rider wait at restaurant (s) | 524 | 186 | -338 | [-353, -321] | **better** |
| Food waiting for rider (s) | 47.27 | 84.48 | +37.22 | [+34.74, +39.69] | **worse** |
| Orders ever UNASSIGNABLE | 874 | 566 | -308 | [-386, -237] | **better** |
| Offers per assigned order | 1.77 | 1.77 | +0.00 | [-0.02, +0.03] | no significant difference |
| Offer acceptance rate | 0.57 | 0.57 | 0.00 | [-0.01, +0.01] | no significant difference |
| Rider utilisation (%) | 73.89 | 68.59 | -5.29 | [-5.64, -5.00] | **better** |
| Batched deliveries (%) | 0.00 | 0.00 | 0.00 | [0.00, 0.00] | no significant difference |

## Per-seed runs

| Variant | Seed | Orders | Delivered | p50 min | Late/undelivered % | Rider wait s | Food wait s | Unassignable | Run time s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| NEAREST | 1 | 3755 | 3343 | 40.33 | 28.95 | 559 | 40.15 | 1080 | 5.8 |
| SMART | 1 | 3755 | 3571 | 41.13 | 27.46 | 198 | 74.65 | 627 | 3.6 |
| NEAREST | 2 | 3628 | 3293 | 39.67 | 29.38 | 529 | 50.31 | 854 | 4.2 |
| SMART | 2 | 3628 | 3464 | 40.72 | 28.91 | 184 | 91.31 | 542 | 3.0 |
| NEAREST | 3 | 3715 | 3429 | 39.24 | 27.94 | 508 | 49.22 | 846 | 4.1 |
| SMART | 3 | 3715 | 3579 | 40.09 | 29.02 | 185 | 83.54 | 520 | 3.0 |
| NEAREST | 4 | 3662 | 3326 | 38.71 | 29.00 | 489 | 56.96 | 903 | 4.7 |
| SMART | 4 | 3662 | 3480 | 39.45 | 29.85 | 178 | 93.03 | 657 | 3.9 |
| NEAREST | 5 | 3589 | 3332 | 38.70 | 25.27 | 533 | 39.69 | 686 | 4.3 |
| SMART | 5 | 3589 | 3442 | 39.56 | 26.41 | 184 | 79.89 | 482 | 3.0 |

## How to read this

- "Rider wait" is time a rider stands at the restaurant before the food is ready; "food wait" is time ready food waits for its rider (it goes cold).
- "Late or undelivered" counts orders delivered after the promised time plus orders never delivered, over all orders placed after warm-up — so a strategy cannot look good by dropping hard orders.
- Lower utilisation for the same deliveries means the same fleet has spare capacity (or the same service needs fewer riders).
- The simulator is a model; absolute numbers are illustrative, differences between strategies on identical demand are the point.
