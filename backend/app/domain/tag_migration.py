"""One-time startup conversion from folder-like categories to tags. Non-destructive: the old columns stay.

- Notes: `tags` in the source file's frontmatter first, otherwise the last segment of the old category.
- Questions without a note: the last segment of their old category. Linked questions store nothing.
- Study completions: their note's tags (kept as a snapshot for when the note is deleted).
With a tag list, only listed tags are assigned; anything else stays untagged for the user to fill in.
"""

from __future__ import annotations

from pathlib import Path
from typing import List, Optional

from sqlalchemy.orm import Session

from ..db.models import (
    Note as DBNote,
    NoteQuestion as DBNoteQuestion,
    Question as DBQuestion,
    StudyCompletion as DBStudyCompletion,
)
from .fsrs_migration import _applied, _mark
from .schema_source import parse_simple_yaml_frontmatter
from .tags import resolve_tags, sync_tag_definitions

CATEGORY_MIGRATION = "category_to_tags"
_NOT_A_TOPIC = {"general", "other", "practice", "uncategorized"}


def _from_category(db: Session, category: Optional[str]) -> List[str]:
    parts = [p.strip() for p in (category or "").replace("\\", "/").split("/") if p.strip()]
    if not parts or parts[-1].casefold() in _NOT_A_TOPIC:
        return []
    return resolve_tags(db, [parts[-1]])[0]


def _from_file(db: Session, file_path: Optional[str]) -> List[str]:
    try:
        raw = Path(file_path or "").expanduser().read_text(encoding="utf-8")
    except OSError:
        return []
    return resolve_tags(db, parse_simple_yaml_frontmatter(raw)[0].get("tags"))[0]


def run_tag_migration(db: Session) -> dict[str, int]:
    if _applied(db, CATEGORY_MIGRATION):
        return {}
    notes = db.query(DBNote).all()
    seen_folders: set[Path] = set()
    for note in notes:
        folder = Path(note.file_path).expanduser().parent if note.file_path else None
        # Bundles of one source share the grandparent folder, so each list is looked up once.
        if folder is not None and folder.parent not in seen_folders:
            seen_folders.add(folder.parent)
            sync_tag_definitions(db, str(folder))
    for note in notes:
        if not note.tags:
            note.tags = _from_file(db, note.file_path) or _from_category(db, note.legacy_category)

    linked = {qid for (qid,) in db.query(DBNoteQuestion.question_id).join(DBNote, DBNote.id == DBNoteQuestion.note_id)}
    questions = [q for q in db.query(DBQuestion).all() if q.id not in linked and not q.tags]
    for q in questions:
        q.tags = _from_category(db, q.legacy_category)

    tags_by_note = {n.id: n.tags for n in notes}
    completions = db.query(DBStudyCompletion).all()
    for c in completions:
        c.tags = tags_by_note[c.note_id] if c.note_id in tags_by_note else _from_category(db, c.legacy_category)

    _mark(db, CATEGORY_MIGRATION)
    db.commit()
    return {"notes": len(notes), "questions": len(questions), "completions": len(completions)}
