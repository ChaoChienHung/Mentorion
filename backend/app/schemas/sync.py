"""Offline sync contract (docs/specs/phone-access-spec.md): a device sends what was done and when, never schedules."""

from __future__ import annotations

from typing import Annotated, Any, Dict, List, Literal, Optional, Union

from pydantic import BaseModel, Field, NaiveDatetime, field_validator

from .library import PracticeLogRequest
from .quick_note import QuickNoteResponse
from .quiz import QuestionAttemptRequest

# Bump when a device running an older page could no longer sync safely; the frontend holds the same number
# (`frontend/src/offline/mentorion.ts`, checked by test_sync.py).
SYNC_VERSION = 1


class _Op(BaseModel):
    # The device's local wall-clock time, like every other timestamp in the database.
    at: NaiveDatetime


class AttemptOp(_Op):
    kind: Literal["attempt"]
    payload: QuestionAttemptRequest


class AcceptBlanksOp(_Op):
    kind: Literal["accept_blanks"]
    question_id: str = Field(min_length=1)
    user_blanks: List[str] = Field(min_length=1)


class CompleteTaskPayload(BaseModel):
    """Same fields as `POST /tasks/{id}/complete`."""

    rating: Optional[int] = Field(default=None, ge=1, le=4)
    nextIntervalDays: Optional[int] = Field(default=None, ge=1, le=180)
    anchorOption: Literal["A", "B"] = "B"
    actualDate: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class CompleteTaskOp(_Op):
    kind: Literal["complete_task"]
    task_id: int
    # Shown to the user when the task no longer exists.
    title: str = ""
    payload: CompleteTaskPayload


class PracticeLogOp(_Op):
    kind: Literal["practice_log"]
    payload: PracticeLogRequest


class _QuickNoteOp(_Op):
    # Names the note: the device creates notes before any id exists. UTC, to the microsecond, like `quick_notes`.
    created_at: str = Field(min_length=19, max_length=40)


class SaveQuickNoteOp(_QuickNoteOp):
    kind: Literal["quick_note_save"]
    title: str
    content: str
    pinned: bool = False
    updated_at: str = Field(min_length=19, max_length=40)
    # The text the edit started from; `None` for a new note.
    base_content: Optional[str] = None

    @field_validator("title")
    @classmethod
    def _fit_title(cls, value: str) -> str:
        # Refusing it would hold back every other record in the batch.
        return value.strip()[:200] or "Untitled"


class PinQuickNoteOp(_QuickNoteOp):
    kind: Literal["quick_note_pin"]
    pinned: bool


class DeleteQuickNoteOp(_QuickNoteOp):
    kind: Literal["quick_note_delete"]
    title: str = ""
    base_content: str


QuickNoteOp = Union[SaveQuickNoteOp, PinQuickNoteOp, DeleteQuickNoteOp]
SyncOp = Annotated[
    Union[AttemptOp, AcceptBlanksOp, CompleteTaskOp, PracticeLogOp, SaveQuickNoteOp, PinQuickNoteOp, DeleteQuickNoteOp],
    Field(discriminator="kind"),
]


class SyncBatchIn(BaseModel):
    id: str = Field(min_length=8, max_length=64)
    ops: List[SyncOp] = Field(min_length=1, max_length=1000)


class SyncRequest(BaseModel):
    version: int
    library_hash: Optional[str] = None
    batch: Optional[SyncBatchIn] = None


class SyncHello(BaseModel):
    version: int


class SkippedOp(BaseModel):
    reason: Literal["task_already_done", "task_gone", "question_gone", "quick_note_conflict"]
    title: str = ""


class NotePicture(BaseModel):
    url: str
    version: str


class SyncLibrary(BaseModel):
    """The large part that rarely changes; sent only when its hash differs from the device's."""

    note_contents: Dict[int, str]
    # Questions in review, in creation order, without parameterized ones.
    questions: List[Dict[str, Any]]
    pictures: List[NotePicture]


class SyncState(BaseModel):
    """What the matching GET endpoints return, minus note text."""

    notes: List[Dict[str, Any]]
    tasks: List[Dict[str, Any]]
    stats: Dict[str, Any]
    daily_mode: Dict[str, Any]
    tags: Dict[str, Any]
    mastery: Dict[str, Dict[str, Any]]
    highlights: Dict[int, List[Dict[str, Any]]]
    # Parameterized questions with numbers filled in for this download.
    variable_questions: List[Dict[str, Any]]
    # Its presence also tells a device that this computer accepts the quick note operations.
    quick_notes: List[QuickNoteResponse]


class SyncResponse(BaseModel):
    version: int
    skipped: List[SkippedOp] = Field(default_factory=list)
    library_hash: str
    library: Optional[SyncLibrary] = None
    state: SyncState
