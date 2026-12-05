"""Trained demand model (T32): one global model, zone as a category, recursive multi-step forecast.
Artifact: models/demand/<version>/{model.joblib, meta.json}."""

import json
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path
from typing import Protocol, Self

import joblib
import numpy as np
import numpy.typing as npt

from app.demand_features import BUCKET, FEATURES, feature_row, matrix, next_buckets
from app.schemas import DemandForecast, DemandRequest


class Regressor(Protocol):
    def predict(self, x: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]: ...


def recursive_forecast(
    model: Regressor,
    histories: Mapping[str, dict[datetime, float]],
    zone_codes: Mapping[str, float],
    as_of: datetime,
    horizon: int,
) -> dict[str, list[tuple[datetime, float]]]:
    """Forecast the `horizon` buckets after the current one. The current (incomplete) bucket is predicted first
    and fed back as a lag, like every later step; nothing observed at or after `as_of` is used."""
    targets = next_buckets(as_of, horizon)
    steps = [targets[0] - BUCKET, *targets]  # current bucket, then the horizon
    zones = sorted(histories)
    work = {z: dict(histories[z]) for z in zones}
    out: dict[str, list[tuple[datetime, float]]] = {z: [] for z in zones}
    for t in steps:
        x = matrix([feature_row(work[z], t, zone_codes.get(z, float("nan"))) for z in zones])
        preds = np.clip(model.predict(x), 0, None)
        for z, p in zip(zones, preds, strict=True):
            work[z][t] = float(p)
            if t in targets:
                out[z].append((t, float(p)))
    return out


class TrainedDemand:
    def __init__(self, version: str, model: Regressor, zones: list[str]) -> None:
        self.version = version
        self._model = model
        self._codes = {z: float(i) for i, z in enumerate(zones)}

    @classmethod
    def load(cls, folder: Path) -> Self:
        meta = json.loads((folder / "meta.json").read_text())
        if meta["features"] != FEATURES:
            raise ValueError(f"{folder.name}: trained with {meta['features']}, serving code has {FEATURES}")
        return cls(meta["version"], joblib.load(folder / "model.joblib"), meta["zones"])

    def predict(self, req: DemandRequest) -> list[DemandForecast]:
        histories: dict[str, dict[datetime, float]] = {}
        for p in req.history:
            histories.setdefault(p.zone_id, {})[p.bucket_start] = p.orders
        result = recursive_forecast(self._model, histories, self._codes, req.as_of, req.horizon)
        return [
            DemandForecast(zone_id=z, bucket_start=t, predicted=round(v, 2))
            for z in sorted(result)
            for t, v in result[z]
        ]
