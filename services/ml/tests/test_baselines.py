"""T30 AC4: the Python baseline agrees with the TS one (fixture computed by TS) within 1 s on 100 rows."""

import json
from datetime import UTC, datetime
from pathlib import Path

from app.baselines import baseline_eta_sec, js_round, seasonal_naive

FIXTURE = Path(__file__).parent / "fixtures" / "eta_parity.json"


def test_parity_with_typescript_on_100_rows() -> None:
    rows = json.loads(FIXTURE.read_text())["rows"]
    assert len(rows) == 100
    for r in rows:
        got = baseline_eta_sec(r["from"]["lat"], r["from"]["lng"], r["to"]["lat"], r["to"]["lng"], r["hour"])
        assert abs(got - r["expectedSec"]) <= 1, r


def test_js_round_matches_math_round() -> None:
    assert [js_round(x) for x in (0.5, 1.5, 2.5, -0.5)] == [1, 2, 3, 0]


def test_seasonal_naive_yesterday_then_last_week_then_zero() -> None:
    as_of = datetime(2026, 12, 8, 9, 59, tzinfo=UTC)
    history = {
        ("a", datetime(2026, 12, 7, 10, 0, tzinfo=UTC)): 5.0,
        ("a", datetime(2026, 12, 1, 10, 15, tzinfo=UTC)): 3.0,
    }
    out = seasonal_naive(as_of, history, ["a"], 3)
    assert [v for _, _, v in out] == [5.0, 3.0, 0.0]
    assert out[0][1] == datetime(2026, 12, 8, 10, 0, tzinfo=UTC)
