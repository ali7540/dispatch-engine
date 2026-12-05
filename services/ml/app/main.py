"""FastAPI app (ML_PIPELINE §5). Internal service: every /predict call needs the shared X-ML-Token."""

import secrets
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException

from app.predictors import DemandPredictor, EtaPredictor, load_demand, load_eta
from app.schemas import DemandRequest, DemandResponse, EtaRequest, EtaResponse, HealthResponse, ModelInfo
from app.settings import Settings, load_settings


def create_app(
    settings: Settings | None = None, eta: EtaPredictor | None = None, demand: DemandPredictor | None = None
) -> FastAPI:
    s = settings or load_settings()
    eta_model = eta or load_eta(s.ml_models_dir)
    demand_model = demand or load_demand(s.ml_models_dir)
    app = FastAPI(title="dispatch-ml", docs_url=None, redoc_url=None, openapi_url=None)

    def require_token(x_ml_token: Annotated[str | None, Header()] = None) -> None:
        # Constant-time compare; same 401 whether the header is missing or wrong.
        if x_ml_token is None or not secrets.compare_digest(x_ml_token, s.ml_service_token):
            raise HTTPException(status_code=401, detail="invalid ML token")

    @app.get("/health", response_model=HealthResponse, response_model_by_alias=True)
    def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            models={
                "eta": ModelInfo(version=eta_model.version),
                "demand": ModelInfo(version=demand_model.version),
            },
        )

    @app.post(
        "/predict/eta",
        response_model=EtaResponse,
        response_model_by_alias=True,
        dependencies=[Depends(require_token)],
    )
    def predict_eta(req: EtaRequest) -> EtaResponse:
        return EtaResponse(model_version=eta_model.version, seconds=eta_model.predict(req.items))

    @app.post(
        "/predict/demand",
        response_model=DemandResponse,
        response_model_by_alias=True,
        dependencies=[Depends(require_token)],
    )
    def predict_demand(req: DemandRequest) -> DemandResponse:
        return DemandResponse(model_version=demand_model.version, forecasts=demand_model.predict(req))

    return app
