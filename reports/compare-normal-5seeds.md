# SMART vs NEAREST — scenario `normal`

Generated 2026-12-05 by `npm run compare -w @de/simulator`. Offline discrete-event simulation (docs/SIMULATOR.md).

- Scenario: Typical evening, 2,000 riders; 2000 riders; 18:00 IST for 180 min, first 30 min excluded as warm-up.
- Seeds: 1, 2, 3, 4, 5 (same demand for both variants per seed — a paired comparison).
- Δ = SMART − NEAREST, averaged over seeds; 95% CI by bootstrap over the per-seed differences.
- Invariant violations across all runs: **0**. Slowest single run: 4.9 s.

| Metric | NEAREST | SMART | Δ | 95% CI | Verdict |
|---|---:|---:|---:|---|---|
| Delivery time p50 (min) | 39.01 | 39.43 | +0.43 | [+0.25, +0.60] | **worse** |
| Delivery time p90 (min) | 52.24 | 52.63 | +0.39 | [+0.14, +0.68] | **worse** |
| Late or undelivered (%) | 20.73 | 20.48 | -0.25 | [-1.00, +0.35] | no significant difference |
| Rider wait at restaurant (s) | 666 | 216 | -450 | [-472, -428] | **better** |
| Food waiting for rider (s) | 14.43 | 34.84 | +20.40 | [+16.49, +24.52] | **worse** |
| Orders ever UNASSIGNABLE | 373 | 185 | -188 | [-231, -146] | **better** |
| Offers per assigned order | 1.48 | 1.53 | +0.05 | [+0.04, +0.07] | **worse** |
| Offer acceptance rate | 0.68 | 0.65 | -0.03 | [-0.03, -0.02] | **worse** |
| Rider utilisation (%) | 46.86 | 41.94 | -4.92 | [-5.44, -4.53] | **better** |
| Batched deliveries (%) | 0.00 | 0.00 | 0.00 | [0.00, 0.00] | no significant difference |

## Per-seed runs

| Variant | Seed | Orders | Delivered | p50 min | Late/undelivered % | Rider wait s | Food wait s | Unassignable | Run time s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| NEAREST | 1 | 3755 | 3598 | 40.28 | 22.45 | 725 | 10.62 | 426 | 4.8 |
| SMART | 1 | 3755 | 3695 | 40.70 | 20.88 | 235 | 28.51 | 178 | 3.3 |
| NEAREST | 2 | 3628 | 3511 | 39.21 | 20.92 | 678 | 10.58 | 368 | 4.3 |
| SMART | 2 | 3628 | 3610 | 39.84 | 21.25 | 219 | 35.91 | 131 | 2.8 |
| NEAREST | 3 | 3715 | 3625 | 38.96 | 20.27 | 637 | 19.35 | 334 | 4.4 |
| SMART | 3 | 3715 | 3695 | 39.19 | 20.46 | 205 | 37.04 | 195 | 4.0 |
| NEAREST | 4 | 3662 | 3527 | 37.93 | 21.05 | 620 | 20.67 | 416 | 4.9 |
| SMART | 4 | 3662 | 3613 | 38.59 | 20.43 | 208 | 35.26 | 232 | 4.0 |
| NEAREST | 5 | 3589 | 3481 | 38.66 | 18.95 | 670 | 10.95 | 319 | 4.2 |
| SMART | 5 | 3589 | 3547 | 38.85 | 19.39 | 212 | 37.47 | 188 | 3.6 |

## How to read this

- "Rider wait" is time a rider stands at the restaurant before the food is ready; "food wait" is time ready food waits for its rider (it goes cold).
- "Late or undelivered" counts orders delivered after the promised time plus orders never delivered, over all orders placed after warm-up — so a strategy cannot look good by dropping hard orders.
- Lower utilisation for the same deliveries means the same fleet has spare capacity (or the same service needs fewer riders).
- The simulator is a model; absolute numbers are illustrative, differences between strategies on identical demand are the point.
