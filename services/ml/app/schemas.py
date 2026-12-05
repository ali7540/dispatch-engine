"""Request/response models (ML_PIPELINE §5). camelCase on the wire, snake_case in Python."""

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class Wire(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class EtaItem(Wire):
    from_lat: float = Field(ge=-90, le=90)
    from_lng: float = Field(ge=-180, le=180)
    to_lat: float = Field(ge=-90, le=90)
    to_lng: float = Field(ge=-180, le=180)
    hour: int = Field(ge=0, le=23)
    dow: int = Field(ge=0, le=6)
    zone_id: str | None = None
    # Explicit alias: to_camel would give "riderSpeed7D", but the Node client sends "riderSpeed7d".
    rider_speed7d: float | None = Field(default=None, ge=0, le=30, alias="riderSpeed7d")
    # City-wide m/s over legs that ended in the last 60 min (computed by the Node side), T31.
    city_speed60m: float | None = Field(default=None, ge=0, le=30, alias="citySpeed60m")


class EtaRequest(Wire):
    items: list[EtaItem] = Field(min_length=1, max_length=100)


class EtaResponse(Wire):
    model_version: str
    seconds: list[int]


class DemandPoint(Wire):
    zone_id: str
    bucket_start: datetime
    orders: float = Field(ge=0)


class DemandRequest(Wire):
    as_of: datetime
    history: list[DemandPoint] = Field(max_length=50_000)
    horizon: int = Field(ge=1, le=4)


class DemandForecast(Wire):
    zone_id: str
    bucket_start: datetime
    predicted: float


class DemandResponse(Wire):
    model_version: str
    forecasts: list[DemandForecast]


class ModelInfo(Wire):
    version: str


class HealthResponse(Wire):
    status: str
    models: dict[str, ModelInfo]
