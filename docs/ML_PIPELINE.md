# ML pipeline (ETA + demand forecast)

Service: `services/ml` (Python 3.12, FastAPI). Rules: `.claude/rules/ai-safety.md`. Targets: `EVAL.md §3`.

## 1. Honest framing
All training data comes from the simulator (`SIMULATOR.md`), which has known speed and demand patterns plus noise. The models learn those patterns. That's still worth showing, because the pipeline, the baselines, time-based validation, serving with fallbacks and online monitoring are the real skills. README and EVAL.md must say "synthetic data".

## 2. Data
- `make sim-history DAYS=14` (simulator `full-day` scenario, 10:00–23:00, same 2,000-rider fleet every day, weekends ×1.25 demand, every 5th day rain) writes `services/ml/data/` (git-ignored):
  - `pickup_legs.csv`: one clean rider→restaurant leg per row: `order_id, rider_id, zone_id, from_lat, from_lng, to_lat, to_lng, assigned_at, at_pickup_at, actual_sec, weather` (`weather` is for analysis only, never a feature).
  - `zone_demand.csv`: orders per pickup zone per 15-min bucket, zero-filled over service hours.
  CSV, not Parquet: the simulator is TypeScript and stays dependency-free; pandas reads both.
- `make ml-export` reads the **dev** DB in a read-only transaction and writes `live_zone_demand.csv` + `live_eta_legs.csv` (finished `eta_predictions`). Live legs store the trip distance, not the rider's start point, so the ETA model trains on simulator history; live legs are for monitoring and a future distance-based retrain.

## 3. ETA model (FR-ML-1)
- **Target:** `actual_sec` rider → restaurant.
- **Features** (`app/eta_features.py`, shared by training and serving): `log_haversine, hour_sin/cos, dow, is_weekend, is_peak, zone (category), rider_speed_7d, rider_speed_ratio, city_speed_ratio_60m`.
  - `rider_speed_7d`: ratio of sums (road m / s) over the rider's legs that **ended** in the 7 days before assignment.
  - `city_speed_ratio_60m`: same over **all** legs that ended in the 60 min before assignment, divided by the hour's normal speed ("conditions now": rain, traffic).
  - Both use strict as-of joins (`at_pickup_at < assigned_at`); `tests/test_features.py` proves no leakage. In production the Node side computes both from `eta_predictions` (migration 0005).
- **Target:** `log(actual / baseline)` — the model learns a multiplicative correction of the heuristic (loss: absolute error).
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
- **Features** (`app/demand_features.py`, shared): `hour_sin/cos, dow, is_weekend, zone, lag_1, lag_2, lag_4, lag_96, lag_672, rolling_mean_4, rolling_mean_96`. Recursive forecast (`app/demand_model.py`): the current, incomplete bucket is predicted first and fed back, then the 4 horizon buckets; never reads a bucket at or after `asOf` (leakage test).
- **Serving:** worker job `ml-refresh` every 5 min sends the last 2 days of complete buckets (zero-filled per zone) to `/predict/demand` and upserts `demand_forecasts` (idempotent per zone, bucket, model version). Display-only: forecasts drive the ops heatmap and repositioning suggestions, never dispatch.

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
