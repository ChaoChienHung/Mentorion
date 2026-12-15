from __future__ import annotations

from typing import Optional
from pydantic import BaseModel, Field


class SchemaMappingRequest(BaseModel):
    source_dir: str
    schema_name: Optional[str] = None
    id_field: str = "id"
    title_field: str = "title"
    summary_field: str = "summary"
    category_field: str = "category"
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
    grade: int = 4
    feedback: str = "Reviewed in Nexus"


class SchemaSourceCreate(BaseModel):
    name: str
    source_dir: str
    schema_name: str = "nexus"
    default_pattern: str = "C"
    only_fresh: bool = True


class UpdateNotePathRequest(BaseModel):
    file_path: str


class EaseFactorUpdateRequest(BaseModel):
    ease_factor: float = Field(..., ge=1.3, le=3.0)


class PickPathRequest(BaseModel):
    mode: str = "folder"  # "folder" | "file"


class LibraryNoteUpdate(BaseModel):
    title: Optional[str] = None
    category: Optional[str] = None
    content: Optional[str] = None
