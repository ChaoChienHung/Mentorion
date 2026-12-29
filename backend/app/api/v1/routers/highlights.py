from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Response
from sqlalchemy.orm import Session

from ....db.dependency import get_db
from ....db.models import Note as DBNote, NoteHighlight as DBHighlight, User as DBUser
from ....schemas.highlight import HighlightResponse, HighlightWrite
from ..dependencies import get_current_user_optional
from .helpers import _utc_now_iso

router = APIRouter()

HighlightId = Annotated[str, Path(pattern=r"^[A-Za-z0-9-]{1,64}$")]


def _require_note(db: Session, user: DBUser, note_id: int) -> None:
    owned = db.query(DBNote.id).filter(DBNote.id == note_id, DBNote.user_id == user.id).first()
    if owned is None:
        raise HTTPException(status_code=404, detail="Note not found")


@router.get("/library/notes/{note_id}/highlights", response_model=list[HighlightResponse])
def list_highlights(
    note_id: int,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Oldest first, so a newer highlight is drawn over an older one."""
    _require_note(db, current_user, note_id)
    return (
        db.query(DBHighlight)
        .filter(DBHighlight.note_id == note_id)
        .order_by(DBHighlight.created_at, DBHighlight.id)
        .all()
    )


@router.put("/library/notes/{note_id}/highlights/{highlight_id}", response_model=HighlightResponse)
def save_highlight(
    note_id: int,
    highlight_id: HighlightId,
    payload: HighlightWrite,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Adds or changes one highlight. The page picks the id; saving one at a time keeps two open pages from erasing each other's."""
    _require_note(db, current_user, note_id)
    row = db.get(DBHighlight, (note_id, highlight_id))
    if row is None:
        row = DBHighlight(note_id=note_id, id=highlight_id, created_at=_utc_now_iso())
        db.add(row)
    for field, value in payload.model_dump().items():
        setattr(row, field, value)
    db.commit()
    db.refresh(row)
    return row


@router.delete("/library/notes/{note_id}/highlights/{highlight_id}", status_code=204)
def delete_highlight(
    note_id: int,
    highlight_id: HighlightId,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Deleting one that another page already deleted is not an error."""
    _require_note(db, current_user, note_id)
    row = db.get(DBHighlight, (note_id, highlight_id))
    if row is not None:
        db.delete(row)
        db.commit()
    return Response(status_code=204)
