from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.predictors import BaselineDemand, BaselineEta
from app.settings import Settings

TOKEN = "test-ml-token"


@pytest.fixture
def client() -> Iterator[TestClient]:
    settings = Settings(ML_SERVICE_TOKEN=TOKEN)  # type: ignore[call-arg]
    with TestClient(create_app(settings, eta=BaselineEta(), demand=BaselineDemand())) as c:
        yield c
