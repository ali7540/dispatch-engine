# ML eval results (append-only)

Data is **synthetic** (simulator). Each entry: date, git commit, data range (simulated days), seed, model version, metrics vs baseline, verdict vs EVAL.md §3 target.

## ETA (pickup leg)
| Date | Commit | Data (days, rows) | Seed | Model | Baseline MAE s | Model MAE s | Δ % | Baseline p90 | Model p90 | Target met? |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-05 | a44ef82 | 14 days (2026-12-01…2026-12-14); test 2026-12-13, 2026-12-14; 166214 rows | 7 | eta-hgb-202612051838 | 120.9 | 57.0 | -52.9 | 278.0 | 124.4 | **Yes** (clear: 59.5→47.6 s; rain: 197.0→68.7 s) |

## Demand (zone × 15 min)
| Date | Commit | Data | Seed | Model | Horizon | Baseline WAPE | Model WAPE | Δ % | Target met? |
|---|---|---|---|---|---|---|---|---|---|
| 2026-12-05 | 4e3d710 | 14 days; test 2026-12-13, 2026-12-14 | 11 | demand-hgb-202612052006 | h1 | 41.83 | 18.5 | -55.8 | **Yes** |
| 2026-12-05 | 4e3d710 | 14 days; test 2026-12-13, 2026-12-14 | 11 | demand-hgb-202612052006 | h2 | 41.97 | 19.16 | -54.3 | — |
| 2026-12-05 | 4e3d710 | 14 days; test 2026-12-13, 2026-12-14 | 11 | demand-hgb-202612052006 | h3 | 41.94 | 19.6 | -53.3 | — |
| 2026-12-05 | 4e3d710 | 14 days; test 2026-12-13, 2026-12-14 | 11 | demand-hgb-202612052006 | h4 | 41.92 | 19.95 | -52.4 | **Yes** |

## Online ETA MAE (from eta_predictions, after enabling)
| Period | Model version | n | MAE s |
|---|---|---|---|
| | | | |
