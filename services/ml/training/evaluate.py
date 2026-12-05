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
    args = ap.parse_args()
    found = latest_version_dir(Path(args.models), "eta")
    if found is None:
        raise SystemExit("no ETA model artifact (make ml-train-eta)")
    row, met = eta_row(json.loads((found / "meta.json").read_text()))
    append("## ETA (pickup leg)", row)
    print(row)
    print(
        "ETA target met: the flag may be enabled after the human approves (👤)."
        if met
        else "ETA target NOT met: keep ML_ETA_ENABLED=false."
    )


if __name__ == "__main__":
    main()
