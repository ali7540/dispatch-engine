"""Service settings (pydantic-settings). Reads the same variables as the Node side (.env.example)."""

from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="", extra="ignore")

    ml_service_token: str = Field(min_length=8, alias="ML_SERVICE_TOKEN")
    ml_models_dir: Path = Field(
        default=Path(__file__).resolve().parent.parent / "models", alias="ML_MODELS_DIR"
    )


def load_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
