"""Training-time feature building for the ETA model.

The only history-dependent feature is `rider_speed_7d`. It is computed with a backward as-of join on
`at_pickup_at < assigned_at`, so a row only sees legs that had already ENDED when it was assigned
(no leakage; tested in tests/test_features.py).
"""

import math

import numpy as np
import numpy.typing as npt
import pandas as pd

from app.baselines import DETOUR_FACTOR, haversine_m
from app.eta_features import EtaInput, baseline_sec_float, feature_matrix

IST = "Asia/Kolkata"
SPEED_WINDOW = "7D"
CITY_WINDOW = "60min"


def add_basics(legs: pd.DataFrame) -> pd.DataFrame:
    df = legs.copy()
    df["assigned_at"] = pd.to_datetime(df["assigned_at"], utc=True)
    df["at_pickup_at"] = pd.to_datetime(df["at_pickup_at"], utc=True)
    df["haversine_m"] = [
        haversine_m(a, b, c, d)
        for a, b, c, d in zip(df.from_lat, df.from_lng, df.to_lat, df.to_lng, strict=True)
    ]
    local = df["assigned_at"].dt.tz_convert(IST)
    df["hour"] = local.dt.hour
    df["dow"] = local.dt.dayofweek  # Monday = 0, same as the Node side
    df["road_m"] = df["haversine_m"] * DETOUR_FACTOR
    return df


def add_rider_speed_7d(df: pd.DataFrame) -> pd.DataFrame:
    """Ratio of sums (road metres / seconds) over the rider's legs that ended in the 7 days before assignment."""
    done = df[["rider_id", "at_pickup_at", "road_m", "actual_sec"]].sort_values("at_pickup_at")
    parts = []
    for rider, g in done.groupby("rider_id", sort=False):
        r = g.set_index("at_pickup_at")[["road_m", "actual_sec"]].rolling(SPEED_WINDOW).sum()
        r["rider_id"] = rider
        parts.append(r.reset_index())
    hist = pd.concat(parts).sort_values("at_pickup_at")
    hist["rider_speed_7d"] = hist["road_m"] / hist["actual_sec"]
    left = df.sort_values("assigned_at")
    merged = pd.merge_asof(
        left,
        hist[["rider_id", "at_pickup_at", "rider_speed_7d"]],
        left_on="assigned_at",
        right_on="at_pickup_at",
        by="rider_id",
        direction="backward",
        allow_exact_matches=False,  # a leg ending at exactly the assignment instant is not "before"
        suffixes=("", "_hist"),
    )
    return merged.drop(columns=["at_pickup_at_hist"]).sort_index()


def add_city_speed_60m(df: pd.DataFrame) -> pd.DataFrame:
    """Ratio of sums over ALL legs that ended in the 60 min before assignment (conditions right now)."""
    done = df[["at_pickup_at", "road_m", "actual_sec"]].sort_values("at_pickup_at").set_index("at_pickup_at")
    hist = done.rolling(CITY_WINDOW).sum().reset_index()
    hist["city_speed_60m"] = hist["road_m"] / hist["actual_sec"]
    hist = hist.drop_duplicates("at_pickup_at", keep="last")
    left = df.sort_values("assigned_at")
    merged = pd.merge_asof(
        left,
        hist[["at_pickup_at", "city_speed_60m"]],
        left_on="assigned_at",
        right_on="at_pickup_at",
        direction="backward",
        allow_exact_matches=False,
        tolerance=pd.Timedelta(CITY_WINDOW),  # nothing ended in the last hour → unknown, not stale
        suffixes=("", "_hist"),
    )
    return merged.drop(columns=["at_pickup_at_hist"]).sort_index()


def _f64(df: pd.DataFrame, col: str) -> npt.NDArray[np.float64]:
    return df[col].to_numpy(dtype=np.float64)


def build(legs: pd.DataFrame, zones: list[str]) -> pd.DataFrame:
    df = add_city_speed_60m(add_rider_speed_7d(add_basics(legs)))
    code = {z: float(i) for i, z in enumerate(zones)}
    df["zone_code"] = df["zone_id"].map(code).fillna(math.nan)
    speed7d, city = _f64(df, "rider_speed_7d"), _f64(df, "city_speed_60m")
    inputs = [
        EtaInput(
            from_lat=float(a),
            from_lng=float(b),
            to_lat=float(c),
            to_lng=float(d),
            hour=int(h),
            dow=int(w),
            zone_code=float(z),
            rider_speed_7d=None if math.isnan(s7) else float(s7),
            city_speed_60m=None if math.isnan(cs) else float(cs),
        )
        for a, b, c, d, h, w, z, s7, cs in zip(
            _f64(df, "from_lat"),
            _f64(df, "from_lng"),
            _f64(df, "to_lat"),
            _f64(df, "to_lng"),
            _f64(df, "hour"),
            _f64(df, "dow"),
            _f64(df, "zone_code"),
            speed7d,
            city,
            strict=True,
        )
    ]
    df["baseline_sec"] = [baseline_sec_float(i) for i in inputs]
    x = feature_matrix(inputs)
    for j, name in enumerate(["f_" + str(k) for k in range(x.shape[1])]):
        df[name] = x[:, j]
    df["target"] = np.log(df["actual_sec"] / df["baseline_sec"])
    return df
