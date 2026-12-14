"""Unified error responses: every error body is `{"detail": str, "code": str, ...}`.

- `detail` stays a human-readable string, so existing clients that show `data.detail` keep working.
- `code` is a stable, machine-readable identifier derived from the HTTP status (see `STATUS_CODES`).
- Extra structured data sits beside them: `issues` (Prompt Bridge parse) or `errors` (request validation).
"""
from __future__ import annotations

import logging
from typing import Any, Dict

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("mentorion.errors")

STATUS_CODES: Dict[int, str] = {
    400: "bad_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    413: "payload_too_large",
    415: "unsupported_media_type",
    422: "validation_error",
    429: "rate_limited",
    500: "internal_error",
    502: "upstream_error",
    503: "service_unavailable",
}


def error_code(status: int) -> str:
    return STATUS_CODES.get(status, "internal_error" if status >= 500 else "error")


def error_body(status: int, detail: Any) -> Dict[str, Any]:
    """Normalize any HTTPException detail (str, dict, list, None) into the unified shape."""
    body: Dict[str, Any] = {"code": error_code(status)}
    if isinstance(detail, dict):
        extra = dict(detail)
        message = extra.pop("message", None) or extra.pop("detail", None)
        body["detail"] = str(message) if message else "Request failed"
        if "code" in extra:
            body["code"] = str(extra.pop("code"))
        body.update(jsonable_encoder(extra))
    elif isinstance(detail, list):
        body["detail"] = "Request failed"
        body["errors"] = jsonable_encoder(detail)
    else:
        body["detail"] = str(detail) if detail else "Request failed"
    return body


def _format_validation_error(err: Dict[str, Any]) -> Dict[str, Any]:
    loc = [str(p) for p in err.get("loc", ()) if p not in ("body",)]
    return {"field": ".".join(loc), "message": str(err.get("msg", ""))}


async def _http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content=error_body(exc.status_code, exc.detail),
        headers=getattr(exc, "headers", None),
    )


async def _validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [_format_validation_error(e) for e in exc.errors()]
    first = errors[0] if errors else None
    detail = f"{first['field']}: {first['message']}" if first and first["field"] else (first or {}).get("message", "Invalid request")
    return JSONResponse(
        status_code=422,
        content={"detail": detail, "code": "validation_error", "errors": errors},
    )


async def _unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Internal server error", "code": "internal_error"})


def register_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(StarletteHTTPException, _http_exception_handler)
    app.add_exception_handler(HTTPException, _http_exception_handler)
    app.add_exception_handler(RequestValidationError, _validation_exception_handler)
    app.add_exception_handler(Exception, _unhandled_exception_handler)
