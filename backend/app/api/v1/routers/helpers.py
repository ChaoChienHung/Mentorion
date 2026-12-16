from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy.orm import Session

from ....db.models import (
    Note as DBNote,
    StudyCompletion as DBStudyCompletion,
    Task as DBTask,
)

SM2_GRADUATION_INTERVAL_DAYS = 365
INTERLEAVED_SYSTEM_DOC_ID = "__interleaved_recall__"
STUDY_LOAD_WEIGHTS: dict[str, int] = {"new": 2, "revision": 1, "practice": 1}


def study_load_points(task_type: str) -> int:
    """Canonical Study Load point weight per completed study unit (SSOT)."""
    return STUDY_LOAD_WEIGHTS.get(task_type, 0)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(tzinfo=None).isoformat()


def add_days(date_str: str, days: int) -> str:
    dt = datetime.strptime(date_str, "%Y-%m-%d")
    new_dt = dt + timedelta(days=days)
    return new_dt.strftime("%Y-%m-%d")


def _compute_task_duration_minutes(task: DBTask) -> int:
    if task.time_start and task.time_end:
        try:
            sh, sm = map(int, task.time_start.split(":"))
            eh, em = map(int, task.time_end.split(":"))
            diff = (eh * 60 + em) - (sh * 60 + sm)
            if diff > 0:
                return diff
        except Exception:
            pass
    if task.type == "new":
        return 45
    if task.type == "revision":
        return 20
    if task.type == "practice":
        return 30
    return 0


def _record_study_completion(
    db: Session,
    user_id: int,
    task: DBTask,
    note: DBNote,
    questions_answered: int = 0,
) -> DBStudyCompletion:
    """Idempotently record a completed task in the immutable study_completions ledger."""
    if task.id is not None:
        existing = db.query(DBStudyCompletion).filter(DBStudyCompletion.task_id == task.id).first()
        if existing:
            return existing
    entry = DBStudyCompletion(
        user_id=user_id,
        task_id=task.id,
        note_id=note.id,
        task_type=task.type,
        scheduled_date=task.scheduled_date,
        completed_at=task.completed_at,
        category=note.category or "Other",
        duration_minutes=_compute_task_duration_minutes(task),
        user_rating=task.user_rating,
        revision_number=int(task.revision_number or 0),
        questions_answered=max(0, int(questions_answered or 0)),
    )
    db.add(entry)
    return entry


def _sync_study_completions_for_user(db: Session, user_id: Optional[int] = None) -> None:
    """Backfill any completed tasks missing from study_completions (e.g. legacy rows or seeded DB)."""
    recorded_task_ids = db.query(DBStudyCompletion.task_id).filter(DBStudyCompletion.task_id.isnot(None))
    q = (
        db.query(DBTask, DBNote)
        .join(DBNote, DBTask.note_id == DBNote.id)
        .filter(DBTask.is_completed == 1, ~DBTask.id.in_(recorded_task_ids))
    )
    if user_id is not None:
        q = q.filter(DBNote.user_id == user_id)
    missing = q.order_by(DBTask.id.asc()).all()
    if not missing:
        return
    for task, note in missing:
        _record_study_completion(db, note.user_id, task, note)
    db.commit()


def _detach_completions_for_task_ids(db: Session, task_ids: list[int]) -> None:
    if not task_ids:
        return
    db.query(DBStudyCompletion).filter(DBStudyCompletion.task_id.in_(task_ids)).update(
        {DBStudyCompletion.task_id: None}, synchronize_session=False
    )


def _detach_completions_for_note(db: Session, note_id: int) -> None:
    task_ids = [row[0] for row in db.query(DBTask.id).filter(DBTask.note_id == note_id).all()]
    _detach_completions_for_task_ids(db, task_ids)
    db.query(DBStudyCompletion).filter(DBStudyCompletion.note_id == note_id).update(
        {DBStudyCompletion.note_id: None}, synchronize_session=False
    )


def _advance_note_schedule(
    pattern: str,
    ease_factor: float,
    repetitions: int,
    interval_days: int,
    grade: int,
) -> tuple[float, int, int, bool]:
    """Computes next (ease_factor, repetitions, interval_days, graduated) for Pattern A/B/C."""
    ef = float(ease_factor or 2.5)
    reps = int(repetitions or 0)
    iv = int(interval_days or 0)

    if pattern in ("A", "B"):
        base = 2 if pattern == "A" else 3
        current_n = max(0, reps)
        if iv == 0 or grade == 0:
            next_n = 0
        elif grade == 1:
            next_n = max(0, current_n - 1)
        elif grade in (2, 3):
            next_n = current_n
        else:
            next_n = current_n + 1
        raw_interval_days = base ** next_n
        return ef, next_n, raw_interval_days, raw_interval_days >= SM2_GRADUATION_INTERVAL_DAYS

    # Pattern C (SM-2 Adaptive)
    if grade >= 3:
        if reps == 0:
            raw_interval_days = 1
        elif reps == 1:
            raw_interval_days = 6
        else:
            raw_interval_days = max(1, int(round(max(1, iv) * ef)))
        reps += 1
        graduated = raw_interval_days >= SM2_GRADUATION_INTERVAL_DAYS
    else:
        reps = 0
        raw_interval_days = 1
        graduated = False

    ef = max(1.3, ef + (0.1 - (5 - grade) * (0.08 + (5 - grade) * 0.02)))
    return ef, reps, raw_interval_days, graduated


def _extract_genre_suffix(category: Optional[str]) -> str:
    """Extracts the leaf genre segment from a category path (e.g. 'AI / Computer Vision' -> 'Computer Vision')."""
    parts = [p.strip() for p in (category or "").replace("\\", "/").split("/") if p.strip()]
    return parts[-1] if parts else "Other"
