"""Baselines every model must beat (ADR-0008). Identical to apps/server/src/domain/ml-baselines.ts:
tests/fixtures/eta_parity.json holds 100 rows computed by the TS code and both test suites check them."""

import math
from datetime import datetime, timedelta

EARTH_RADIUS_M = 6_371_000.0
DETOUR_FACTOR = 1.35  # DISPATCH_ENGINE §6.1
DEFAULT_SPEED_MPS = 5.5
PEAK_SPEED_MPS = 4.2  # 12–14 h and 19–22 h IST
BUCKET = timedelta(minutes=15)


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    h = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2
    )
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


def speed_for(hour: int) -> float:
    peak = 12 <= hour < 14 or 19 <= hour < 22
    return PEAK_SPEED_MPS if peak else DEFAULT_SPEED_MPS


def js_round(x: float) -> int:
    """JavaScript Math.round (halves round up), not Python's banker's rounding."""
    return math.floor(x + 0.5)


def baseline_eta_sec(from_lat: float, from_lng: float, to_lat: float, to_lng: float, hour: int) -> int:
    return js_round(haversine_m(from_lat, from_lng, to_lat, to_lng) * DETOUR_FACTOR / speed_for(hour))


def seasonal_naive(
    as_of: datetime, history: dict[tuple[str, datetime], float], zones: list[str], horizon: int
) -> list[tuple[str, datetime, float]]:
    """Same bucket yesterday, else same bucket last week, else 0 — for `horizon` buckets after `as_of`."""
    epoch = datetime(1970, 1, 1, tzinfo=as_of.tzinfo)
    first = epoch + BUCKET * ((as_of - epoch) // BUCKET) + BUCKET
    out: list[tuple[str, datetime, float]] = []
    for zone in sorted(zones):
        for i in range(horizon):
            t = first + i * BUCKET
            value = history.get(
                (zone, t - timedelta(days=1)), history.get((zone, t - timedelta(days=7)), 0.0)
            )
            out.append((zone, t, value))
    return out
