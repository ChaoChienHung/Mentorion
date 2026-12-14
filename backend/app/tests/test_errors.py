"""Unified error body {detail: str, code: str, ...} for HTTP, validation and unhandled errors."""
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel

from backend.app.core.errors import error_body, register_error_handlers


def _app() -> TestClient:
    app = FastAPI()
    register_error_handlers(app)

    class Body(BaseModel):
        count: int

    @app.get("/missing")
    def missing():
        raise HTTPException(status_code=404, detail="Note not found")

    @app.get("/structured")
    def structured():
        raise HTTPException(status_code=422, detail={"message": "Reply validation failed.", "issues": [{"index": 1}]})

    @app.post("/validate")
    def validate(body: Body):
        return body

    @app.get("/boom")
    def boom():
        raise RuntimeError("secret internals")

    return TestClient(app, raise_server_exceptions=False)


def test_http_exception_keeps_string_detail_and_adds_code():
    res = _app().get("/missing")
    assert res.status_code == 404
    assert res.json() == {"detail": "Note not found", "code": "not_found"}


def test_structured_detail_is_flattened():
    res = _app().get("/structured")
    assert res.json() == {"detail": "Reply validation failed.", "code": "validation_error", "issues": [{"index": 1}]}


def test_request_validation_error_has_readable_detail_and_field_errors():
    res = _app().post("/validate", json={"count": "many"})
    body = res.json()
    assert res.status_code == 422
    assert body["code"] == "validation_error"
    assert isinstance(body["detail"], str) and body["detail"].startswith("count:")
    assert body["errors"][0]["field"] == "count"


def test_unhandled_exception_hides_internals():
    res = _app().get("/boom")
    assert res.status_code == 500
    assert res.json() == {"detail": "Internal server error", "code": "internal_error"}


def test_unknown_route_uses_same_shape():
    res = _app().get("/nope")
    assert res.json()["code"] == "not_found"


def test_error_body_for_list_detail():
    assert error_body(400, [{"x": 1}]) == {"code": "bad_request", "detail": "Request failed", "errors": [{"x": 1}]}
