"""Task request schemas."""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel


class TaskDateUpdate(BaseModel):
    """Move one pending task to another day (past dates allowed, e.g. to back-fill Daily Study Mode debt)."""

    scheduled_date: date


class TaskDateUpdateResponse(BaseModel):
    id: int
    scheduled_date: date
