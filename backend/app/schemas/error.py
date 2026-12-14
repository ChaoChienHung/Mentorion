from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field, ConfigDict


class ErrorResponse(BaseModel):
    """Unified error body for every non-2xx response (see `backend/app/core/errors.py`)."""

    model_config = ConfigDict(
        json_schema_extra={"examples": [{"detail": "Too many requests", "code": "rate_limited"}]}
    )

    detail: str = Field(description="Human-readable error detail.")
    code: str = Field(description="Stable machine-readable error code, e.g. not_found, validation_error.")
    errors: Optional[List[Dict[str, Any]]] = Field(
        default=None, description="Request validation errors: [{field, message}]."
    )
    issues: Optional[List[Dict[str, Any]]] = Field(
        default=None, description="Prompt Bridge parse issues: [{index, field, message}]."
    )
