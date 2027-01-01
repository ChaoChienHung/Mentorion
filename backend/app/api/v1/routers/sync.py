"""Offline sync (docs/specs/phone-access-spec.md): apply a device's batch once, then return a fresh snapshot."""

from __future__ import annotations

import hashlib
import json

from fastapi import APIRouter, Depends, HTTPException
from fastapi.encoders import jsonable_encoder
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ....db.dependency import get_db
from ....db.models import (
    JournalEvent as DBJournalEvent,
    Note as DBNote,
    NoteHighlight as DBHighlight,
    QuestionMastery as DBQuestionMastery,
    StudyCompletion as DBStudyCompletion,
    SyncBatch as DBSyncBatch,
    Task as DBTask,
    User as DBUser,
)
from ....domain.library_layout import note_pictures
from ....domain.question_bank import load_question_bank, question_text
from ....domain.quiz_engine import serve_question_dict
from ....domain.tags import list_tags
from ....schemas.highlight import HighlightResponse
from ....schemas.sync import (
    SYNC_VERSION,
    AcceptBlanksOp,
    AttemptOp,
    CompleteTaskOp,
    DeleteQuickNoteOp,
    PinQuickNoteOp,
    PracticeLogOp,
    SaveQuickNoteOp,
    SkippedOp,
    SyncBatchIn,
    SyncHello,
    SyncLibrary,
    SyncOp,
    SyncRequest,
    SyncResponse,
    SyncState,
)
from ..dependencies import get_current_user_optional
from .helpers import _utc_now_iso
from .quick_notes import apply_offline_quick_note, list_quick_notes
from .quiz import _mastery_dict, apply_offline_attempt, apply_offline_blanks
from .tasks import complete_task, get_daily_mode, get_notes, get_stats, get_tasks, log_practice

router = APIRouter()


def _apply_op(db: Session, user_id: int, op: SyncOp) -> SkippedOp | None:
    at = op.at.isoformat()
    if isinstance(op, AttemptOp):
        apply_offline_attempt(db, user_id, op.payload, at)
    elif isinstance(op, AcceptBlanksOp):
        if not apply_offline_blanks(db, user_id, op.question_id, op.user_blanks, at):
            return SkippedOp(reason="question_gone")
    elif isinstance(op, CompleteTaskOp):
        task = (
            db.query(DBTask).join(DBNote).filter(DBTask.id == op.task_id, DBNote.user_id == user_id).first()
        )
        if task is None or task.is_completed:
            title = op.title or f"#{op.task_id}"
            db.add(
                DBJournalEvent(
                    user_id=user_id,
                    type="review_done",
                    title=f"離線完成（未計入）: {title}",
                    remarks="電腦上已完成、清除或刪除這個任務，排程以電腦為準",
                    event_date=at[:10],
                    note_id=task.note_id if task else None,
                    created_at=at,
                )
            )
            return SkippedOp(reason="task_already_done" if task else "task_gone", title=title)
        complete_task(db, user_id, op.task_id, op.payload.model_dump(exclude_none=True), at)
    elif isinstance(op, PracticeLogOp):
        payload = op.payload
        note = db.query(DBNote).filter(DBNote.id == payload.note_id, DBNote.user_id == user_id).first()
        if payload.note_id is not None and note is None:
            # The note is gone: keep the work in the statistics, like deleting a note afterwards does.
            db.add(
                DBStudyCompletion(
                    user_id=user_id,
                    task_type="practice",
                    scheduled_date=(payload.scheduled_date or "").strip() or at[:10],
                    completed_at=at,
                    tags=[],
                    duration_minutes=30,
                    questions_answered=max(0, payload.questions_answered),
                )
            )
        else:
            log_practice(db, user_id, payload, at)
    elif isinstance(op, (SaveQuickNoteOp, PinQuickNoteOp, DeleteQuickNoteOp)):
        if apply_offline_quick_note(db, user_id, op):
            return SkippedOp(reason="quick_note_conflict", title=getattr(op, "title", ""))
    return None


