"""Predictors behind the API. The baseline always exists; trained models (T31/T32) are loaded from
`models/<name>/<version>/` at startup when present (ai-safety.md: versioned, small, loaded once)."""

from datetime import datetime
from pathlib import Path
from typing import Protocol

from app import baselines
from app.schemas import DemandForecast, DemandRequest, EtaItem

BASELINE_VERSION = "heuristic"


class EtaPredictor(Protocol):
    version: str

    def predict(self, items: list[EtaItem]) -> list[int]: ...


class DemandPredictor(Protocol):
    version: str

    def predict(self, req: DemandRequest) -> list[DemandForecast]: ...


class BaselineEta:
    version = BASELINE_VERSION

    def predict(self, items: list[EtaItem]) -> list[int]:
        return [baselines.baseline_eta_sec(i.from_lat, i.from_lng, i.to_lat, i.to_lng, i.hour) for i in items]


class BaselineDemand:
    version = BASELINE_VERSION

    def predict(self, req: DemandRequest) -> list[DemandForecast]:
        history: dict[tuple[str, datetime], float] = {
            (p.zone_id, p.bucket_start): p.orders for p in req.history
        }
        zones = sorted({p.zone_id for p in req.history})
        return [
            DemandForecast(zone_id=z, bucket_start=t, predicted=v)
            for z, t, v in baselines.seasonal_naive(req.as_of, history, zones, req.horizon)
        ]


def latest_version_dir(models_dir: Path, name: str) -> Path | None:
    """Newest `models/<name>/<version>/` that has a meta.json (version names sort by date)."""
    root = models_dir / name
    if not root.is_dir():
        return None
    versions = sorted(p for p in root.iterdir() if (p / "meta.json").is_file())
    return versions[-1] if versions else None


def load_eta(models_dir: Path) -> EtaPredictor:
    """Newest trained ETA artifact, else the baseline."""
    found = latest_version_dir(models_dir, "eta")
    if found is None:
        return BaselineEta()
    from app.eta_model import TrainedEta  # imports sklearn only when a model exists

    return TrainedEta.load(found)


def load_demand(models_dir: Path) -> DemandPredictor:
    """Newest trained demand artifact, else the seasonal-naive baseline."""
    found = latest_version_dir(models_dir, "demand")
    if found is None:
        return BaselineDemand()
    from app.demand_model import TrainedDemand

    return TrainedDemand.load(found)
