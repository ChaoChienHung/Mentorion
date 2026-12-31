"""Unchanged JSON is not sent twice."""

from fastapi import FastAPI
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import PlainTextResponse
from fastapi.testclient import TestClient

from backend.app.core.etag import JsonEtagMiddleware


def _client(data: dict) -> TestClient:
    app = FastAPI()
    app.add_middleware(JsonEtagMiddleware)
    app.add_middleware(GZipMiddleware, minimum_size=100)

    @app.get("/data")
    def read():
        return data

    @app.post("/data")
    def write():
        return data

    @app.get("/text")
    def text():
        return PlainTextResponse("hello")

    return TestClient(app)


def test_same_data_answers_304_without_a_body():
    client = _client({"text": "a" * 500})
    first = client.get("/data")
    assert first.status_code == 200
    assert first.headers["content-encoding"] == "gzip"
    assert first.headers["cache-control"] == "private, no-cache"

    again = client.get("/data", headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304
    assert again.content == b""
    assert again.headers["etag"] == first.headers["etag"]


def test_changed_data_is_sent():
    data = {"n": 1}
    client = _client(data)
    etag = client.get("/data").headers["etag"]
    data["n"] = 2
    changed = client.get("/data", headers={"If-None-Match": etag})
    assert changed.status_code == 200
    assert changed.json() == {"n": 2}
    assert changed.headers["etag"] != etag


def test_only_json_reads_are_tagged():
    client = _client({"n": 1})
    assert "etag" not in client.post("/data").headers
    assert "etag" not in client.get("/text").headers
    assert "etag" not in client.get("/missing").headers


def test_the_app_uses_it():
    from backend.app.main import app

    assert any(m.cls is JsonEtagMiddleware for m in app.user_middleware)
