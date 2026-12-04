from fastapi.testclient import TestClient

from app.main import create_app

from conftest import make_settings


def test_health_reports_names_only():
    with TestClient(create_app(make_settings())) as client:
        res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True and body["ready"] is True and body["sessions"] == 0
    assert set(body) == {"ok", "ready", "engine", "model", "device", "diarize", "sessions"}
    assert "secret" not in str(body).lower()
