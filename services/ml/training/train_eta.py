"""Train the pickup-ETA model (ML_PIPELINE §3).  make ml-train-eta

Split by time (never random rows): the last 2 days are the test set, the day before is validation for
choosing hyper-parameters, everything earlier is training. The final model is refit on train + validation
and scored once on the test days against the heuristic baseline. Artifact: models/eta/<version>/.
"""

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import numpy.typing as npt
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from app.eta_features import CATEGORICAL, FEATURES
from training.features import IST, build

ROOT = Path(__file__).resolve().parent.parent
SEED = 7
GRID: list[dict[str, Any]] = [
    {"learning_rate": lr, "max_leaf_nodes": leaves} for lr in (0.05, 0.1) for leaves in (31, 63)
]


def x_of(df: pd.DataFrame) -> npt.NDArray[np.float64]:
    return df[[f"f_{k}" for k in range(len(FEATURES))]].to_numpy(dtype=np.float64)


def make_model(params: dict[str, Any]) -> HistGradientBoostingRegressor:
    return HistGradientBoostingRegressor(
        loss="absolute_error",  # we report MAE, so optimise it (robust to the log-normal noise)
        max_iter=400,
        categorical_features=[FEATURES.index(c) for c in CATEGORICAL],
        random_state=SEED,
        **params,
    )


def predict_sec(model: HistGradientBoostingRegressor, df: pd.DataFrame) -> npt.NDArray[np.float64]:
    return np.asarray(df["baseline_sec"].to_numpy() * np.exp(model.predict(x_of(df))), dtype=np.float64)


def metrics(actual: npt.NDArray[np.float64], pred: npt.NDArray[np.float64]) -> dict[str, float]:
    err = np.abs(pred - actual)
    long = actual > 120
    return {
        "mae_sec": round(float(err.mean()), 1),
        "p90_abs_err_sec": round(float(np.percentile(err, 90)), 1),
        "mape_pct_legs_over_120s": round(float((err[long] / actual[long]).mean() * 100), 2),
        "rows": len(actual),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(ROOT / "data" / "pickup_legs.csv"))
    ap.add_argument("--models", default=str(ROOT / "models"))
    args = ap.parse_args()

    legs = pd.read_csv(args.data)
    zones = sorted(legs["zone_id"].unique().tolist())
    df = build(legs, zones)
    day = df["assigned_at"].dt.tz_convert(IST).dt.date
    days = sorted(day.unique())
    if len(days) < 5:
        raise SystemExit(f"need ≥ 5 simulated days, got {len(days)} (make sim-history DAYS=14)")
    test_days, val_day = days[-2:], days[-3]
    train, val, test = df[day < val_day], df[day == val_day], df[day.isin(test_days)]

    best: tuple[float, dict[str, Any]] | None = None
    for params in GRID:
        m = make_model(params).fit(x_of(train), train["target"])
        mae = float(np.abs(predict_sec(m, val) - val["actual_sec"].to_numpy()).mean())
        print(f"val {params}: MAE {mae:.1f} s")
        if best is None or mae < best[0]:
            best = (mae, params)
    assert best is not None
    fit = pd.concat([train, val])
    model = make_model(best[1]).fit(x_of(fit), fit["target"])

    actual = test["actual_sec"].to_numpy(dtype=np.float64)
    baseline = np.round(test["baseline_sec"].to_numpy(dtype=np.float64))  # exactly what dispatch uses today
    result = {"baseline": metrics(actual, baseline), "model": metrics(actual, predict_sec(model, test))}
    by_weather = {
        w: {
            "baseline": metrics(
                g["actual_sec"].to_numpy(np.float64), np.round(g["baseline_sec"].to_numpy(np.float64))
            ),
            "model": metrics(g["actual_sec"].to_numpy(np.float64), predict_sec(model, g)),
        }
        for w, g in test.groupby("weather")
    }

    version = "eta-hgb-" + datetime.now(UTC).strftime("%Y%m%d%H%M")
    out = Path(args.models) / "eta" / version
    out.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, out / "model.joblib", compress=3)
    meta = {
        "version": version,
        "trained_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "algorithm": "sklearn HistGradientBoostingRegressor on log(actual/baseline)",
        "params": best[1],
        "seed": SEED,
        "features": FEATURES,
        "zones": zones,
        "data": {
            "source": "synthetic: offline simulator (make sim-history), not real-world data",
            "train_days": [str(d) for d in days[:-3]],
            "validation_day": str(val_day),
            "test_days": [str(d) for d in test_days],
            "rows": {"train": len(train), "validation": len(val), "test": len(test)},
        },
        "test_metrics": result,
        "test_metrics_by_weather": by_weather,
        "size_bytes": (out / "model.joblib").stat().st_size,
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(json.dumps({"version": version, **result, "size_bytes": meta["size_bytes"]}, indent=2))


if __name__ == "__main__":
    main()
