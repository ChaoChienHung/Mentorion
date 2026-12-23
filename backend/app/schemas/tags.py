"""Tags: the one classification of notes and questions (1-3 per item, the first is the main tag)."""

from __future__ import annotations

from typing import Annotated, Dict, List

from pydantic import BaseModel, Field

MAX_TAGS = 3
# Filter / statistics keys that are not real tags (tag ids never start with "_").
UNTAGGED = "__untagged__"
MIXED_PRACTICE = "__practice__"

TagList = Annotated[List[str], Field(max_length=MAX_TAGS)]


class TagItem(BaseModel):
    id: str
    labels: Dict[str, str] = Field(default_factory=dict)
    description: str = ""
    note_count: int = 0


class TagListResponse(BaseModel):
    # True when a synced source defines a tag list: only those tags are accepted.
    fixed: bool
    max_per_item: int = MAX_TAGS
    tags: List[TagItem]
