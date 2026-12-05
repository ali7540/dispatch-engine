"""ETA features, shared by training and serving so they can never drift apart (ML_PIPELINE §3).

Every input is known at assignment time:
  - geometry (haversine), hour/day (cyclical hour, dow, weekend),
  - the pickup zone,
  - the rider's own speed over the previous 7 days (ratio of sums of road metres / seconds over legs that
    ENDED before this assignment; None for new riders — the model handles missing values),
  - the city-wide speed over legs that ENDED in the previous 60 minutes ("conditions now": rain, traffic),
    as a ratio to the normal speed for that hour; None when no recent legs.
The model predicts log(actual / baseline): a multiplicative correction of the heuristic.
"""

import math
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from app.baselines import DETOUR_FACTOR, haversine_m, speed_for

FEATURES = [
    "log_haversine",
    "hour_sin",
    "hour_cos",
    "dow",
    "is_weekend",
    "is_peak",
    "zone",
    "rider_speed_7d",
    "rider_speed_ratio",
    "city_speed_ratio_60m",
]
CATEGORICAL = ["zone"]


@dataclass(frozen=True)
class EtaInput:
    from_lat: float
    from_lng: float
    to_lat: float
    to_lng: float
    hour: int
    dow: int
    zone_code: float  # index from the model's zone vocabulary, NaN when unknown
    rider_speed_7d: float | None
    city_speed_60m: float | None = None


def baseline_sec_float(i: EtaInput) -> float:
    return max(
        1.0, haversine_m(i.from_lat, i.from_lng, i.to_lat, i.to_lng) * DETOUR_FACTOR / speed_for(i.hour)
    )


def feature_row(i: EtaInput) -> list[float]:
    d = haversine_m(i.from_lat, i.from_lng, i.to_lat, i.to_lng)
    speed = math.nan if i.rider_speed_7d is None else i.rider_speed_7d
    return [
        math.log1p(d),
        math.sin(2 * math.pi * i.hour / 24),
        math.cos(2 * math.pi * i.hour / 24),
        float(i.dow),
        1.0 if i.dow >= 5 else 0.0,
        1.0 if speed_for(i.hour) < 5.0 else 0.0,
        i.zone_code,
        speed,
        speed / speed_for(i.hour) if not math.isnan(speed) else math.nan,
        math.nan if i.city_speed_60m is None else i.city_speed_60m / speed_for(i.hour),
    ]


def feature_matrix(items: list[EtaInput]) -> npt.NDArray[np.float64]:
    return np.array([feature_row(i) for i in items], dtype=np.float64).reshape(len(items), len(FEATURES))
