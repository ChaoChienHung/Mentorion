from __future__ import annotations

from typing import Optional
from pydantic import BaseModel, Field

from .tags import TagList


class SchemaMappingRequest(BaseModel):
    source_dir: str
    schema_name: Optional[str] = None
    id_field: str = "id"
    title_field: str = "title"
    summary_field: str = "summary"
    tags_field: str = "tags"
    review_field: str = "review"
    filename_pattern: str = "*.md"
    only_fresh: bool = True
    create_tasks: bool = False


class ScheduleFromLibraryRequest(BaseModel):
    note_id: int
    type: str = "new"
    pattern: str = "C"
    first_date: str
    time_start: Optional[str] = None
    time_end: Optional[str] = None


class PracticeLogRequest(BaseModel):
    note_id: Optional[int] = None
    scheduled_date: Optional[str] = None
    questions_answered: int = 0
    title: Optional[str] = None


class MarkReviewedRequest(BaseModel):
    source_doc_id: str
    # Legacy SM-2 0-5 score (Nexus sends 4); converted to a four-level grade (0-1 -> 1, 2-3 -> 2, 4 -> 3, 5 -> 4).
    grade: int = Field(default=4, ge=0, le=5)
    # Four-level grade (1 忘了, 2 困難, 3 記得, 4 簡單); wins over `grade` when given.
    rating: Optional[int] = Field(default=None, ge=1, le=4)
    feedback: str = "Reviewed in Nexus"


class SchemaSourceCreate(BaseModel):
    name: str
    source_dir: str
    schema_name: str = "nexus"
    default_pattern: str = "C"
    only_fresh: bool = True


class UpdateNotePathRequest(BaseModel):
    file_path: str


class PickPathRequest(BaseModel):
    mode: str = "folder"  # "folder" | "file"


class LibraryNoteUpdate(BaseModel):
    title: Optional[str] = None
    tags: Optional[TagList] = None
    content: Optional[str] = None


class NoteImageResponse(BaseModel):
    """`path` is relative to the note, ready for `![caption](path)`."""

    path: str
