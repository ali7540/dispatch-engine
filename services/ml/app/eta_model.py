"""Trained ETA model served by /predict/eta (T31). Artifact: models/eta/<version>/{model.joblib, meta.json}."""

import json
import math
from pathlib import Path
from typing import Self

import joblib
import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor

from app.baselines import js_round
from app.eta_features import FEATURES, EtaInput, baseline_sec_float, feature_matrix
from app.schemas import EtaItem


class TrainedEta:
    def __init__(self, version: str, model: HistGradientBoostingRegressor, zones: list[str]) -> None:
        self.version = version
        self._model = model
        self._zone_code = {z: float(i) for i, z in enumerate(zones)}

    @classmethod
    def load(cls, folder: Path) -> Self:
        meta = json.loads((folder / "meta.json").read_text())
        if meta["features"] != FEATURES:
            raise ValueError(
                f"{folder.name}: trained with features {meta['features']}, serving code has {FEATURES}"
            )
        # Only our own artifacts are loaded (written by training/train_eta.py into this repo's models/).
        model = joblib.load(folder / "model.joblib")
        return cls(meta["version"], model, meta["zones"])

    def predict(self, items: list[EtaItem]) -> list[int]:
        inputs = [
            EtaInput(
                from_lat=i.from_lat,
                from_lng=i.from_lng,
                to_lat=i.to_lat,
                to_lng=i.to_lng,
                hour=i.hour,
                dow=i.dow,
                zone_code=self._zone_code.get(i.zone_id or "", math.nan),
                rider_speed_7d=i.rider_speed7d,
                city_speed_60m=i.city_speed60m,
            )
            for i in items
        ]
        correction = np.exp(self._model.predict(feature_matrix(inputs)))
        return [
            max(1, js_round(baseline_sec_float(x) * float(c)))
            for x, c in zip(inputs, correction, strict=True)
        ]
