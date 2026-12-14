from fastapi.testclient import TestClient

from backend.app.api.v1 import dependencies
from backend.app.api.v1.dependencies import limiter
from backend.app.core.rate_limiter import SlidingWindowRateLimiter
from backend.app.main import app


def test_over_limit_returns_429_not_500(monkeypatch):
    small = SlidingWindowRateLimiter(limit=2, window_sec=60)
    monkeypatch.setattr(dependencies, "limiter", small)
    client = TestClient(app, raise_server_exceptions=False)

    assert client.get("/health").status_code == 200
    assert client.get("/health").status_code == 200
    res = client.get("/health")
    assert res.status_code == 429
    assert res.json() == {"detail": "Too many requests", "code": "rate_limited"}
    assert res.headers["Retry-After"] == "60"


def test_shared_limiter_still_allows_normal_traffic():
    limiter.store.clear()
    client = TestClient(app)
    assert client.get("/health").status_code == 200
