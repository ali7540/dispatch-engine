"""T31 AC1 — leakage: a row's features use only data from before its assignment time."""

import math

import pandas as pd

from training.features import add_basics, add_city_speed_60m, add_rider_speed_7d, build

ZONE = "z1"


def leg(
    order: str, rider: str, assigned: str, arrived: str, sec: int, lat: float = 12.97
) -> dict[str, object]:
    return {
        "order_id": order,
        "rider_id": rider,
        "zone_id": ZONE,
        "from_lat": lat,
        "from_lng": 77.60,
        "to_lat": lat + 0.01,
        "to_lng": 77.60,
        "assigned_at": assigned,
        "at_pickup_at": arrived,
        "actual_sec": sec,
        "weather": "clear",
    }


def frame(rows: list[dict[str, object]]) -> pd.DataFrame:
    return add_city_speed_60m(add_rider_speed_7d(add_basics(pd.DataFrame(rows))))


def test_rider_speed_uses_only_legs_that_ended_before_assignment() -> None:
    rows = [
        leg("a", "r1", "2026-12-01T10:00:00Z", "2026-12-01T10:05:00Z", 300),
        # Assigned while leg "c" is still running; "c" ends later and is absurdly slow — must not be seen.
        leg("b", "r1", "2026-12-01T10:06:00Z", "2026-12-01T10:11:00Z", 300),
        leg("c", "r1", "2026-12-01T10:05:30Z", "2026-12-01T12:00:00Z", 99_999),
    ]
    df = frame(rows).set_index("order_id")
    assert math.isnan(df.loc["a", "rider_speed_7d"])  # nothing ended before 10:00
    expected = df.loc["a", "road_m"] / 300  # only leg "a" ended before 10:06
    assert abs(df.loc["b", "rider_speed_7d"] - expected) < 1e-9


def test_a_leg_ending_exactly_at_the_assignment_instant_is_excluded() -> None:
    rows = [
        leg("a", "r1", "2026-12-01T10:00:00Z", "2026-12-01T10:05:00Z", 300),
        leg("b", "r1", "2026-12-01T10:05:00Z", "2026-12-01T10:10:00Z", 300),
    ]
    df = frame(rows).set_index("order_id")
    assert math.isnan(df.loc["b", "rider_speed_7d"])
    assert math.isnan(df.loc["b", "city_speed_60m"])


def test_features_do_not_change_when_future_rows_change() -> None:
    """Property: features of rows assigned before T are identical whatever happens after T."""
    base = [
        leg(f"o{i}", f"r{i % 3}", f"2026-12-01T10:{i:02d}:00Z", f"2026-12-01T10:{i + 4:02d}:00Z", 240 + i)
        for i in range(40)
    ]
    future = [
        leg(f"f{i}", f"r{i % 3}", "2026-12-01T11:30:00Z", f"2026-12-01T11:{31 + i:02d}:00Z", 5 + i * 999)
        for i in range(10)
    ]
    a = build(pd.DataFrame(base), [ZONE]).set_index("order_id")
    b = build(pd.DataFrame(base + future), [ZONE]).set_index("order_id")
    cols = [c for c in a.columns if c.startswith("f_")]
    pd.testing.assert_frame_equal(a[cols], b.loc[a.index, cols])


def test_city_speed_only_counts_the_last_60_minutes() -> None:
    rows = [
        leg("old", "r1", "2026-12-01T08:00:00Z", "2026-12-01T08:05:00Z", 3000),
        leg("new", "r2", "2026-12-01T10:00:00Z", "2026-12-01T10:05:00Z", 300),
        leg("q", "r3", "2026-12-01T10:30:00Z", "2026-12-01T10:40:00Z", 600),
    ]
    df = frame(rows).set_index("order_id")
    assert abs(df.loc["q", "city_speed_60m"] - df.loc["new", "road_m"] / 300) < 1e-9


def test_demand_forecast_never_reads_the_current_or_future_buckets() -> None:
    """T32 leakage: changing anything at or after the current bucket does not change the forecast."""
    from datetime import UTC, datetime, timedelta

    import numpy as np
    import numpy.typing as npt

    from app.demand_model import recursive_forecast

    class Echo:
        """Fake model: predicts its lag_1 + lag_96 feature, so any leak would show in the output."""

        def predict(self, x: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
            return np.nan_to_num(x[:, 5]) + np.nan_to_num(x[:, 8])

    as_of = datetime(2026, 12, 3, 12, 7, tzinfo=UTC)
    start = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    past = {start + i * timedelta(minutes=15): float(i % 7) for i in range(200)}
    clean = {t: v for t, v in past.items() if t + timedelta(minutes=15) <= as_of}
    leaky = {**clean, **{t: 999.0 for t in past if t + timedelta(minutes=15) > as_of}}
    a = recursive_forecast(Echo(), {"z": clean}, {"z": 0.0}, as_of, 4)
    b = recursive_forecast(Echo(), {"z": leaky}, {"z": 0.0}, as_of, 4)
    assert a == b
    assert [t for t, _ in a["z"]] == [datetime(2026, 12, 3, 12, 15 * k, tzinfo=UTC) for k in (1, 2, 3)] + [
        datetime(2026, 12, 3, 13, 0, tzinfo=UTC)
    ]
