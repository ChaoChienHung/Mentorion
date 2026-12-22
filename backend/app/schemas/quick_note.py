"""Quick Notes (快速筆記) schemas: loose Markdown notes that are never scheduled or quizzed."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_TITLE_LENGTH = 200


def _clean_title(value: Optional[str]) -> str:
    title = " ".join((value or "").split())
    if not title:
        raise ValueError("title cannot be empty")
    if len(title) > MAX_TITLE_LENGTH:
        raise ValueError(f"title must be at most {MAX_TITLE_LENGTH} characters")
    return title


class QuickNoteCreate(BaseModel):
    title: str
    content: str = ""
    pinned: bool = False

    _title = field_validator("title")(_clean_title)


class QuickNoteUpdate(BaseModel):
    """Omitted fields stay as they are. ``base_content`` is the text the editor started from."""

    title: Optional[str] = None
    content: Optional[str] = None
    pinned: Optional[bool] = None
    base_content: Optional[str] = Field(
        default=None,
        description="When sent with `content`, a mismatch with the stored text is refused with 409.",
    )

    _title = field_validator("title")(_clean_title)


class QuickNoteResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    content: str
    pinned: bool
    created_at: str
    updated_at: str
