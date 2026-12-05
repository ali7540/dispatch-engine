"""Export live data from the DEV database to services/ml/data/live_*.csv (ML_PIPELINE §2).  make ml-export

Read-only: one SELECT per file through a READ ONLY transaction. Writes
  live_zone_demand.csv — orders per pickup zone per 15-min bucket (same columns as the simulator's zone_demand.csv)
  live_eta_legs.csv    — finished pickup legs from eta_predictions (prediction, baseline, actual, distance)
Live legs store the trip distance, not the rider's start coordinates, so the ETA model keeps training on
simulator history; these legs are for monitoring and for a future distance-based retrain.
"""

import argparse
import csv
import os
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parent.parent

DEMAND_SQL = """
SELECT pickup_zone_id::text AS zone_id,
       to_char(date_bin('15 minutes', placed_at, timestamptz '2000-01-01') AT TIME ZONE 'UTC',
               'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS bucket_start,
       count(*) AS orders
  FROM orders GROUP BY 1, 2 ORDER BY 2, 1
"""
LEGS_SQL = """
SELECT order_id::text, rider_id::text, model_version, predicted_sec, baseline_sec, actual_sec, distance_m,
       created_at AS assigned_at, arrived_at
  FROM eta_predictions WHERE actual_sec IS NOT NULL ORDER BY arrived_at
"""


def dump(conn: psycopg.Connection[tuple[object, ...]], sql: str, path: Path) -> int:
    with conn.cursor() as cur:
        cur.execute(sql)
        cols = [d.name for d in cur.description or []]
        rows = cur.fetchall()
    with path.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(cols)
        w.writerows(rows)
    return len(rows)


def database_url(env_file: str | None) -> str | None:
    """DATABASE_URL from the environment, else from a KEY=VALUE file (inline `  # comments` allowed)."""
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    if not env_file or not Path(env_file).is_file():
        return None
    for line in Path(env_file).read_text().splitlines():
        key, _, value = line.partition("=")
        if key.strip() == "DATABASE_URL":
            return value.split(" #")[0].strip()
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "data"))
    ap.add_argument("--env-file", default=None)
    args = ap.parse_args()
    url = database_url(args.env_file)
    if not url or url.rstrip("/").endswith("_test"):
        raise SystemExit("DATABASE_URL must point at the dev database (run via make ml-export)")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    with psycopg.connect(url) as conn:
        conn.read_only = True
        n_demand = dump(conn, DEMAND_SQL, out / "live_zone_demand.csv")
        n_legs = dump(conn, LEGS_SQL, out / "live_eta_legs.csv")
    print(f"exported {n_demand} zone buckets and {n_legs} finished ETA legs to {out}")


if __name__ == "__main__":
    main()
