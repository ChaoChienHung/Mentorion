"""Startup conversions from the SM-2 era to FSRS-5. Non-destructive and idempotent.

- Ratings: SM-2 0-5 scores stored on tasks, completions, review logs and question attempts become
  four-level grades once (0-1 -> 1, 2-3 -> 2, 4 -> 3, 5 -> 4), guarded by `app_migrations`.
- Questions: rows with a score but no stability get S = the old cooldown days (1/3/10/30/90/180), D = 5.
- Notes: Pattern C notes with SM-2 progress but no stability get S / D from interval and ease factor.
- Graduated notes (old >= 365-day rule: no next date, no pending revision) re-enter the 180-day rotation once.
Contract: `docs/specs/review-mode-spec.md` §6.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from ..db.models import AppMigration, Note, QuestionMastery, Task
from . import fsrs
from .note_schedule import note_memory
from .question_schedule import legacy_memory

RATINGS_MIGRATION = "fsrs_four_level_ratings"
GRADUATED_MIGRATION = "fsrs_reinstate_graduated_notes"
LEGACY_GRADUATION_DAYS = 365
INTERLEAVED_SYSTEM_DOC_ID = "__interleaved_recall__"

_SM2_TO_GRADE_SQL = "CASE WHEN {col} <= 1 THEN 1 WHEN {col} <= 3 THEN 2 WHEN {col} = 4 THEN 3 ELSE 4 END"
_RATING_COLUMNS = (
    ("tasks", "user_rating"),
    ("study_completions", "user_rating"),
    ("review_logs", "grade"),
    ("question_attempts", "mastery_rating"),
)


def _applied(db: Session, name: str) -> bool:
    return db.query(AppMigration).filter(AppMigration.name == name).first() is not None


def _mark(db: Session, name: str) -> None:
    db.add(AppMigration(name=name, applied_at=datetime.now().isoformat()))


def convert_legacy_ratings(db: Session) -> dict[str, int]:
    """Once: SM-2 0-5 ratings -> four-level grades. Returns rows changed per table."""
    if _applied(db, RATINGS_MIGRATION):
        return {}
    changed: dict[str, int] = {}
    for table, col in _RATING_COLUMNS:
        res = db.execute(
            text(f"UPDATE {table} SET {col} = {_SM2_TO_GRADE_SQL.format(col=col)} WHERE {col} IS NOT NULL")
        )
        changed[table] = int(res.rowcount or 0)
    _mark(db, RATINGS_MIGRATION)
    db.commit()
    return changed


def backfill_question_memory(db: Session) -> int:
    """Questions practiced before FSRS: S = old cooldown days for the score, D = 5. Only rows without S."""
    rows = (
        db.query(QuestionMastery)
        .filter(QuestionMastery.stability.is_(None), QuestionMastery.mastery_score > 0)
        .all()
    )
    count = 0
    for row in rows:
        memory = legacy_memory(row.mastery_score)
        if memory is None:
            continue
        row.stability = memory.stability
        row.difficulty = memory.difficulty
        row.mastery_score = fsrs.mastery_level(memory)
        if row.next_review_date is None and row.last_practiced_at:
            try:
                last = date.fromisoformat(row.last_practiced_at[:10])
                row.next_review_date = (last + timedelta(days=fsrs.interval_days(memory.stability))).isoformat()
            except ValueError:
                pass
        count += 1
    if count:
        db.commit()
    return count


def backfill_note_memory(db: Session) -> int:
    """Pattern C notes with SM-2 progress (interval > 0) but no FSRS state: convert interval + ease factor."""
    rows = (
        db.query(Note)
        .filter(Note.pattern == "C", Note.stability.is_(None), Note.interval_days > 0)
        .all()
    )
    for note in rows:
        memory = note_memory(None, None, note.interval_days, note.ease_factor)
        if memory is not None:
            note.stability = memory.stability
            note.difficulty = memory.difficulty
    if rows:
        db.commit()
    return len(rows)


def graduated_notes(db: Session) -> list[Note]:
    """Notes the old rule graduated: interval >= 365, no next date and no pending non-practice task."""
    pending = {
        row[0]
        for row in db.query(Task.note_id)
        .filter(Task.is_completed == 0, Task.type != "practice")
        .distinct()
        .all()
    }
    candidates = (
        db.query(Note)
        .filter(
            Note.next_review_date.is_(None),
            Note.interval_days >= LEGACY_GRADUATION_DAYS,
        )
        .all()
    )
    return [
        n
        for n in candidates
        if n.id not in pending and (n.source_doc_id or "") != INTERLEAVED_SYSTEM_DOC_ID
    ]


def reinstate_graduated_notes(db: Session, today: Optional[date] = None) -> int:
    """Once: put graduated notes back into rotation with a revision 180 days after their last review
    (today at the earliest). Returns the number of revision tasks created."""
    if _applied(db, GRADUATED_MIGRATION):
        return 0
    today = today or date.today()
    created = 0
    for note in graduated_notes(db):
        last: Optional[date] = None
        if note.last_reviewed_at:
            try:
                last = date.fromisoformat(note.last_reviewed_at[:10])
            except ValueError:
                last = None
        due = max(today, (last or today) + timedelta(days=fsrs.MAX_INTERVAL_DAYS))
        max_rev = (
            db.query(Task.revision_number)
            .filter(Task.note_id == note.id, Task.type != "practice")
            .order_by(Task.revision_number.desc())
            .first()
        )
        db.add(
            Task(
                note_id=note.id,
                type="revision",
                scheduled_date=due.isoformat(),
                revision_number=(int(max_rev[0]) + 1) if max_rev else 1,
                is_completed=0,
                is_archived=1 if (note.status or "active") == "archived" else 0,
            )
        )
        note.interval_days = fsrs.MAX_INTERVAL_DAYS
        note.next_review_date = due.isoformat()
        created += 1
    _mark(db, GRADUATED_MIGRATION)
    db.commit()
    return created


def run_fsrs_migrations(db: Session) -> dict[str, object]:
    """All startup conversions, in order. Returns what changed (for logs and the dry-run report)."""
    report: dict[str, object] = {"ratings": convert_legacy_ratings(db)}
    report["questions"] = backfill_question_memory(db)
    report["notes"] = backfill_note_memory(db)
    report["reinstated_tasks"] = reinstate_graduated_notes(db)
    return report