def apply_batch(db: Session, user_id: int, batch: SyncBatchIn) -> list[SkippedOp]:
    """Applies the batch and its id in one transaction; a known id changes nothing and returns the first answer."""
    row = DBSyncBatch(id=batch.id, user_id=user_id, applied_at=_utc_now_iso(), result={})
    db.add(row)
    try:
        # Written first: it takes SQLite's write lock, so a resend that arrives meanwhile waits and then fails here.
        db.flush()
    except IntegrityError:
        db.rollback()
        known = db.get(DBSyncBatch, batch.id)
        if known is None or known.user_id != user_id:
            raise HTTPException(status_code=409, detail="This batch id is already in use.")
        return [SkippedOp.model_validate(s) for s in (known.result or {}).get("skipped", [])]
    try:
        skipped = []
        for op in batch.ops:
            result = _apply_op(db, user_id, op)
            db.flush()
            if result:
                skipped.append(result)
        row.result = {"skipped": [s.model_dump() for s in skipped]}
        db.commit()
    except Exception:
        db.rollback()
        raise
    return skipped


def _snapshot(db: Session, user: DBUser) -> tuple[SyncLibrary, SyncState]:
    notes = get_notes(db=db, current_user=user)
    files = {n["id"]: n["file_path"] for n in notes}
    contents = {n["id"]: n.pop("content") or "" for n in notes}
    tasks = get_tasks(date=None, noteId=None, overdue=None, hideArchived="1", db=db, current_user=user)
    for task in tasks:
        task.pop("note_content", None)
    questions = [q.model_dump(mode="json") for q in load_question_bank(db) if q.status != "archived"]
    highlights: dict[int, list] = {}
    for row in (
        db.query(DBHighlight)
        .join(DBNote, DBNote.id == DBHighlight.note_id)
        .filter(DBNote.user_id == user.id)
        .order_by(DBHighlight.created_at, DBHighlight.id)
    ):
        highlights.setdefault(row.note_id, []).append(HighlightResponse.model_validate(row).model_dump())
    mastery = db.query(DBQuestionMastery).filter(DBQuestionMastery.user_id == user.id)
    pictures = {p["url"]: p for nid, text in contents.items() for p in note_pictures(nid, [files[nid]], text)}
    for q in questions:
        linked = [nid for nid in q["note_ids"] if nid in files]
        if linked:
            for p in note_pictures(linked[0], [files[nid] for nid in linked], question_text(q)):
                pictures.setdefault(p["url"], p)
    library = SyncLibrary(
        note_contents=contents,
        questions=[q for q in questions if not q.get("variables")],
        pictures=list(pictures.values()),
    )
    state = SyncState(
        notes=notes,
        tasks=tasks,
        stats=jsonable_encoder(get_stats(tags=None, db=db, current_user=user)),
        daily_mode=jsonable_encoder(get_daily_mode(db=db, current_user=user)),
        tags=jsonable_encoder(list_tags(db, user.id)),
        mastery={row.question_id: {**_mastery_dict(row), "note_id": row.note_id} for row in mastery},
        highlights=highlights,
        variable_questions=[serve_question_dict(q) for q in questions if q.get("variables")],
        quick_notes=list_quick_notes(db=db, current_user=user),
    )
    return library, state


@router.get("/sync", response_model=SyncHello)
def sync_hello():
    """Lets a device check that this computer answers and speaks the same version."""
    return SyncHello(version=SYNC_VERSION)


@router.post("/sync", response_model=SyncResponse)
def sync(
    payload: SyncRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    if payload.version != SYNC_VERSION:
        raise HTTPException(status_code=409, detail={"message": "Sync version differs.", "code": "sync_version"})
    skipped = apply_batch(db, current_user.id, payload.batch) if payload.batch else []
    library, state = _snapshot(db, current_user)
    digest = hashlib.sha256(json.dumps(library.model_dump(), sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return SyncResponse(
        version=SYNC_VERSION,
        skipped=skipped,
        library_hash=digest,
        library=None if digest == payload.library_hash else library,
        state=state,
    )
