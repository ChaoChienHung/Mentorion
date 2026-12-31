from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_, text
from sqlalchemy.orm import Session

from ....core.config import settings
from ....db.dependency import get_db
from ....db.models import (
    DailyStudySettings as DBDailyStudySettings,
    JournalEvent as DBJournalEvent,
    Note as DBNote,
    Question as DBQuestion,
    QuestionAttempt as DBQuestionAttempt,
    ReviewLog as DBReviewLog,
    StudyCompletion as DBStudyCompletion,
    Task as DBTask,
    User as DBUser,
)
from ....domain.daily_mode import (
    compute_daily_mode_status,
    counting_window,
    daily_mode_points_for_completion,
)
from ....domain.note_kind import note_kind
from ....domain.question_bank import question_ids_by_note, unlink_questions_for_note
from ....domain.schema_source import is_note_editable
from ....schemas.daily_mode import (
    DAILY_PRACTICE_MIN_QUESTIONS,
    DEFAULT_DAILY_TARGET,
    DailyModeSettings,
    DailyModeStatus,
)
from ....schemas.library import PracticeLogRequest, ScheduleFromLibraryRequest
from ....schemas.task import NoteStatusResponse, NoteStatusUpdate, TaskDateUpdate, TaskDateUpdateResponse
from ..dependencies import get_current_user_optional
from .helpers import (
    INTERLEAVED_SYSTEM_DOC_ID,
    _review_note,
    _detach_completions_for_note,
    _detach_completions_for_task_ids,
    _record_study_completion,
    _sync_study_completions_for_user,
    _utc_now_iso,
    add_days,
    note_mastery,
    study_load_points,
    tags_or_422,
)
from ....domain.note_schedule import note_mastery_level
from ....domain.fsrs import GRADE_GOOD, MAX_INTERVAL_DAYS, MAX_MASTERY_LEVEL, clamp_grade
from ....schemas.tags import MIXED_PRACTICE, UNTAGGED

router = APIRouter()


def _tags_text(tags: Optional[List[str]]) -> str:
    return "、".join(tags or []) or "無"


@router.get("/notes")
def get_notes(db: Session = Depends(get_db), current_user: DBUser = Depends(get_current_user_optional)):
    _sync_study_completions_for_user(db, current_user.id)
    sql = """
        SELECT n.id, n.title, n.content, n.tags, n.type, n.pattern,
               n.created_at, n.first_date, n.ease_factor, n.interval_days, n.repetitions,
               n.stability, n.difficulty, n.status,
               n.last_reviewed_at, n.next_review_date, n.file_path, n.source_id, n.source_doc_id,
               (SELECT COUNT(*) FROM study_completions sc WHERE sc.note_id = n.id) as completed_tasks,
               (SELECT COUNT(*) FROM tasks t WHERE t.note_id = n.id AND t.is_completed = 0) as pending_tasks
        FROM notes n
        WHERE n.user_id = :user_id
          AND (n.source_doc_id IS NULL OR n.source_doc_id != :interleaved_id)
        ORDER BY n.created_at DESC
    """
    result = (
        db.execute(
            text(sql),
            {"user_id": current_user.id, "interleaved_id": INTERLEAVED_SYSTEM_DOC_ID},
        )
        .mappings()
        .all()
    )
    linked_qids = question_ids_by_note(db, current_user.id)
    notes_out = []
    for r in result:
        item = dict(r)
        item["tags"] = json.loads(item["tags"] or "[]")
        item["question_ids"] = linked_qids.get(item["id"], [])
        item["status"] = item.get("status") or "active"
        item["mastery_level"] = note_mastery_level(
            item.get("pattern"), item.get("stability"), item.get("difficulty"),
            item.get("interval_days"), item.get("ease_factor"),
        )
        item["kind"] = note_kind(item.get("file_path"))
        item["is_editable"] = is_note_editable(
            item.get("source_id"),
            item.get("source_doc_id"),
            item.get("file_path"),
            settings.LIBRARY_DIR,
        )
        notes_out.append(item)
    return notes_out


