# ML pipeline (ETA + demand forecast)

Service: `services/ml` (Python 3.12, FastAPI). Rules: `.claude/rules/ai-safety.md`. Targets: `EVAL.md §3`.

## 1. Honest framing
All training data comes from the simulator (`SIMULATOR.md`), which has known speed and demand patterns plus noise. The models learn those patterns. That's still worth showing, because the pipeline, the baselines, time-based validation, serving with fallbacks and online monitoring are the real skills. README and EVAL.md must say "synthetic data".

## 2. Data export
`make ml-export` → `training/export.py` reads (dev DB, read-only connection) and writes Parquet to `services/ml/data/` (git-ignored):
- `pickup_legs.parquet`: one row per assigned order: `order_id, rider_id, from_lat, from_lng (rider position at assignment), to_lat, to_lng (restaurant), assigned_at, at_pickup_at, actual_sec, zone_id, hour, dow, rider_speed_7d, haversine_m`
- `zone_demand.parquet`: orders per `pickup_zone_id` per 15-min bucket (zero-filled), with `hour, dow, is_weekend`, scenario tags.

Data volume target: ≥ 14 simulated days (offline compare mode can generate this in minutes, `make sim-history DAYS=14`).

## 3. ETA model (FR-ML-1)
- **Target:** `actual_sec` rider → restaurant.
- **Features:** `haversine_m, log_haversine, hour (cyclical sin/cos), dow, is_weekend, zone_id (category), rider_speed_7d, zone_hour_median_speed`. No feature from after `assigned_at`.
- **Baseline:** heuristic `haversine × 1.35 / zone_hour_median_speed` (same as the Node fallback; implemented identically in both languages, with a shared fixture test so they agree).
- **Model:** scikit-learn `HistGradientBoostingRegressor` (LightGBM needs the `libomp` system library, not installed on the build machine; PROGRESS 2026-12-06). Same algorithm family (histogram gradient boosting).
- **Split:** by time: train days 1..N−3, validation N−2, test last 2 days. Hyper-parameters tuned on validation only.
- **Metrics:** MAE (s), p90 absolute error, MAPE on legs > 120 s. Report baseline vs model on the **test** set.
- **Artifact:** `models/eta/<version>/model.txt` + `meta.json {version, trained_at, data_range, features, metrics}`.

## 4. Demand forecast (FR-ML-2)
- **Target:** orders per zone per 15-min bucket, horizon 1–4 buckets ahead.
- **Features:** `hour, dow, is_weekend, zone_id, lag_1, lag_2, lag_4, lag_96 (same time yesterday), rolling_mean_4, rolling_mean_96`.
- **Baseline:** seasonal naive (same bucket yesterday; if missing, same bucket last week).
- **Model:** `HistGradientBoostingRegressor` (one global model, zone as a category), recursive multi-step for the 4-bucket horizon.
- **Metrics:** WAPE (sum|err| / sum actual), MAE per bucket; by horizon.
- **Serving:** worker job `ml-refresh` every 5 min calls `/predict/demand` with recent counts and stores rows in `demand_forecasts`.

## 5. Serving API (internal, not public)
| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/health` | — | `{status, models:{eta:{version}, demand:{version}}}` |
| POST | `/predict/eta` | `{items:[{fromLat,fromLng,toLat,toLng,hour,dow,zoneId,riderSpeed7d}] ≤ 100}` | `{modelVersion, seconds:[int]}` |
| POST | `/predict/demand` | `{asOf, history:[{zoneId, bucketStart, orders}] (last 2 days), horizon ≤ 4}` | `{modelVersion, forecasts:[{zoneId, bucketStart, predicted}]}` |
Auth: shared secret header `X-ML-Token` (`ML_SERVICE_TOKEN`). p95 ≤ 50 ms for 50 items on a laptop.

## 6. Node integration
- `MlClient` interface: `predictEta(items): Promise<{seconds, modelVersion}>`, `predictDemand(...)`.
- `HttpMlClient`: 150 ms timeout, circuit breaker (5 failures in 30 s → open for 30 s), metric `ml_call_duration_seconds{endpoint,outcome}` and `ml_fallback_total`.
- Fallback → heuristic with `modelVersion: "heuristic"`.
- Feature flag `ML_ETA_ENABLED`; enable only after the EVAL target passes (👤 confirm).
- Online monitoring: `eta_predictions.actual_sec` filled at AT_PICKUP; ops analytics shows rolling MAE by model version.

## 7. Commands
`make dev-ml` (service on :8001 from the venv) · `make ml-export` · `make ml-train-eta` · `make ml-train-demand` · `make ml-eval` (writes `evals/ml/results.md`) · `make test-ml` (pytest: feature functions, no-leakage test, API contract tests, baseline parity test).
