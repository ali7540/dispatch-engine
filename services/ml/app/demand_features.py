"""Demand-forecast features, shared by training and serving (ML_PIPELINE §4).

A zone's history is a mapping bucket_start → orders (15-min buckets). Features for a target bucket t use only
buckets strictly before t, so recursive multi-step forecasting can feed predictions back in as lags.
"""

import math
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone

import numpy as np
import numpy.typing as npt

BUCKET = timedelta(minutes=15)
IST = timezone(timedelta(hours=5, minutes=30))
LAGS = (1, 2, 4, 96)  # 15 min, 30 min, 1 h, same time yesterday
FEATURES = [
    "hour_sin",
    "hour_cos",
    "dow",
    "is_weekend",
    "zone",
    "lag_1",
    "lag_2",
    "lag_4",
    "lag_96",
    "lag_672",
    "rolling_mean_4",
    "rolling_mean_96",
]
CATEGORICAL = ["zone"]


def _get(history: Mapping[datetime, float], t: datetime) -> float:
    return history.get(t, math.nan)


def feature_row(history: Mapping[datetime, float], t: datetime, zone_code: float) -> list[float]:
    local = t.astimezone(IST)
    hour = local.hour + local.minute / 60
    last4 = [history.get(t - k * BUCKET) for k in range(1, 5)]
    last96 = [history.get(t - k * BUCKET) for k in range(1, 97)]
    known4 = [v for v in last4 if v is not None]
    known96 = [v for v in last96 if v is not None]
    return [
        math.sin(2 * math.pi * hour / 24),
        math.cos(2 * math.pi * hour / 24),
        float(local.weekday()),
        1.0 if local.weekday() >= 5 else 0.0,
        zone_code,
        *(_get(history, t - k * BUCKET) for k in LAGS),
        _get(history, t - 672 * BUCKET),  # same time last week
        sum(known4) / len(known4) if known4 else math.nan,
        sum(known96) / len(known96) if known96 else math.nan,
    ]


def matrix(rows: list[list[float]]) -> npt.NDArray[np.float64]:
    return np.array(rows, dtype=np.float64).reshape(len(rows), len(FEATURES))


def next_buckets(as_of: datetime, horizon: int) -> list[datetime]:
    """The `horizon` bucket starts after `as_of` (the bucket containing as_of is the current, incomplete one)."""
    epoch = datetime(1970, 1, 1, tzinfo=as_of.tzinfo)
    first = epoch + BUCKET * ((as_of - epoch) // BUCKET) + BUCKET
    return [first + i * BUCKET for i in range(horizon)]
