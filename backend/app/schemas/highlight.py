"""Highlights a reader makes in a note. Stored apart from the note, whose text never changes."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

HighlightColor = Literal["yellow", "green", "blue", "pink"]


class HighlightWrite(BaseModel):
    """`prefix` and `suffix` are the text around the quote; they find it again after small edits."""

    quote: str = Field(min_length=1, max_length=20_000)
    prefix: str = Field(default="", max_length=200)
    suffix: str = Field(default="", max_length=200)
    color: HighlightColor


class HighlightResponse(HighlightWrite):
    model_config = ConfigDict(from_attributes=True)

    id: str
