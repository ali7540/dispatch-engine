"""T30 AC1: contract tests for both endpoints; the token is required."""

from fastapi.testclient import TestClient

from tests.conftest import TOKEN

AUTH = {"X-ML-Token": TOKEN}
ITEM = {"fromLat": 12.97, "fromLng": 77.6, "toLat": 12.98, "toLng": 77.61, "hour": 15, "dow": 2}


def test_health_reports_model_versions(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {
        "status": "ok",
        "models": {"eta": {"version": "heuristic"}, "demand": {"version": "heuristic"}},
    }


def test_predict_eta_contract(client: TestClient) -> None:
    res = client.post(
        "/predict/eta", json={"items": [ITEM, {**ITEM, "zoneId": "z1", "riderSpeed7d": 5.0}]}, headers=AUTH
    )
    assert res.status_code == 200
    body = res.json()
    assert body["modelVersion"] == "heuristic"
    assert len(body["seconds"]) == 2 and all(isinstance(s, int) and s > 0 for s in body["seconds"])


def test_predict_demand_contract(client: TestClient) -> None:
    res = client.post(
        "/predict/demand",
        json={
            "asOf": "2026-12-02T10:00:00Z",
            "history": [{"zoneId": "z1", "bucketStart": "2026-12-01T10:15:00Z", "orders": 7}],
            "horizon": 2,
        },
        headers=AUTH,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["modelVersion"] == "heuristic"
    assert [f["predicted"] for f in body["forecasts"]] == [7, 0]
    assert body["forecasts"][0]["zoneId"] == "z1"


def test_token_required_on_both_endpoints(client: TestClient) -> None:
    for path, payload in [
        ("/predict/eta", {"items": [ITEM]}),
        ("/predict/demand", {"asOf": "2026-12-02T10:00:00Z", "history": [], "horizon": 1}),
    ]:
        assert client.post(path, json=payload).status_code == 401
        assert client.post(path, json=payload, headers={"X-ML-Token": "wrong-token"}).status_code == 401


def test_validation(client: TestClient) -> None:
    assert client.post("/predict/eta", json={"items": []}, headers=AUTH).status_code == 422
    assert client.post("/predict/eta", json={"items": [ITEM] * 101}, headers=AUTH).status_code == 422
    assert (
        client.post("/predict/eta", json={"items": [{**ITEM, "hour": 24}]}, headers=AUTH).status_code == 422
    )
    assert (
        client.post("/predict/eta", json={"items": [{**ITEM, "extra": 1}]}, headers=AUTH).status_code == 422
    )
