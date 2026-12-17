"""Task request schemas."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel


class TaskDateUpdate(BaseModel):
    """Move one pending task to another day (past dates allowed, e.g. to back-fill Daily Study Mode debt)."""

    scheduled_date: date


class TaskDateUpdateResponse(BaseModel):
    id: int
    scheduled_date: date


class NoteStatusUpdate(BaseModel):
    """複習中 (active) / 封存 (archived). Archiving hides pending tasks; un-archiving resumes them as they were."""

    status: Literal["active", "archived"]


class NoteStatusResponse(BaseModel):
    id: int
    status: Literal["active", "archived"]
    tasks_changed: int
