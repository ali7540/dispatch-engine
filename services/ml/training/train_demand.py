"""Train the zone demand model (ML_PIPELINE §4).  make ml-train-demand

Time split: last 2 days test, the day before validation, earlier days train. Training rows use the true
history (one step ahead); evaluation is what serving does: every 15 min on the test days, forecast the next
4 buckets recursively from history known at that moment, and compare WAPE by horizon with seasonal naive.
"""

import argparse
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from app.baselines import seasonal_naive
from app.demand_features import BUCKET, CATEGORICAL, FEATURES, IST, feature_row, matrix
from app.demand_model import recursive_forecast

ROOT = Path(__file__).resolve().parent.parent
SEED = 11
HORIZON = 4
GRID: list[dict[str, Any]] = [
    {"learning_rate": lr, "max_leaf_nodes": n} for lr in (0.05, 0.1) for n in (15, 31)
]


def load(path: str) -> tuple[pd.DataFrame, dict[str, dict[datetime, float]], list[str]]:
    df = pd.read_csv(path)
    df["bucket_start"] = pd.to_datetime(df["bucket_start"], utc=True)
    zones = sorted(df["zone_id"].unique().tolist())
    hist: dict[str, dict[datetime, float]] = {z: {} for z in zones}
    for z, t, n in zip(df["zone_id"], df["bucket_start"], df["orders"], strict=True):
        hist[z][t.to_pydatetime()] = float(n)
    return df, hist, zones


def make_model(params: dict[str, Any]) -> HistGradientBoostingRegressor:
    return HistGradientBoostingRegressor(
        loss="poisson",  # counts
        max_iter=300,
        categorical_features=[FEATURES.index(c) for c in CATEGORICAL],
        random_state=SEED,
        **params,
    )


def rows_for(
    df: pd.DataFrame, hist: dict[str, dict[datetime, float]], codes: dict[str, float]
) -> tuple[Any, Any]:
    x = [
        feature_row(hist[z], t.to_pydatetime(), codes[z])
        for z, t in zip(df["zone_id"], df["bucket_start"], strict=True)
    ]
    return matrix(x), df["orders"].to_numpy(dtype=np.float64)


def wape(actual: list[float], pred: list[float]) -> float:
    total = sum(actual)
    return (
        round(100 * sum(abs(a - p) for a, p in zip(actual, pred, strict=True)) / total, 2)
        if total
        else float("nan")
    )


def evaluate(
    model: Any,
    hist: dict[str, dict[datetime, float]],
    codes: dict[str, float],
    origins: list[datetime],
    zones: list[str],
) -> dict[str, dict[str, float]]:
    """WAPE per horizon for the model and seasonal naive, forecasting from every origin."""
    actual: dict[int, list[float]] = {h: [] for h in range(1, HORIZON + 1)}
    model_p: dict[int, list[float]] = {h: [] for h in range(1, HORIZON + 1)}
    naive_p: dict[int, list[float]] = {h: [] for h in range(1, HORIZON + 1)}
    flat = {(z, t): v for z in zones for t, v in hist[z].items()}
    for as_of in origins:
        known = {
            z: {t: v for t, v in hist[z].items() if t + BUCKET <= as_of} for z in zones
        }  # complete buckets only
        fc = recursive_forecast(model, known, codes, as_of, HORIZON)
        naive = {
            (z, t): v
            for z, t, v in seasonal_naive(
                as_of, {k: v for k, v in flat.items() if k[1] + BUCKET <= as_of}, zones, HORIZON
            )
        }
        for z in zones:
            for h, (t, p) in enumerate(fc[z], start=1):
                if t not in hist[z]:
                    continue  # outside service hours
                actual[h].append(hist[z][t])
                model_p[h].append(p)
                naive_p[h].append(naive[(z, t)])
    return {
        f"h{h}": {
            "baseline_wape": wape(actual[h], naive_p[h]),
            "model_wape": wape(actual[h], model_p[h]),
            "n": len(actual[h]),
        }
        for h in actual
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(ROOT / "data" / "zone_demand.csv"))
    ap.add_argument("--models", default=str(ROOT / "models"))
    args = ap.parse_args()
    df, hist, zones = load(args.data)
    codes = {z: float(i) for i, z in enumerate(zones)}
    day = df["bucket_start"].dt.tz_convert("Asia/Kolkata").dt.date
    days = sorted(day.unique())
    test_days, val_day = days[-2:], days[-3]
    train, val = df[day < val_day], df[day == val_day]

    def origins_for(sel: pd.Series) -> list[datetime]:
        ts = sorted({t.to_pydatetime() for t in df.loc[sel, "bucket_start"]})
        return [t + timedelta(minutes=7) for t in ts[:-HORIZON]]  # mid-bucket "now", horizon stays in the day

    x_tr, y_tr = rows_for(train, hist, codes)
    best: tuple[float, dict[str, Any]] | None = None
    for params in GRID:
        m = make_model(params).fit(x_tr, y_tr)
        score = evaluate(m, hist, codes, origins_for(day == val_day)[::2], zones)["h1"]["model_wape"]
        print(f"val {params}: WAPE h1 {score}")
        if best is None or score < best[0]:
            best = (score, params)
    assert best is not None
    x_fit, y_fit = rows_for(pd.concat([train, val]), hist, codes)
    model = make_model(best[1]).fit(x_fit, y_fit)
    result = evaluate(model, hist, codes, origins_for(day.isin(test_days)), zones)

    version = "demand-hgb-" + datetime.now(UTC).strftime("%Y%m%d%H%M")
    out = Path(args.models) / "demand" / version
    out.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, out / "model.joblib", compress=3)
    meta = {
        "version": version,
        "trained_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "algorithm": "sklearn HistGradientBoostingRegressor (poisson), recursive 4-step",
        "params": best[1],
        "seed": SEED,
        "features": FEATURES,
        "zones": zones,
        "timezone_for_days": str(IST),
        "data": {
            "source": "synthetic: offline simulator (make sim-history), not real-world data",
            "train_days": [str(d) for d in days[:-3]],
            "validation_day": str(val_day),
            "test_days": [str(d) for d in test_days],
            "rows": {"train": len(train), "validation": len(val), "test": int(day.isin(test_days).sum())},
        },
        "test_wape_by_horizon": result,
        "size_bytes": (out / "model.joblib").stat().st_size,
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(json.dumps({"version": version, "test": result, "size_bytes": meta["size_bytes"]}, indent=2))


if __name__ == "__main__":
    main()
