from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session

from ....db.dependency import get_db
from ....db.models import QuickNote as DBQuickNote, User as DBUser
from ....schemas.quick_note import QuickNoteCreate, QuickNoteResponse, QuickNoteUpdate
from ....schemas.sync import DeleteQuickNoteOp, PinQuickNoteOp, QuickNoteOp, SaveQuickNoteOp
from ..dependencies import get_current_user_optional
from .helpers import _utc_now_iso

router = APIRouter()


def _get_owned(db: Session, user: DBUser, note_id: int) -> DBQuickNote:
    note = (
        db.query(DBQuickNote)
        .filter(DBQuickNote.id == note_id, DBQuickNote.user_id == user.id)
        .first()
    )
    if note is None:
        raise HTTPException(status_code=404, detail="Quick note not found")
    return note


@router.get("/quick-notes", response_model=list[QuickNoteResponse])
def list_quick_notes(
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Pinned notes first, then the most recently edited."""
    return (
        db.query(DBQuickNote)
        .filter(DBQuickNote.user_id == current_user.id)
        .order_by(DBQuickNote.pinned.desc(), DBQuickNote.updated_at.desc(), DBQuickNote.id.desc())
        .all()
    )


@router.post("/quick-notes", response_model=QuickNoteResponse, status_code=201)
def create_quick_note(
    payload: QuickNoteCreate,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    now = _utc_now_iso()
    note = DBQuickNote(
        user_id=current_user.id, created_at=now, updated_at=now, **payload.model_dump()
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    return note


@router.patch("/quick-notes/{note_id}", response_model=QuickNoteResponse)
def update_quick_note(
    note_id: int,
    payload: QuickNoteUpdate,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Update only the fields that are sent. Pinning alone does not change ``updated_at``."""
    note = _get_owned(db, current_user, note_id)
    if (
        payload.content is not None
        and payload.base_content is not None
        and payload.base_content != note.content
    ):
        raise HTTPException(status_code=409, detail="This note was changed elsewhere")

    edited = False
    for field in ("title", "content"):
        value = getattr(payload, field)
        if value is not None and value != getattr(note, field):
            setattr(note, field, value)
            edited = True
    if payload.pinned is not None:
        note.pinned = payload.pinned
    if edited:
        note.updated_at = _utc_now_iso()
    db.commit()
    db.refresh(note)
    return note


@router.delete("/quick-notes/{note_id}", status_code=204)
def delete_quick_note(
    note_id: int,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    db.delete(_get_owned(db, current_user, note_id))
    db.commit()
    return Response(status_code=204)


def _find(db: Session, user_id: int, created_at: str) -> DBQuickNote | None:
    return (
        db.query(DBQuickNote)
        .filter(DBQuickNote.user_id == user_id, DBQuickNote.created_at == created_at)
        .order_by(DBQuickNote.id)
        .first()
    )


def _save_offline(db: Session, user_id: int, op: SaveQuickNoteOp) -> bool:
    created_at, title, conflict = op.created_at, op.title, False
    while (note := _find(db, user_id, created_at)) is not None:
        if op.base_content is not None and note.content in (op.base_content, op.content):
            note.title, note.content, note.pinned, note.updated_at = title, op.content, op.pinned, op.updated_at
            return conflict
        # Changed here meanwhile: keep both. The copy's time is one microsecond later, so the next edit from that
        # device, which starts from the text of the copy, finds the copy again.
        conflict = True
        created_at = (datetime.fromisoformat(created_at) + timedelta(microseconds=1)).isoformat()
        title = f"{op.title[:190]} (2)"
    # New, or deleted here after the device last saw it: what was written stays.
    db.add(
        DBQuickNote(
            user_id=user_id,
            title=title,
            content=op.content,
            pinned=op.pinned,
            created_at=created_at,
            updated_at=op.updated_at,
        )
    )
    return conflict


def apply_offline_quick_note(db: Session, user_id: int, op: QuickNoteOp) -> bool:
    """Applies one operation of an offline device without committing; True when both sides had changed the note."""
    if isinstance(op, SaveQuickNoteOp):
        return _save_offline(db, user_id, op)
    note = _find(db, user_id, op.created_at)
    if note is None:
        return False
    if isinstance(op, PinQuickNoteOp):
        note.pinned = op.pinned
    elif isinstance(op, DeleteQuickNoteOp):
        if note.content != op.base_content:
            return True
        db.delete(note)
    return False
