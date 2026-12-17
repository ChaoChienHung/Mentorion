"""SM-2 era -> FSRS startup conversions (`domain/fsrs_migration.py`): ratings, note memory, graduated notes."""

from datetime import date

from backend.app.db.models import (
    Note as DBNote,
    QuestionAttempt as DBQuestionAttempt,
    ReviewLog as DBReviewLog,
    StudyCompletion as DBStudyCompletion,
    Task as DBTask,
)
from backend.app.domain import fsrs
from backend.app.domain.fsrs_migration import (
    backfill_note_memory,
    convert_legacy_ratings,
    graduated_notes,
    reinstate_graduated_notes,
    run_fsrs_migrations,
)
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client, _seed_note_and_task


def test_legacy_ratings_convert_once():
    _, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal)
        db = SessionLocal()
        db.query(DBTask).filter(DBTask.id == task_id).update({DBTask.user_rating: 4})
        db.add_all(
            [DBReviewLog(note_id=note_id, time=f"2026-11-0{g + 1}", grade=g) for g in range(6)]
            + [
                DBStudyCompletion(user_id=1, note_id=note_id, task_type="revision", scheduled_date="2026-11-20", user_rating=5),
                DBQuestionAttempt(user_id=1, question_id="q", mastery_rating=3, created_at="2026-11-20"),
            ]
        )
        db.commit()

        changed = convert_legacy_ratings(db)
        assert changed == {"tasks": 1, "study_completions": 1, "review_logs": 6, "question_attempts": 1}
        assert [r.grade for r in db.query(DBReviewLog).order_by(DBReviewLog.time).all()] == [1, 1, 2, 2, 3, 4]
        assert db.get(DBTask, task_id).user_rating == 3
        assert db.query(DBStudyCompletion).first().user_rating == 4
        assert db.query(DBQuestionAttempt).first().mastery_rating == 2
        # Four-level values must not be converted a second time.
        assert convert_legacy_ratings(db) == {}
        assert db.get(DBTask, task_id).user_rating == 3
        db.close()
    finally:
        app.dependency_overrides.clear()


def test_pattern_c_notes_get_fsrs_memory_from_sm2_progress():
    _, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal)
        fresh_id, _ = _seed_note_and_task(SessionLocal)
        db = SessionLocal()
        note = db.get(DBNote, note_id)
        note.interval_days, note.ease_factor = 6, 2.36
        db.commit()
        assert backfill_note_memory(db) == 1
        note = db.get(DBNote, note_id)
        expected = fsrs.memory_from_sm2(6, 2.36)
        assert (note.stability, note.difficulty) == (expected.stability, expected.difficulty)
        assert db.get(DBNote, fresh_id).stability is None  # never reviewed: first grade initialises it
        assert backfill_note_memory(db) == 0
        db.close()
    finally:
        app.dependency_overrides.clear()


def test_graduated_notes_reenter_the_180_day_rotation_once():
    _, SessionLocal = _make_test_client()
    try:
        grad_id, grad_task = _seed_note_and_task(SessionLocal)
        recent_id, recent_task = _seed_note_and_task(SessionLocal)
        active_id, _ = _seed_note_and_task(SessionLocal)
        db = SessionLocal()
        for nid, tid, last in ((grad_id, grad_task, "2026-01-10T09:00:00"), (recent_id, recent_task, "2026-11-01T09:00:00")):
            note = db.get(DBNote, nid)
            note.interval_days, note.next_review_date, note.last_reviewed_at = 500, None, last
            task = db.get(DBTask, tid)
            task.is_completed, task.revision_number = 1, 7
        db.get(DBNote, active_id).interval_days = 400  # still has a pending task: not graduated
        db.commit()

        assert {n.id for n in graduated_notes(db)} == {grad_id, recent_id}
        assert reinstate_graduated_notes(db, today=date(2026, 12, 17)) == 2
        pending = {
            t.note_id: t
            for t in db.query(DBTask).filter(DBTask.is_completed == 0, DBTask.note_id.in_([grad_id, recent_id])).all()
        }
        # Overdue since long ago -> today; otherwise 180 days after the last review.
        assert pending[grad_id].scheduled_date == "2026-12-17"
        assert pending[recent_id].scheduled_date == "2027-04-30"
        assert (pending[grad_id].type, pending[grad_id].revision_number) == ("revision", 8)
        note = db.get(DBNote, recent_id)
        assert (note.interval_days, note.next_review_date) == (180, "2027-04-30")
        assert reinstate_graduated_notes(db, today=date(2026, 12, 17)) == 0
        db.close()
    finally:
        app.dependency_overrides.clear()


def test_run_fsrs_migrations_reports_each_step():
    _, SessionLocal = _make_test_client()
    try:
        db = SessionLocal()
        report = run_fsrs_migrations(db)
        assert report == {
            "ratings": {"tasks": 0, "study_completions": 0, "review_logs": 0, "question_attempts": 0},
            "questions": 0,
            "notes": 0,
            "reinstated_tasks": 0,
        }
        db.close()
    finally:
        app.dependency_overrides.clear()


def test_mark_reviewed_converts_the_legacy_grade_and_schedules_the_next_revision():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal)
        db = SessionLocal()
        db.get(DBNote, note_id).source_doc_id = "doc.nexus"
        db.commit()
        db.close()
        res = client.post("/api/schema-sync/mark-reviewed", json={"source_doc_id": "doc.nexus", "grade": 4})
        assert res.status_code == 200 and res.json()["interval_days"] == 3  # legacy 4 -> 記得 (3)
        db = SessionLocal()
        assert db.get(DBTask, task_id).user_rating == 3
        pending = db.query(DBTask).filter(DBTask.note_id == note_id, DBTask.is_completed == 0).all()
        assert len(pending) == 1 and pending[0].type == "revision"
        db.close()
    finally:
        app.dependency_overrides.clear()
