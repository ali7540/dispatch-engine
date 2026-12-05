"""Append the newest model's held-out results to evals/ml/results.md with a verdict (EVAL.md §3).  make ml-eval

ETA target: MAE ≥ 15 % lower than the baseline on the test days AND p90 absolute error not worse.
The verdict is computed, never edited by hand (ai-safety.md → Evals).
"""

import argparse
import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.predictors import latest_version_dir

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT.parent.parent / "evals" / "ml" / "results.md"
ETA_MAE_GAIN = 0.15
DEMAND_H1_GAIN = 0.10  # EVAL.md §3: WAPE ≥ 10 % lower at h=1 and not worse at h=4


def commit() -> str:
    out = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, check=False)
    return out.stdout.strip() or "?"


def eta_row(meta: dict[str, Any]) -> tuple[str, bool]:
    b, m = meta["test_metrics"]["baseline"], meta["test_metrics"]["model"]
    gain = 1 - m["mae_sec"] / b["mae_sec"]
    met = gain >= ETA_MAE_GAIN and m["p90_abs_err_sec"] <= b["p90_abs_err_sec"]
    d = meta["data"]
    days = len(d["train_days"]) + 1 + len(d["test_days"])
    rows = d["rows"]
    data = f"{days} days ({d['train_days'][0]}…{d['test_days'][-1]}); test {', '.join(d['test_days'])}; {sum(rows.values())} rows"
    weather = "; ".join(
        f"{w}: {v['baseline']['mae_sec']}→{v['model']['mae_sec']} s"
        for w, v in meta["test_metrics_by_weather"].items()
    )
    verdict = f"{'**Yes**' if met else '**No**'} ({weather})"
    row = (
        f"| {datetime.now(UTC).date()} | {commit()} | {data} | {meta['seed']} | {meta['version']} | "
        f"{b['mae_sec']} | {m['mae_sec']} | {-gain * 100:+.1f} | {b['p90_abs_err_sec']} | {m['p90_abs_err_sec']} | {verdict} |"
    )
    return row, met


def demand_rows(meta: dict[str, Any]) -> tuple[list[str], bool]:
    r = meta["test_wape_by_horizon"]
    h1, h4 = r["h1"], r["h4"]
    met = (
        1 - h1["model_wape"] / h1["baseline_wape"] >= DEMAND_H1_GAIN
        and h4["model_wape"] <= h4["baseline_wape"]
    )
    d = meta["data"]
    data = f"{len(d['train_days']) + 3} days; test {', '.join(d['test_days'])}"
    rows = []
    for h, v in r.items():
        gain = 1 - v["model_wape"] / v["baseline_wape"]
        verdict = ("**Yes**" if met else "**No**") if h in ("h1", "h4") else "—"
        rows.append(
            f"| {datetime.now(UTC).date()} | {commit()} | {data} | {meta['seed']} | {meta['version']} | {h} | "
            f"{v['baseline_wape']} | {v['model_wape']} | {-gain * 100:+.1f} | {verdict} |"
        )
    return rows, met


def append(section: str, row: str) -> None:
    text = RESULTS.read_text()
    start = text.index(section)
    end = text.find("\n## ", start + 1)
    block = text[start : end if end != -1 else len(text)]
    lines = [ln for ln in block.rstrip("\n").split("\n") if ln.strip("| ")]  # drop the empty template row
    new_block = "\n".join([*lines, row]) + "\n"
    RESULTS.write_text(text[:start] + new_block + (text[end:] if end != -1 else ""))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default=str(ROOT / "models"))
    ap.add_argument("--which", choices=["eta", "demand"], default="eta")
    args = ap.parse_args()
    found = latest_version_dir(Path(args.models), args.which)
    if found is None:
        raise SystemExit(f"no {args.which} model artifact (make ml-train-{args.which})")
    meta = json.loads((found / "meta.json").read_text())
    if args.which == "eta":
        row, met = eta_row(meta)
        rows = [row]
        append("## ETA (pickup leg)", row)
    else:
        rows, met = demand_rows(meta)
        for r in rows:
            append("## Demand (zone × 15 min)", r)
    print("\n".join(rows))
    print(
        f"{args.which} target {'met' if met else 'NOT met'} (EVAL.md §3); enabling in dispatch needs human approval."
    )


if __name__ == "__main__":
    main()