@router.post("/notes", status_code=201)
def create_note_endpoint(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    title = payload.get("title")
    content = payload.get("content", "")
    tags = tags_or_422(db, payload.get("tags"))
    type_val = payload.get("type", "new")
    pattern = payload.get("pattern", "C")
    first_date = payload.get("first_date")
    time_start = payload.get("time_start")
    time_end = payload.get("time_end")

    if not title:
        raise HTTPException(status_code=400, detail="Title is required.")

    now_str = datetime.now().isoformat()
    target_date = first_date if first_date else now_str.split("T")[0]

    db_note = DBNote(
        user_id=current_user.id,
        title=title,
        content=content,
        tags=tags,
        type=type_val,
        pattern=pattern,
        created_at=now_str,
        first_date=target_date,
        next_review_date=target_date if type_val != "practice" else None,
        ease_factor=2.5,
        interval_days=0,
        repetitions=0,
    )
    db.add(db_note)
    db.commit()
    db.refresh(db_note)

    primary_task = DBTask(
        note_id=db_note.id,
        type=type_val,
        scheduled_date=target_date,
        revision_number=0,
        time_start=time_start,
        time_end=time_end,
        is_completed=0,
        is_archived=0,
    )
    db.add(primary_task)

    db_event = DBJournalEvent(
        user_id=current_user.id,
        type="note_created",
        title=f"新增{'筆記' if type_val == 'new' else '練習'}: {title}",
        remarks=f"建立了主題「{title}」，標籤：{_tags_text(tags)}，模式：{pattern}",
        event_date=target_date,
        note_id=db_note.id,
        created_at=now_str,
    )
    db.add(db_event)
    db.commit()

    return {
        "id": db_note.id,
        "title": title,
        "tags": tags,
        "type": type_val,
        "pattern": pattern,
        "targetDate": target_date,
    }


@router.patch("/notes/{note_id}/status", response_model=NoteStatusResponse)
def update_note_status(
    note_id: int,
    payload: NoteStatusUpdate,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """複習中 / 封存. Archived notes get no tasks and leave the quiz pool; their schedule is kept and resumes."""
    note = db.query(DBNote).filter(DBNote.id == note_id, DBNote.user_id == current_user.id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")
    changed = 0
    if (note.status or "active") != payload.status:
        archived = payload.status == "archived"
        changed = (
            db.query(DBTask)
            .filter(
                DBTask.note_id == note.id,
                DBTask.is_completed == 0,
                DBTask.is_archived == (0 if archived else 1),
            )
            .update({DBTask.is_archived: 1 if archived else 0}, synchronize_session=False)
        )
        note.status = payload.status
        db.commit()
    return NoteStatusResponse(id=note.id, status=payload.status, tasks_changed=int(changed or 0))


@router.delete("/notes/{id}")
def delete_note_endpoint(
    id: int,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    db_note = db.query(DBNote).filter(DBNote.id == id, DBNote.user_id == current_user.id).first()
    if not db_note:
        raise HTTPException(status_code=404, detail="Note not found.")

    _sync_study_completions_for_user(db, current_user.id)
    _detach_completions_for_note(db, db_note.id)
    unlinked_questions = unlink_questions_for_note(db, db_note)
    db.query(DBTask).filter(DBTask.note_id == db_note.id).delete(synchronize_session=False)
    db.delete(db_note)
    db.commit()
    return {
        "success": True,
        "message": "Note and associated tasks deleted.",
        "unlinked_questions": unlinked_questions,
    }


@router.get("/tasks")
def get_tasks(
    date: Optional[str] = None,
    noteId: Optional[int] = None,
    overdue: Optional[str] = None,
    hideArchived: Optional[str] = "1",
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    _sync_study_completions_for_user(db, current_user.id)
    query = """
        SELECT t.id, t.note_id, t.type, t.scheduled_date, t.revision_number,
               t.time_start, t.time_end, t.is_completed, t.completed_at, t.is_archived,
               t.user_rating, t.gcal_event_id,
               n.title as note_title, n.content as note_content, n.tags as note_tags,
               n.type as note_type, n.pattern as note_pattern, n.first_date as note_first_date,
               n.ease_factor, n.repetitions, n.interval_days, n.stability, n.difficulty,
               n.status as note_status,
               (SELECT COUNT(*) FROM study_completions sc WHERE sc.note_id = t.note_id) as series_completed_count,
               (SELECT MAX(sc.completed_at) FROM study_completions sc WHERE sc.note_id = t.note_id AND (sc.task_id IS NULL OR sc.task_id != t.id)) as prev_completed_at
        FROM tasks t
        JOIN notes n ON t.note_id = n.id
        WHERE n.user_id = :user_id
    """
    params: dict[str, Any] = {"user_id": current_user.id}
    if date:
        query += " AND t.scheduled_date = :date"
        params["date"] = date
    if noteId:
        query += " AND t.note_id = :noteId"
        params["noteId"] = noteId
    if overdue == "1":
        today_str = datetime.now().strftime("%Y-%m-%d")
        query += " AND t.is_completed = 0 AND t.scheduled_date <= :today"
        params["today"] = today_str
    if hideArchived == "1":
        query += " AND t.is_archived = 0"

    query += " ORDER BY t.scheduled_date ASC, t.time_start ASC, t.id ASC"

    result = db.execute(text(query), params).mappings().all()
    rows = []
    for r in result:
        item = dict(r)
        item["note_tags"] = json.loads(item["note_tags"] or "[]")
        item["mastery_level"] = note_mastery_level(
            item.get("note_pattern"), item.get("stability"), item.get("difficulty"),
            item.get("interval_days"), item.get("ease_factor"),
        )
        rows.append(item)
    return rows


def complete_task(db: Session, user_id: int, id: int, payload: dict, now_str: str) -> dict:
    """Completes one task as of `now_str` (local ISO time) and schedules the next review. Does not commit."""
    rating = payload.get("rating")
    next_interval_days = payload.get("nextIntervalDays")
    anchor_option = payload.get("anchorOption", "B")
    actual_date = payload.get("actualDate") or now_str[:10]
    gcal_event_id = payload.get("gcalEventId")

    task = db.query(DBTask).join(DBNote).filter(DBTask.id == id, DBNote.user_id == user_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found.")

    note = db.query(DBNote).filter(DBNote.id == task.note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")

    already_completed = bool(task.is_completed)

    task.is_completed = 1
    if not task.completed_at:
        task.completed_at = now_str
    if rating is not None:
        task.user_rating = int(rating)
    if gcal_event_id is not None:
        task.gcal_event_id = gcal_event_id

    _record_study_completion(db, user_id, task, note)

    if already_completed:
        return {"ok": True, "already_completed": True}

    next_interval: Optional[int] = None
    if task.type != "practice":
        grade = clamp_grade(rating) if rating is not None else GRADE_GOOD
        anchor_date = actual_date if anchor_option == "A" else task.scheduled_date
        if next_interval_days is not None:
            # Custom +Xd (Pattern C): the grade still updates FSRS memory; the chosen interval sets the date.
            custom_days = max(1, min(MAX_INTERVAL_DAYS, int(next_interval_days)))
            if rating is not None:
                _review_note(note, grade, actual_date)
            else:
                note.repetitions = int(note.repetitions or 0) + 1
            note.interval_days = custom_days
            feedback_text = f"指定間隔，排程 +{custom_days} 天後再次複習"
        else:
            _review_note(note, grade, actual_date)
            feedback_text = f"第 {task.revision_number} 次複習（模式 {note.pattern} · 評分: {grade}，下一間隔: {note.interval_days}天）"
        next_interval = int(note.interval_days)
        note.last_reviewed_at = task.completed_at
        next_review_date = add_days(anchor_date, next_interval)
        note.next_review_date = next_review_date

        existing_pending = (
            db.query(DBTask)
            .filter(
                DBTask.note_id == note.id,
                DBTask.id != task.id,
                DBTask.is_completed == 0,
                DBTask.is_archived == 0,
                DBTask.type != "practice",
            )
            .first()
        )
        if not existing_pending:
            db.add(
                DBTask(
                    note_id=note.id,
                    type="revision",
                    scheduled_date=next_review_date,
                    revision_number=task.revision_number + 1,
                    time_start=task.time_start,
                    time_end=task.time_end,
                    is_completed=0,
                    is_archived=1 if note.status == "archived" else 0,
                )
            )
        db.add(
            DBReviewLog(
                note_id=note.id,
                time=now_str,
                grade=grade,
                feedback=f"{feedback_text}（{next_review_date}）",
            )
        )

    db_event = DBJournalEvent(
        user_id=user_id,
        type="review_done",
        title=f"完成任務: {note.title}",
        remarks=f"完成了類型「{task.type}」的學習任務，標籤：{_tags_text(note.tags)}，評分：{rating if rating is not None else 'N/A'}",
        event_date=actual_date,
        note_id=note.id,
        created_at=now_str,
    )
    db.add(db_event)
    db.flush()

    return {
        "success": True,
        "nextInterval": next_interval,
        "nextReviewDate": note.next_review_date if task.type != "practice" else None,
        "masteryLevel": note_mastery(note),
    }


@router.post("/tasks/{id}/complete")
def complete_task_endpoint(
    id: int,
    payload: dict,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    result = complete_task(db, current_user.id, id, payload, datetime.now().isoformat())
    db.commit()
    return result


@router.post("/tasks/{id}/uncomplete")
def uncomplete_task_endpoint(
    id: int,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    task = db.query(DBTask).join(DBNote).filter(DBTask.id == id, DBNote.user_id == current_user.id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found.")
    if task.is_completed == 0:
        return {"success": True}

    _sync_study_completions_for_user(db, current_user.id)

    note = db.query(DBNote).filter(DBNote.id == task.note_id).first()
    prev_completed_at = task.completed_at

    task.is_completed = 0
    task.completed_at = None
    task.user_rating = None
    db.query(DBStudyCompletion).filter(DBStudyCompletion.task_id == task.id).delete(synchronize_session=False)

    if note and task.type != "practice":
        db.query(DBTask).filter(
            DBTask.note_id == task.note_id,
            DBTask.revision_number == task.revision_number + 1,
            DBTask.is_completed == 0,
            DBTask.type != "practice",
        ).delete(synchronize_session=False)

        if prev_completed_at:
            db.query(DBReviewLog).filter(
                DBReviewLog.note_id == note.id,
                DBReviewLog.time == prev_completed_at,
            ).delete(synchronize_session=False)

        remaining_completed = (
            db.query(DBStudyCompletion)
            .filter(
                DBStudyCompletion.note_id == note.id,
                or_(DBStudyCompletion.task_id.is_(None), DBStudyCompletion.task_id != task.id),
                DBStudyCompletion.task_type != "practice",
            )
            .order_by(DBStudyCompletion.id.asc())
            .all()
        )
        if task.type == "new":
            cycle_tasks = []
        else:
            start_idx = 0
            for i, ct in enumerate(remaining_completed):
                if ct.task_type == "new":
                    start_idx = i
            cycle_tasks = [
                ct
                for ct in remaining_completed[start_idx:]
                if ct.revision_number < task.revision_number
                or (ct.task_id is not None and ct.task_id < task.id)
            ]

        # Replay the cycle's earlier grades from a blank schedule (A/B steps or FSRS memory).
        note.repetitions = 0
        note.interval_days = 0
        note.stability = None
        note.difficulty = None
        note.last_reviewed_at = None
        for ct in cycle_tasks:
            review_day = (ct.completed_at or ct.scheduled_date or "")[:10] or task.scheduled_date
            _review_note(note, clamp_grade(ct.user_rating), review_day)
            note.last_reviewed_at = ct.completed_at
        note.next_review_date = task.scheduled_date

    db.commit()
    return {"success": True}


@router.post("/tasks/clear-completed")
def clear_completed_endpoint(
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Hard-delete completed tasks from `tasks` after ensuring their completion records exist in `study_completions`."""
    _sync_study_completions_for_user(db, current_user.id)
    completed_ids = [
        row[0]
        for row in db.query(DBTask.id)
        .join(DBNote, DBTask.note_id == DBNote.id)
        .filter(DBTask.is_completed == 1, DBNote.user_id == current_user.id)
        .all()
    ]
    if completed_ids:
        _detach_completions_for_task_ids(db, completed_ids)
        db.query(DBTask).filter(DBTask.id.in_(completed_ids)).delete(synchronize_session=False)
        db.commit()
    return {"success": True, "deleted_count": len(completed_ids)}


@router.patch("/tasks/{task_id}/date", response_model=TaskDateUpdateResponse)
def update_task_date(
    task_id: int,
    payload: TaskDateUpdate,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Move one pending task to any day, past or future. Completed tasks are history: uncomplete first."""
    task = db.query(DBTask).join(DBNote).filter(DBTask.id == task_id, DBNote.user_id == current_user.id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found.")
    if task.is_completed:
        raise HTTPException(status_code=409, detail="已完成的任務不能改日期；請先取消完成。")

    _sync_study_completions_for_user(db, current_user.id)
    new_date = payload.scheduled_date.isoformat()
    task.scheduled_date = new_date
    if task.type != "practice":
        note = db.query(DBNote).filter(DBNote.id == task.note_id).first()
        if note:
            note.next_review_date = new_date
            has_completed = (
                db.query(DBStudyCompletion)
                .filter(DBStudyCompletion.note_id == note.id, DBStudyCompletion.task_type != "practice")
                .count()
                > 0
            )
            if task.type == "new" and not has_completed:
                note.first_date = new_date
    db.commit()
    return TaskDateUpdateResponse(id=task.id, scheduled_date=payload.scheduled_date)


@router.post("/tasks/shift-trajectory")
def shift_trajectory_endpoint(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    note_id = payload.get("noteId")
    shift_days = payload.get("shiftDays")

    if not note_id or shift_days is None:
        raise HTTPException(status_code=400, detail="noteId and shiftDays are required.")

    note = db.query(DBNote).filter(DBNote.id == note_id, DBNote.user_id == current_user.id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")

    _sync_study_completions_for_user(db, current_user.id)
    shift_val = int(shift_days)
    uncompleted_tasks = (
        db.query(DBTask)
        .filter(
            DBTask.note_id == note_id,
            DBTask.is_completed == 0,
        )
        .all()
    )

    for t in uncompleted_tasks:
        t.scheduled_date = add_days(t.scheduled_date, shift_val)

    completed_count = db.query(DBStudyCompletion).filter(DBStudyCompletion.note_id == note_id).count()
    if completed_count == 0:
        note.first_date = add_days(note.first_date, shift_val)

    db.commit()
    return {"success": True, "shifted": len(uncompleted_tasks)}


@router.post("/tasks/from-note", status_code=201)
def schedule_task_from_library_note(
    payload: ScheduleFromLibraryRequest,
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """Creates a review schedule/task linked to an existing Library note."""
    user_id = current_user.id if current_user else 1
    note = db.query(DBNote).filter(DBNote.id == payload.note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Library note not found")

    if payload.type == "practice":
        initial_task = DBTask(
            note_id=note.id,
            type="practice",
            scheduled_date=payload.first_date,
            revision_number=0,
            time_start=payload.time_start,
            time_end=payload.time_end,
        )
        remarks = "Practice session"
    else:
        existing_active_revision = (
            db.query(DBTask)
            .filter(
                DBTask.note_id == note.id,
                DBTask.is_completed == 0,
                DBTask.is_archived == 0,
                DBTask.type != "practice",
            )
            .first()
        )
        if existing_active_revision:
            raise HTTPException(
                status_code=409,
                detail="此筆記已有進行中的複習排程（每篇筆記最多同時存在一筆待辦 Revision）。",
            )

        if (note.status or "active") == "archived":
            raise HTTPException(status_code=409, detail="此筆記已封存；請先取消封存再排複習。")

        note.type = payload.type
        note.pattern = payload.pattern
        note.first_date = payload.first_date
        note.next_review_date = payload.first_date

        max_rev = (
            db.query(DBTask.revision_number)
            .filter(DBTask.note_id == note.id, DBTask.type != "practice")
            .order_by(DBTask.revision_number.desc())
            .first()
        )
        next_rev_num = (int(max_rev[0]) + 1) if max_rev is not None else 0

        initial_task = DBTask(
            note_id=note.id,
            type="new" if next_rev_num == 0 else ("revision" if payload.type != "new" else "new"),
            scheduled_date=payload.first_date,
            revision_number=next_rev_num,
            time_start=payload.time_start,
            time_end=payload.time_end,
        )
        remarks = f"Pattern {payload.pattern}"
    db.add(initial_task)

    db.add(
        DBJournalEvent(
            user_id=user_id,
            type="note_created",
            title=f"Scheduled: {note.title}",
            remarks=remarks,
            event_date=payload.first_date,
            note_id=note.id,
            created_at=_utc_now_iso(),
        )
    )
    db.commit()
    db.refresh(initial_task)
    return {
        "ok": True,
        "note_id": note.id,
        "task_id": initial_task.id,
        "scheduled_date": payload.first_date,
    }


def log_practice(db: Session, user_id: int, payload: PracticeLogRequest, now_iso: str) -> dict:
    """Records a completed Practice task as of `now_iso` (local ISO time). Does not commit."""
    target_date = (payload.scheduled_date or "").strip() or now_iso[:10]

    if payload.note_id is not None:
        note = db.query(DBNote).filter(DBNote.id == payload.note_id, DBNote.user_id == user_id).first()
        if not note:
            raise HTTPException(status_code=404, detail="Note not found")
        event_title = f"完成練習: {note.title}"
    else:
        session_title = (payload.title or "").strip() or "綜合強化練習 · Interleaved Recall"
        note = (
            db.query(DBNote)
            .filter(
                DBNote.user_id == user_id,
                DBNote.source_doc_id == INTERLEAVED_SYSTEM_DOC_ID,
            )
            .first()
        )
        if not note:
            note = DBNote(
                user_id=user_id,
                source_doc_id=INTERLEAVED_SYSTEM_DOC_ID,
                title=session_title,
                content="",
                tags=[],
                type="practice",
                pattern="C",
                created_at=now_iso,
                first_date=target_date,
                ease_factor=2.5,
                interval_days=0,
                repetitions=0,
            )
            db.add(note)
            db.flush()
        event_title = session_title

    practice_task = DBTask(
        note_id=note.id,
        type="practice",
        scheduled_date=target_date,
        revision_number=0,
        is_completed=1,
        completed_at=now_iso,
        is_archived=0,
    )
    db.add(practice_task)
    db.flush()
    _record_study_completion(
        db,
        user_id,
        practice_task,
        note,
        questions_answered=max(0, int(payload.questions_answered)),
    )
    db.add(
        DBJournalEvent(
            user_id=user_id,
            type="review_done",
            title=event_title,
            remarks=f"主動回憶測驗練習（完成 {max(0, int(payload.questions_answered))} 題）",
            event_date=target_date,
            note_id=note.id,
            created_at=now_iso,
        )
    )
    db.flush()
    return {
        "ok": True,
        "task_id": practice_task.id,
        "scheduled_date": target_date,
    }


@router.post("/tasks/practice-log", status_code=201)
def log_completed_practice_task(
    payload: PracticeLogRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Records a completed standalone or interleaved Practice task (+1 pt Study Load) on Calendar without altering revision schedules."""
    result = log_practice(db, current_user.id, payload, datetime.now().isoformat())
    db.commit()
    return result


@router.delete("/tasks/{task_id}")
def delete_single_task(
    task_id: int,
    scope: str = "single",  # "single" | "future" | "all"
    db: Session = Depends(get_db),
):
    """
    Deletes scheduled review task(s) from the calendar without deleting the parent Note or historical completion stats:
    - scope='single': deletes only this specific task
    - scope='future': deletes this task and all subsequent uncompleted, unarchived tasks of this note
    - scope='all': deletes all unarchived tasks of this note series
    Completed records in `study_completions` are preserved in all scopes (only `/uncomplete` revokes stats).
    """
    task = db.query(DBTask).filter(DBTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    note_id = task.note_id
    target_date = task.scheduled_date
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if note:
        _sync_study_completions_for_user(db, note.user_id)

    if scope == "all":
        target_query = db.query(DBTask).filter(DBTask.note_id == note_id, DBTask.is_archived == 0)
    elif scope == "future":
        target_query = db.query(DBTask).filter(
            DBTask.note_id == note_id,
            DBTask.is_archived == 0,
            (DBTask.id == task_id) | ((DBTask.is_completed == 0) & (DBTask.scheduled_date >= target_date)),
        )
    else:
        target_query = db.query(DBTask).filter(DBTask.id == task_id)

    ids_to_delete = [row[0] for row in target_query.with_entities(DBTask.id).all()]
    _detach_completions_for_task_ids(db, ids_to_delete)
    deleted_count = (
        db.query(DBTask).filter(DBTask.id.in_(ids_to_delete)).delete(synchronize_session=False)
        if ids_to_delete
        else 0
    )

    db.commit()

    if note:
        next_pending = (
            db.query(DBTask)
            .filter(DBTask.note_id == note_id, DBTask.is_completed == 0, DBTask.is_archived == 0)
            .order_by(DBTask.scheduled_date.asc())
            .first()
        )
        note.next_review_date = next_pending.scheduled_date if next_pending else None
        db.commit()

    return {"ok": True, "scope": scope, "deleted_count": deleted_count, "note_id": note_id}


@router.get("/events")
def get_events(db: Session = Depends(get_db), current_user: DBUser = Depends(get_current_user_optional)):
    sql = """
        SELECT e.id, e.type, e.title, e.remarks, e.event_date, e.note_id, e.created_at,
               n.title as note_title
        FROM journal_events e
        LEFT JOIN notes n ON e.note_id = n.id
        WHERE e.user_id = :user_id
        ORDER BY e.event_date ASC, e.id ASC
    """
    result = db.execute(text(sql), {"user_id": current_user.id}).mappings().all()
    return [dict(r) for r in result]


@router.post("/events/manual", status_code=201)
def create_manual_event(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    title = payload.get("title")
    remarks = payload.get("remarks")
    event_date = payload.get("event_date")
    note_id = payload.get("noteId")

    if not title or not event_date:
        raise HTTPException(status_code=400, detail="Title and event_date are required.")

    if note_id:
        note = db.query(DBNote).filter(DBNote.id == note_id, DBNote.user_id == current_user.id).first()
        if not note:
            raise HTTPException(status_code=400, detail="Associated note not found.")

    now_str = datetime.now().isoformat()
    db_event = DBJournalEvent(
        user_id=current_user.id,
        type="manual_review",
        title=title,
        remarks=remarks,
        event_date=event_date,
        note_id=note_id,
        created_at=now_str,
    )
    db.add(db_event)
    db.commit()
    return {"success": True}


@router.get("/stats")
def get_stats(
    tags: Optional[List[str]] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    _sync_study_completions_for_user(db, current_user.id)
    selected_tags = {piece.strip() for entry in tags or [] for piece in str(entry).split(",") if piece.strip()}

    def matches(item_tags: Optional[List[str]]) -> bool:
        return not selected_tags or not selected_tags.isdisjoint(item_tags or [UNTAGGED])

    def stat_tags(item_tags: Optional[List[str]]) -> List[str]:
        """Every tag of the item (only the selected ones while filtering), so per-tag rows can overlap."""
        own = item_tags or [UNTAGGED]
        return [t for t in own if t in selected_tags] if selected_tags else own

    all_user_notes = (
        db.query(DBNote)
        .filter(
            DBNote.user_id == current_user.id,
            or_(DBNote.source_doc_id.is_(None), DBNote.source_doc_id != INTERLEAVED_SYSTEM_DOC_ID),
        )
        .all()
    )
    available_tags = sorted({t for n in all_user_notes for t in (n.tags or [UNTAGGED])})
    filtered_notes = [n for n in all_user_notes if matches(n.tags)]
    filtered_note_ids = [n.id for n in filtered_notes]
    # Completions follow their note's current tags; the snapshot is for deleted notes.
    live_tags = {n.id: n.tags or [] for n in db.query(DBNote).filter(DBNote.user_id == current_user.id).all()}
    mixed_practice_ids = set(live_tags) - {n.id for n in all_user_notes}

    grad_logs_by_note: dict[int, int] = {}
    if filtered_note_ids:
        grad_log_rows = (
            db.query(DBReviewLog.note_id)
            .filter(
                DBReviewLog.note_id.in_(filtered_note_ids),
                or_(
                    DBReviewLog.feedback.contains("已完成長期記憶排程"),
                    DBReviewLog.feedback.contains("≥ 365 天"),
                ),
            )
            .all()
        )
        for (nid,) in grad_log_rows:
            if nid is not None:
                grad_logs_by_note[nid] = grad_logs_by_note.get(nid, 0) + 1

    # A "completed series" is a note at mastery 6 (已熟練) now, or one the pre-FSRS rule graduated before.
    completed_series_by_note: dict[int, int] = {}
    for n in filtered_notes:
        completed_series_by_note[n.id] = max(
            grad_logs_by_note.get(n.id, 0),
            1 if note_mastery(n) >= MAX_MASTERY_LEVEL else 0,
        )

    completed_series = sum(completed_series_by_note.values())
    total_notes = len(filtered_notes)

    all_completions = (
        db.query(DBStudyCompletion)
        .filter(DBStudyCompletion.user_id == current_user.id)
        .all()
    )
    if selected_tags:
        completion_rows = [
            c
            for c in all_completions
            if c.note_id not in mixed_practice_ids and matches(live_tags.get(c.note_id, c.tags))
        ]
        if filtered_note_ids:
            pending_task_rows = (
                db.query(DBTask, DBNote.tags)
                .join(DBNote)
                .filter(
                    DBNote.user_id == current_user.id,
                    DBTask.is_completed == 0,
                    DBTask.note_id.in_(filtered_note_ids),
                )
                .all()
            )
            attempt_rows = (
                db.query(DBQuestionAttempt)
                .filter(
                    DBQuestionAttempt.user_id == current_user.id,
                    DBQuestionAttempt.note_id.in_(filtered_note_ids),
                )
                .all()
            )
        else:
            pending_task_rows = []
            attempt_rows = []
    else:
        completion_rows = all_completions
        pending_task_rows = (
            db.query(DBTask, DBNote.tags)
            .join(DBNote)
            .filter(DBNote.user_id == current_user.id, DBTask.is_completed == 0)
            .all()
        )
        attempt_rows = (
            db.query(DBQuestionAttempt)
            .filter(DBQuestionAttempt.user_id == current_user.id)
            .all()
        )

    today_dt = _local_today()
    today_str = today_dt.isoformat()
    heatmap_start_str = (today_dt - timedelta(days=364)).strftime("%Y-%m-%d")

    completed_new = 0
    completed_revision = 0
    completed_practice = 0
    today_load_new = 0
    today_load_revision = 0
    today_load_practice = 0
    today_load_practice_core = 0
    today_load_practice_elective = 0
    overdue_count = 0
    today_due_rev_completed = 0
    today_due_rev_pending = 0

    tag_time_agg: dict[str, dict[str, int]] = {}
    daily_points_agg: dict[str, dict[str, float]] = {}
    daily_completed_pts_to_today: dict[str, float] = {}
    activity_by_date: dict[str, dict[str, Any]] = {}
    completed_tasks_by_note: dict[int, int] = {}
    completed_new_by_note: dict[int, int] = {}
    completed_revision_by_note: dict[int, int] = {}
    completed_practice_by_note: dict[int, int] = {}
    overdue_by_note: dict[int, int] = {}

    for c in completion_rows:
        is_mixed = c.note_id in mixed_practice_ids
        for tag_key in [MIXED_PRACTICE] if is_mixed else stat_tags(live_tags.get(c.note_id, c.tags)):
            tag_entry = tag_time_agg.setdefault(
                tag_key, {"completed": 0, "uncompleted": 0, "total": 0, "timeSpentMinutes": 0}
            )
            tag_entry["total"] += 1
            tag_entry["completed"] += 1
            tag_entry["timeSpentMinutes"] += int(c.duration_minutes or 0)

        act_date = str(c.completed_at or "")[:10] or c.scheduled_date

        if c.note_id is not None:
            completed_tasks_by_note[c.note_id] = completed_tasks_by_note.get(c.note_id, 0) + 1
        if c.task_type == "new":
            completed_new += 1
            if act_date == today_str:
                today_load_new += 1
            if c.note_id is not None:
                completed_new_by_note[c.note_id] = completed_new_by_note.get(c.note_id, 0) + 1
        elif c.task_type == "revision":
            completed_revision += 1
            if act_date == today_str:
                today_load_revision += 1
                today_due_rev_completed += 1
            if c.note_id is not None:
                completed_revision_by_note[c.note_id] = (
                    completed_revision_by_note.get(c.note_id, 0) + 1
                )
        elif c.task_type == "practice":
            completed_practice += 1
            if act_date == today_str:
                today_load_practice += 1
                if int(getattr(c, "questions_answered", 0) or 0) >= DAILY_PRACTICE_MIN_QUESTIONS:
                    today_load_practice_core += 1
                else:
                    today_load_practice_elective += 1
            if c.note_id is not None:
                completed_practice_by_note[c.note_id] = (
                    completed_practice_by_note.get(c.note_id, 0) + 1
                )

        pts = study_load_points(c.task_type)
        if len(act_date) == 10 and heatmap_start_str <= act_date <= today_str:
            hm_entry = activity_by_date.setdefault(
                act_date, {"tasks": 0, "questions": 0, "points": 0, "total": 0}
            )
            hm_entry["tasks"] += 1
            hm_entry["points"] += pts
            hm_entry["total"] += 1

        sched_pt = float(pts)
        dp = daily_points_agg.setdefault(
            c.scheduled_date, {"scheduled_points": 0.0, "completed_points": 0.0}
        )
        dp["scheduled_points"] += sched_pt
        dp["completed_points"] += sched_pt
        if c.scheduled_date <= today_str:
            daily_completed_pts_to_today[c.scheduled_date] = (
                daily_completed_pts_to_today.get(c.scheduled_date, 0.0) + sched_pt
            )

    for t, task_tags in pending_task_rows:
        for tag_key in [MIXED_PRACTICE] if t.note_id in mixed_practice_ids else stat_tags(task_tags):
            tag_entry = tag_time_agg.setdefault(
                tag_key, {"completed": 0, "uncompleted": 0, "total": 0, "timeSpentMinutes": 0}
            )
            tag_entry["total"] += 1
            tag_entry["uncompleted"] += 1
        if t.type == "revision":
            if t.scheduled_date < today_str:
                overdue_count += 1
                overdue_by_note[t.note_id] = overdue_by_note.get(t.note_id, 0) + 1
            if t.is_archived == 0 and t.scheduled_date <= today_str:
                today_due_rev_pending += 1

        sched_pt = float(study_load_points(t.type))
        dp = daily_points_agg.setdefault(
            t.scheduled_date, {"scheduled_points": 0.0, "completed_points": 0.0}
        )
        dp["scheduled_points"] += sched_pt
        if t.scheduled_date <= today_str:
            daily_completed_pts_to_today.setdefault(t.scheduled_date, 0.0)

    time_by_tag = [{"tag": tag, **vals} for tag, vals in tag_time_agg.items()]

    DAILY_GOAL = 5.0
    deficit_points = 0.0
    for pts in daily_completed_pts_to_today.values():
        if pts < DAILY_GOAL:
            deficit_points += DAILY_GOAL - pts

    total_questions_answered = len(attempt_rows)
    questions_by_difficulty = {str(s): 0 for s in range(1, 6)}
    questions_by_note: dict[int, int] = {}
    # Answers per question type; the page turns them into time with the reader's own seconds per type.
    questions_by_type: dict[str, int] = {}
    type_of_question = dict(db.query(DBQuestion.id, DBQuestion.type).filter(DBQuestion.user_id == current_user.id).all())

    for att in attempt_rows:
        if att.difficulty_stars is not None and 1 <= int(att.difficulty_stars) <= 5:
            k = str(int(att.difficulty_stars))
            questions_by_difficulty[k] += 1
        question_type = type_of_question.get(att.question_id, "unknown")
        questions_by_type[question_type] = questions_by_type.get(question_type, 0) + 1
        if att.note_id is not None:
            questions_by_note[att.note_id] = questions_by_note.get(att.note_id, 0) + 1
        d = str(att.created_at or "")[:10]
        if len(d) == 10 and heatmap_start_str <= d <= today_str:
            hm_entry = activity_by_date.setdefault(
                d, {"tasks": 0, "questions": 0, "points": 0.0, "total": 0}
            )
            hm_entry["questions"] += 1
            hm_entry["total"] += 1

    active_days = len(activity_by_date)
    sorted_active_dates = sorted(
        datetime.strptime(d, "%Y-%m-%d").date() for d in activity_by_date.keys()
    )
    max_streak = 0
    running = 0
    prev_d = None
    for d in sorted_active_dates:
        if prev_d is not None and (d - prev_d).days == 1:
            running += 1
        else:
            running = 1
        if running > max_streak:
            max_streak = running
        prev_d = d

    current_streak = 0
    active_date_set = set(activity_by_date.keys())
    cursor_dt = today_dt if today_str in active_date_set else (today_dt - timedelta(days=1))
    while cursor_dt.strftime("%Y-%m-%d") in active_date_set:
        current_streak += 1
        cursor_dt -= timedelta(days=1)

    tag_agg: dict[str, dict[str, Any]] = {}
    for n in filtered_notes:
        for tag in stat_tags(n.tags):
            entry = tag_agg.setdefault(
                tag,
                {
                    "tag": tag,
                    "totalNotes": 0,
                    "completedSeries": 0,
                    "completedNew": 0,
                    "completedRevision": 0,
                    "completedPractice": 0,
                    "overdueCount": 0,
                    "completedTasks": 0,
                    "questionsAnswered": 0,
                },
            )
            entry["totalNotes"] += 1
            entry["completedSeries"] += completed_series_by_note.get(n.id, 0)
            entry["completedNew"] += completed_new_by_note.get(n.id, 0)
            entry["completedRevision"] += completed_revision_by_note.get(n.id, 0)
            entry["completedPractice"] += completed_practice_by_note.get(n.id, 0)
            entry["overdueCount"] += overdue_by_note.get(n.id, 0)
            entry["completedTasks"] += completed_tasks_by_note.get(n.id, 0)
            entry["questionsAnswered"] += questions_by_note.get(n.id, 0)

    tag_stats = sorted(
        tag_agg.values(),
        key=lambda item: (-item["completedSeries"], -item["totalNotes"], item["tag"]),
    )

    return {
        "totalCompletedNew": completed_new,
        "totalCompletedRevision": completed_revision,
        "totalCompletedPractice": completed_practice,
        "totalNotes": total_notes,
        "completedSeries": completed_series,
        "availableTags": available_tags,
        "selectedTags": sorted(selected_tags),
        "tagStats": tag_stats,
        "totalQuestionsAnswered": total_questions_answered,
        "questionsByType": questions_by_type,
        "questionsByDifficulty": questions_by_difficulty,
        "activityHeatmap": activity_by_date,
        "activeDays": active_days,
        "currentStreak": current_streak,
        "maxStreak": max_streak,
        "timeByTag": time_by_tag,
        "overdueCount": overdue_count,
        "todayDueRevisionsCompleted": today_due_rev_completed,
        "todayDueRevisionsTotal": today_due_rev_completed + today_due_rev_pending,
        "todayStudyLoad": {
            "points": today_load_new * study_load_points("new")
            + today_load_revision * study_load_points("revision")
            + today_load_practice * study_load_points("practice"),
            "corePoints": today_load_new * study_load_points("new")
            + today_load_practice_core * study_load_points("practice"),
            "electivePoints": today_load_revision * study_load_points("revision")
            + today_load_practice_elective * study_load_points("practice"),
            "newCount": today_load_new,
            "revisionCount": today_load_revision,
            "practiceCount": today_load_practice,
            "corePracticeCount": today_load_practice_core,
            "electivePracticeCount": today_load_practice_elective,
        },
        "deficitPoints": round(deficit_points, 1),
        "dailyPoints": [
            {
                "scheduled_date": s_date,
                "scheduled_points": vals["scheduled_points"],
                "completed_points": vals["completed_points"],
            }
            for s_date, vals in sorted(daily_points_agg.items(), key=lambda kv: kv[0])
        ],
    }


def _local_today() -> date:
    """Backend-local calendar day (midnight cut); patched in tests."""
    return datetime.now().date()


def _load_daily_mode_settings(db: Session, user_id: int, today: date) -> DailyModeSettings:
    row = db.query(DBDailyStudySettings).filter(DBDailyStudySettings.user_id == user_id).first()
    if not row:
        return DailyModeSettings(enabled=False, start_date=today, daily_target=DEFAULT_DAILY_TARGET)
    return DailyModeSettings(
        enabled=bool(row.enabled),
        start_date=row.start_date,
        end_date=row.end_date or None,
        daily_target=int(row.daily_target or DEFAULT_DAILY_TARGET),
    )


def _build_daily_mode_status(db: Session, user_id: int, settings: DailyModeSettings, today: date) -> DailyModeStatus:
    _sync_study_completions_for_user(db, user_id)
    points_by_date: dict[date, int] = {}
    today_new_count = 0
    today_qualifying_practice_count = 0
    window = counting_window(settings, today)
    if window:
        start, last = window
        rows = (
            db.query(
                DBStudyCompletion.scheduled_date,
                DBStudyCompletion.task_type,
                DBStudyCompletion.questions_answered,
            )
            .filter(
                DBStudyCompletion.user_id == user_id,
                DBStudyCompletion.task_type.in_(("new", "practice")),
                DBStudyCompletion.scheduled_date >= start.isoformat(),
                DBStudyCompletion.scheduled_date <= last.isoformat(),
            )
            .all()
        )
        for sched, task_type, questions_answered in rows:
            pts = daily_mode_points_for_completion(task_type, int(questions_answered or 0))
            if pts <= 0:
                continue
            try:
                d = date.fromisoformat(str(sched)[:10])
            except ValueError:
                continue
            points_by_date[d] = points_by_date.get(d, 0) + pts
            if d == today:
                if task_type == "new":
                    today_new_count += 1
                elif task_type == "practice":
                    today_qualifying_practice_count += 1
    return compute_daily_mode_status(
        settings,
        points_by_date,
        today,
        today_new_count=today_new_count,
        today_qualifying_practice_count=today_qualifying_practice_count,
    )


@router.get("/daily-mode", response_model=DailyModeStatus)
def get_daily_mode(db: Session = Depends(get_db), current_user: DBUser = Depends(get_current_user_optional)):
    today = _local_today()
    settings = _load_daily_mode_settings(db, current_user.id, today)
    return _build_daily_mode_status(db, current_user.id, settings, today)


@router.put("/daily-mode", response_model=DailyModeStatus)
def update_daily_mode(
    payload: DailyModeSettings,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    row = db.query(DBDailyStudySettings).filter(DBDailyStudySettings.user_id == current_user.id).first()
    if not row:
        row = DBDailyStudySettings(user_id=current_user.id)
        db.add(row)
    row.enabled = payload.enabled
    row.start_date = payload.start_date.isoformat()
    row.end_date = payload.end_date.isoformat() if payload.end_date else None
    row.daily_target = payload.daily_target
    row.updated_at = datetime.now().isoformat()
    db.commit()
    return _build_daily_mode_status(db, current_user.id, payload, _local_today())
