from datetime import date, datetime, timedelta
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.api.v1.dependencies import limiter
from backend.app.db.base import Base
from backend.app.db.dependency import get_db
from backend.app.db.models import Note as DBNote, QuestionAttempt as DBQuestionAttempt, Task as DBTask, User as DBUser
from backend.app.domain import fsrs
from backend.app.main import app


def _days(n: int) -> str:
    return (date.today() + timedelta(days=n)).isoformat()


def _make_test_client():
    limiter.store.clear()
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    return TestClient(app), TestingSessionLocal


def _seed_note_and_task(SessionLocal, scheduled_date: str = "2026-11-20"):
    db = SessionLocal()
    try:
        user = db.query(DBUser).filter(DBUser.email == "local@mentorion.app").first()
        if not user:
            user = DBUser(
                username="local",
                email="local@mentorion.app",
                hashed_password="local",
                is_active=True,
                created_at=datetime.now().isoformat(),
            )
            db.add(user)
            db.commit()
            db.refresh(user)

        note = DBNote(
            user_id=user.id,
            title="Anchor Date Test Note",
            content="Spaced repetition scheduling test.",
            tags=["ai"],
            type="new",
            pattern="C",
            first_date=scheduled_date,
            ease_factor=2.5,
            interval_days=0,
            repetitions=0,
            created_at=datetime.now().isoformat(),
        )
        db.add(note)
        db.commit()
        db.refresh(note)

        task = DBTask(
            note_id=note.id,
            type="new",
            scheduled_date=scheduled_date,
            revision_number=0,
            is_completed=0,
            is_archived=0,
        )
        db.add(task)
        db.commit()
        db.refresh(task)
        return note.id, task.id
    finally:
        db.close()


def test_complete_task_defaults_to_scheduled_date_anchor():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")

        # Omit anchorOption -> should default to "B" (scheduled_date: 2026-11-20 + 7d = 2026-11-27)
        res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={
                "nextIntervalDays": 7,
                "actualDate": "2026-11-25",
            },
        )
        assert res.status_code == 200

        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.next_review_date == "2026-11-27"
            next_task = (
                db.query(DBTask)
                .filter(DBTask.note_id == note_id, DBTask.is_completed == 0)
                .first()
            )
            assert next_task is not None
            assert next_task.scheduled_date == "2026-11-27"
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_complete_task_actual_date_anchor_option_a():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")

        # Explicit anchorOption="A" -> should add from actualDate (2026-11-25 + 7d = 2026-12-02)
        res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={
                "nextIntervalDays": 7,
                "anchorOption": "A",
                "actualDate": "2026-11-25",
            },
        )
        assert res.status_code == 200

        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.next_review_date == "2026-12-02"
            next_task = (
                db.query(DBTask)
                .filter(DBTask.note_id == note_id, DBTask.is_completed == 0)
                .first()
            )
            assert next_task is not None
            assert next_task.scheduled_date == "2026-12-02"
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_complete_task_fsrs_defaults_to_scheduled_date_anchor():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")

        # First FSRS grade 3 (記得): S = w[2] = 3.173 -> 3 days from the scheduled date.
        res = client.post(f"/api/tasks/{task_id}/complete", json={"rating": 3, "actualDate": "2026-11-25"})
        assert res.status_code == 200
        assert res.json()["nextInterval"] == 3
        assert res.json()["masteryLevel"] == 2

        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.next_review_date == "2026-11-23"
            assert (note.stability, note.difficulty) == (3.173, 5.2824)
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_record_review_by_source_anchor_options():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.source_doc_id = "doc.anchor_external"
            db.commit()
        finally:
            db.close()

        # Default anchor "B": first grade 3 -> 3 days after the scheduled date.
        res_b = client.post(
            "/api/review/record-by-source",
            json={"source_doc_id": "doc.anchor_external", "grade": 3, "actual_date": "2026-11-25"},
        )
        assert res_b.status_code == 200
        body = res_b.json()
        assert body["mode"] == "fsrs" and body["grade"] == 3
        assert body["next_review_date"] == "2026-11-23"
        assert body["graduated"] is False

        # Legacy "sm2" mode: 0-5 rating 4 -> grade 3; anchor "A" counts from the actual date.
        res_a = client.post(
            "/api/review/record-by-source",
            json={
                "source_doc_id": "doc.anchor_external",
                "mode": "sm2",
                "rating": 4,
                "anchor_option": "A",
                "actual_date": "2026-11-25",
            },
        )
        assert res_a.status_code == 200
        assert res_a.json()["grade"] == 3
        # last_reviewed_at is "now", so a back-dated actual date counts as a same-day review.
        expected = fsrs.next_memory(fsrs.init_memory(3), 0, 3)
        days = fsrs.interval_days(expected.stability)
        assert res_a.json()["interval_days"] == days
        assert res_a.json()["next_review_date"] == (date(2026, 11, 25) + timedelta(days=days)).isoformat()
    finally:
        app.dependency_overrides.clear()


def test_complete_task_caps_at_180_days_and_keeps_rotating():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.repetitions = 5
            note.interval_days = 200  # legacy SM-2 progress, no FSRS state yet
            note.ease_factor = 2.5
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            task.type = "revision"
            task.revision_number = 5
            db.commit()
        finally:
            db.close()

        res = client.post(f"/api/tasks/{task_id}/complete", json={"rating": 3, "actualDate": "2026-11-20"})
        assert res.status_code == 200
        body = res.json()
        assert body["nextInterval"] == 180
        assert body["nextReviewDate"] == "2027-05-19"
        assert body["masteryLevel"] == 6
        assert "graduated" not in body

        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            expected = fsrs.next_memory(fsrs.memory_from_sm2(200, 2.5), 200, 3)
            assert note.stability == expected.stability
            pending = db.query(DBTask).filter(DBTask.note_id == note_id, DBTask.is_completed == 0).all()
            assert [t.scheduled_date for t in pending] == ["2027-05-19"]
            assert pending[0].revision_number == 6
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_complete_task_forgot_shortens_the_fsrs_interval():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.repetitions = 5
            note.interval_days = 120
            note.stability = 120.0
            note.difficulty = 6.0
            note.last_reviewed_at = "2026-07-23T09:00:00"
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            task.type = "revision"
            task.revision_number = 5
            db.commit()
        finally:
            db.close()

        res = client.post(f"/api/tasks/{task_id}/complete", json={"rating": 1, "actualDate": "2026-11-20"})
        assert res.status_code == 200
        expected = fsrs.next_memory(fsrs.Memory(120.0, 6.0), 120, 1)
        days = fsrs.interval_days(expected.stability)
        assert days < 30
        assert res.json()["nextInterval"] == days

        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert (note.stability, note.difficulty) == (expected.stability, expected.difficulty)
            assert note.next_review_date == (date(2026, 11, 20) + timedelta(days=days)).isoformat()
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_complete_task_custom_interval_is_capped_at_180_days():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={"rating": 4, "nextIntervalDays": 400, "actualDate": "2026-11-20"},
        )
        assert res.status_code == 200
        assert res.json()["nextInterval"] == 180
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.next_review_date == "2027-05-19"
            # The grade still updates FSRS memory (first grade 4: S = w[3]).
            assert note.stability == fsrs.init_memory(4).stability
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_uncomplete_capped_task_restores_next_review_date():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.repetitions = 5
            note.interval_days = 200
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            task.type = "revision"
            task.revision_number = 5
            db.commit()
        finally:
            db.close()

        assert client.post(f"/api/tasks/{task_id}/complete", json={"rating": 3, "actualDate": "2026-11-20"}).json()["nextInterval"] == 180
        assert client.post(f"/api/tasks/{task_id}/uncomplete").status_code == 200

        db = SessionLocal()
        try:
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert task.is_completed == 0
            assert note.next_review_date == "2026-11-20"
            pending = db.query(DBTask).filter(DBTask.note_id == note_id, DBTask.is_completed == 0).all()
            assert [t.id for t in pending] == [task_id]
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_practice_log_creates_completed_today_practice_and_updates_stats():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        today_str = datetime.now().strftime("%Y-%m-%d")

        res = client.post(
            "/api/tasks/practice-log",
            json={
                "note_id": note_id,
                "scheduled_date": today_str,
                "questions_answered": 5,
            },
        )
        assert res.status_code == 201
        body = res.json()
        assert body["ok"] is True
        assert body["scheduled_date"] == today_str

        db = SessionLocal()
        try:
            practice_task = db.query(DBTask).filter(DBTask.id == body["task_id"]).first()
            assert practice_task is not None
            assert practice_task.type == "practice"
            assert practice_task.is_completed == 1
            assert practice_task.scheduled_date == today_str
        finally:
            db.close()

        stats_res = client.get("/api/stats")
        assert stats_res.status_code == 200
        stats = stats_res.json()
        assert stats["totalCompletedPractice"] == 1
        assert today_str in stats["activityHeatmap"]
        assert stats["activityHeatmap"][today_str]["tasks"] >= 1
        assert stats["activeDays"] >= 1
        assert stats["currentStreak"] >= 1
    finally:
        app.dependency_overrides.clear()


def test_from_note_practice_preserves_practice_type_and_does_not_spawn_revision():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")

        create_res = client.post(
            "/api/tasks/from-note",
            json={
                "note_id": note_id,
                "type": "practice",
                "pattern": "C",
                "first_date": "2026-11-22",
            },
        )
        assert create_res.status_code == 201
        practice_task_id = create_res.json()["task_id"]

        db = SessionLocal()
        try:
            t = db.query(DBTask).filter(DBTask.id == practice_task_id).first()
            assert t is not None
            assert t.type == "practice"
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.first_date == "2026-11-20"
        finally:
            db.close()

        complete_res = client.post(
            f"/api/tasks/{practice_task_id}/complete",
            json={"rating": 4, "actualDate": "2026-11-22"},
        )
        assert complete_res.status_code == 200
        assert complete_res.json()["nextInterval"] is None

        db = SessionLocal()
        try:
            tasks_for_note = db.query(DBTask).filter(DBTask.note_id == note_id).all()
            # Only the original seeded task and this completed practice task exist (no new revision spawned)
            assert len(tasks_for_note) == 2
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_question_attempts_mastery_and_stats_by_difficulty():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        today_str = datetime.now().strftime("%Y-%m-%d")

        # 1. Wrong answer on an unseen question -> FSRS grade 1: S = w[0], mastery 1, back tomorrow.
        res1 = client.post(
            "/api/questions/attempt",
            json={"note_id": note_id, "question_id": "q_1", "difficulty_stars": 4, "is_correct": False, "mode": "quiz"},
        )
        assert res1.status_code == 200
        assert res1.json()["mastery_score"] == 1
        assert res1.json()["attempts"] == 1
        assert res1.json()["next_review_date"] == _days(1)

        # 2. Four-level grade with update_only=True -> reschedules without counting another attempt.
        res2 = client.post(
            "/api/questions/attempt",
            json={"note_id": note_id, "question_id": "q_1", "difficulty_stars": 4, "mastery_rating": 4, "update_only": True},
        )
        assert res2.status_code == 200
        assert res2.json()["attempts"] == 1
        expected = fsrs.next_memory(fsrs.init_memory(1), 0, 4)
        assert res2.json()["mastery_score"] == fsrs.mastery_level(expected)

        # 3. Correct answer on an unseen question -> grade 3: S = 3.173, mastery 2, back in 3 days.
        res3 = client.post(
            "/api/questions/attempt",
            json={"note_id": note_id, "question_id": "q_2", "difficulty_stars": 2, "is_correct": True, "mode": "revision"},
        )
        assert res3.status_code == 200
        assert res3.json()["mastery_score"] == 2
        assert res3.json()["next_review_date"] == _days(3)

        mastery = client.get(f"/api/questions/mastery?note_id={note_id}").json()["mastery"]
        assert mastery["q_2"]["mastery_score"] == 2

        stats = client.get("/api/stats").json()
        assert stats["totalQuestionsAnswered"] == 2
        assert stats["questionsByDifficulty"] == {"1": 0, "2": 1, "3": 0, "4": 1, "5": 0}
        assert stats["activityHeatmap"][today_str]["questions"] == 2
    finally:
        app.dependency_overrides.clear()


def test_pattern_a_and_b_four_level_steps_and_180_day_cap():
    client, SessionLocal = _make_test_client()
    try:
        note_id_a, task_id_a = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-01")
        note_id_b, task_id_b = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-01")
        db = SessionLocal()
        try:
            note_a = db.query(DBNote).filter(DBNote.id == note_id_a).first()
            note_a.pattern = "A"
            note_b = db.query(DBNote).filter(DBNote.id == note_id_b).first()
            note_b.pattern = "B"
            note_b.repetitions = 4  # step 4 (3^4 = 81d)
            note_b.interval_days = 81
            db.commit()
        finally:
            db.close()

        def _next_pending_id(note_id: int) -> int:
            s = SessionLocal()
            try:
                t = s.query(DBTask).filter(DBTask.note_id == note_id, DBTask.is_completed == 0).first()
                assert t is not None
                return t.id
            finally:
                s.close()

        def complete(task_id: int, rating: int, day: str):
            res = client.post(
                f"/api/tasks/{task_id}/complete",
                json={"rating": rating, "anchorOption": "B", "actualDate": day},
            )
            assert res.status_code == 200, res.text
            return res.json()

        # First study always starts at step 0 (1 day), whatever the grade.
        assert complete(task_id_a, 4, "2026-11-01")["nextReviewDate"] == "2026-11-02"
        # 記得 (3) and 簡單 (4) step up: 2d, then 4d.
        assert complete(_next_pending_id(note_id_a), 3, "2026-11-02")["nextInterval"] == 2
        assert complete(_next_pending_id(note_id_a), 4, "2026-11-04")["nextInterval"] == 4
        # 困難 (2) keeps the step.
        assert complete(_next_pending_id(note_id_a), 2, "2026-11-08")["nextInterval"] == 4
        # 忘了 (1) drops one step.
        back = complete(_next_pending_id(note_id_a), 1, "2026-11-12")
        assert (back["nextInterval"], back["nextReviewDate"]) == (2, "2026-11-14")
        assert client.post(
            f"/api/tasks/{_next_pending_id(note_id_a)}/complete", json={"rating": 0}
        ).status_code == 200  # out-of-range grades are clamped to 1..4

        # Pattern B: 81d -> 3^5 = 243d is capped at 180d; it keeps rotating at 180d with mastery 6.
        b1 = complete(task_id_b, 3, "2026-11-01")
        assert (b1["nextInterval"], b1["nextReviewDate"], b1["masteryLevel"]) == (180, "2027-04-30", 6)
        b2 = complete(_next_pending_id(note_id_b), 4, "2027-04-30")
        assert (b2["nextInterval"], b2["nextReviewDate"]) == (180, "2027-10-27")
        # 忘了 at the cap drops one step: 3^4 = 81d.
        assert complete(_next_pending_id(note_id_b), 1, "2027-10-27")["nextInterval"] == 81
    finally:
        app.dependency_overrides.clear()


def test_single_active_revision_invariant_and_multiple_practices_allowed():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")

        # Attempting to schedule a second active revision must fail with 409
        dup_rev = client.post(
            "/api/tasks/from-note",
            json={
                "note_id": note_id,
                "type": "new",
                "pattern": "A",
                "first_date": "2026-11-21",
            },
        )
        assert dup_rev.status_code == 409

        # Multiple Practice tasks on the same note are allowed
        p1 = client.post(
            "/api/tasks/from-note",
            json={"note_id": note_id, "type": "practice", "pattern": "C", "first_date": "2026-11-21"},
        )
        p2 = client.post(
            "/api/tasks/from-note",
            json={"note_id": note_id, "type": "practice", "pattern": "C", "first_date": "2026-11-22"},
        )
        assert p1.status_code == 201
        assert p2.status_code == 201
    finally:
        app.dependency_overrides.clear()


def test_deleting_note_terminates_all_linked_tasks():
    client, SessionLocal = _make_test_client()
    try:
        note_id_1, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        note_id_2, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-21")

        # Add a practice task to note_id_1 too
        p_res = client.post(
            "/api/tasks/practice-log",
            json={"note_id": note_id_1, "scheduled_date": "2026-11-20", "questions_answered": 3},
        )
        assert p_res.status_code == 201

        del1 = client.delete(f"/api/notes/{note_id_1}")
        assert del1.status_code == 200
        del2 = client.delete(f"/api/library/notes/{note_id_2}")
        assert del2.status_code == 200

        db = SessionLocal()
        try:
            assert db.query(DBTask).filter(DBTask.note_id == note_id_1).all() == []
            assert db.query(DBTask).filter(DBTask.note_id == note_id_2).all() == []
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_batch_question_attempts_use_fsrs():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        res1 = client.post(
            "/api/questions/attempts/batch",
            json={
                "items": [
                    {"note_id": note_id, "question_id": "q_a", "difficulty_stars": 3, "is_correct": True, "mode": "quiz"},
                    {"note_id": note_id, "question_id": "q_b", "difficulty_stars": 5, "is_correct": False, "mode": "quiz"},
                ]
            },
        )
        assert res1.status_code == 200
        body1 = res1.json()
        assert body1["recorded"] == 2
        assert (body1["mastery"]["q_a"]["mastery_score"], body1["mastery"]["q_a"]["next_review_date"]) == (2, _days(3))
        assert (body1["mastery"]["q_b"]["mastery_score"], body1["mastery"]["q_b"]["next_review_date"]) == (1, _days(1))
        assert body1["mastery"]["q_a"]["stability"] == 3.173

        stats = client.get("/api/stats").json()
        assert stats["totalQuestionsAnswered"] == 2
        assert stats["questionsByDifficulty"] == {"1": 0, "2": 0, "3": 1, "4": 0, "5": 1}
    finally:
        app.dependency_overrides.clear()


def test_quiz_pool_multi_note_returns_questions_with_note_metadata_and_mastery(tmp_path, monkeypatch):
    from backend.app.domain.question_bank import append_questions_for_note
    from backend.app.schemas.quiz import TrueFalseQuestion

    client, SessionLocal = _make_test_client()
    try:
        note_id_1, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        note_id_2, task_id_2 = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-21")

        db = SessionLocal()
        try:
            n1 = db.query(DBNote).filter(DBNote.id == note_id_1).first()
            n1.title = "Note Alpha"
            n1.pattern = "A"
            n2 = db.query(DBNote).filter(DBNote.id == note_id_2).first()
            n2.title = "Note Beta"
            n2.pattern = "B"
            # Mark note_2's revision completed so note_2 has NO active revision -> falls back to "C"
            t2 = db.query(DBTask).filter(DBTask.id == task_id_2).first()
            t2.is_completed = 1
            db.commit()

            append_questions_for_note(
                db,
                n1,
                [TrueFalseQuestion(prompt="Alpha TF?", answer=True, difficulty=2, source="manual")],
            )
            append_questions_for_note(
                db,
                n2,
                [TrueFalseQuestion(prompt="Beta TF?", answer=False, difficulty=4, source="manual")],
            )
        finally:
            db.close()

        res = client.post("/api/quiz/pool", json={"note_ids": [note_id_1, note_id_2]})
        assert res.status_code == 200
        body = res.json()
        assert body["total"] == 2
        by_title = {q["owner_note_title"]: q for q in body["questions"]}
        assert by_title["Note Alpha"]["owner_note_pattern"] == "A"
        assert by_title["Note Alpha"]["owner_has_revision"] is True
        assert by_title["Note Beta"]["owner_note_pattern"] == "C"
        assert by_title["Note Beta"]["owner_has_revision"] is False
    finally:
        app.dependency_overrides.clear()


def test_interleaved_practice_log_creates_calendar_practice_without_cluttering_library():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        today_str = datetime.now().strftime("%Y-%m-%d")

        res = client.post(
            "/api/tasks/practice-log",
            json={
                "note_id": None,
                "scheduled_date": today_str,
                "questions_answered": 8,
                "title": "綜合強化練習 · Interleaved Recall",
            },
        )
        assert res.status_code == 201
        body = res.json()
        assert body["ok"] is True

        # Hidden system anchor note must NOT appear in Library or inflate totalNotes
        notes_res = client.get("/api/notes")
        assert notes_res.status_code == 200
        assert [n["id"] for n in notes_res.json()] == [note_id]

        stats = client.get("/api/stats").json()
        assert stats["totalNotes"] == 1
        assert stats["totalCompletedPractice"] == 1

        # Calendar /tasks MUST still show the logged Practice task
        tasks_res = client.get("/api/tasks")
        assert tasks_res.status_code == 200
        practice_tasks = [t for t in tasks_res.json() if t["type"] == "practice"]
        assert len(practice_tasks) == 1
        assert practice_tasks[0]["is_completed"] == 1
        assert "Interleaved Recall" in practice_tasks[0]["note_title"]
    finally:
        app.dependency_overrides.clear()


def test_uncomplete_rolls_back_pattern_a_and_fsrs_state():
    client, SessionLocal = _make_test_client()
    try:
        # 1. Pattern A rollback
        note_id_a, task_id_a = _seed_note_and_task(SessionLocal, scheduled_date="2026-12-01")
        db = SessionLocal()
        try:
            db.query(DBNote).filter(DBNote.id == note_id_a).first().pattern = "A"
            db.commit()
        finally:
            db.close()

        assert client.post(f"/api/tasks/{task_id_a}/complete", json={"rating": 4, "actualDate": "2026-12-01"}).json()["nextInterval"] == 1
        assert client.post(f"/api/tasks/{task_id_a}/uncomplete").status_code == 200
        db = SessionLocal()
        try:
            note_a = db.query(DBNote).filter(DBNote.id == note_id_a).first()
            assert (note_a.repetitions, note_a.interval_days, note_a.next_review_date) == (0, 0, "2026-12-01")
            pending_a = db.query(DBTask).filter(DBTask.note_id == note_id_a, DBTask.is_completed == 0).all()
            assert [t.id for t in pending_a] == [task_id_a]
        finally:
            db.close()
        assert client.post(f"/api/tasks/{task_id_a}/complete", json={"rating": 4, "actualDate": "2026-12-01"}).json()["nextInterval"] == 1

        # 2. Pattern C (FSRS): undoing the second review restores the first review's memory state.
        note_id_c, task_c0 = _seed_note_and_task(SessionLocal, scheduled_date="2026-12-01")
        first = client.post(f"/api/tasks/{task_c0}/complete", json={"rating": 3, "actualDate": "2026-12-01"}).json()
        assert first["nextInterval"] == 3
        db = SessionLocal()
        try:
            row = db.query(DBTask).filter(DBTask.note_id == note_id_c, DBTask.is_completed == 0).first()
            task_c1, task_c1_date = row.id, row.scheduled_date
        finally:
            db.close()

        second = client.post(f"/api/tasks/{task_c1}/complete", json={"rating": 3, "actualDate": task_c1_date}).json()
        assert client.post(f"/api/tasks/{task_c1}/uncomplete").status_code == 200
        db = SessionLocal()
        try:
            note_c = db.query(DBNote).filter(DBNote.id == note_id_c).first()
            assert (note_c.stability, note_c.difficulty) == (3.173, 5.2824)
            assert note_c.interval_days == 3
            assert note_c.next_review_date == task_c1_date
        finally:
            db.close()
        again = client.post(f"/api/tasks/{task_c1}/complete", json={"rating": 3, "actualDate": task_c1_date}).json()
        assert again["nextInterval"] == second["nextInterval"]
    finally:
        app.dependency_overrides.clear()


def test_stats_completed_series_and_multi_tag_filter():
    client, SessionLocal = _make_test_client()
    try:
        db = SessionLocal()
        try:
            user = DBUser(
                username="local",
                email="local@mentorion.app",
                hashed_password="local",
                is_active=True,
                created_at="2026-12-09T00:00:00Z",
            )
            db.add(user)
            db.commit()
            db.refresh(user)

            n_cv = DBNote(
                user_id=user.id,
                title="ViT Architecture",
                content="Vision Transformer.",
                tags=["computer-vision"],
                type="new",
                pattern="A",
                created_at="2026-12-01T00:00:00Z",
                first_date="2026-12-01",
                interval_days=512,
                repetitions=9,
                next_review_date=None,
            )
            n_nlp = DBNote(
                user_id=user.id,
                title="RoPE Positional Encoding",
                content="Rotary embeddings.",
                tags=["nlp"],
                type="new",
                pattern="A",
                created_at="2026-12-01T00:00:00Z",
                first_date="2026-12-01",
                interval_days=4,
                repetitions=2,
                next_review_date="2026-12-20",
            )
            n_cache = DBNote(
                user_id=user.id,
                title="HTTP Caching",
                content="ETag and max-age.",
                tags=["caching"],
                type="new",
                pattern="B",
                created_at="2026-12-01T00:00:00Z",
                first_date="2026-12-01",
                interval_days=729,
                repetitions=6,
                next_review_date=None,
            )
            db.add_all([n_cv, n_nlp, n_cache])
            db.commit()
            for n in (n_cv, n_nlp, n_cache):
                db.refresh(n)

            db.add_all(
                [
                    DBTask(
                        note_id=n_cv.id,
                        type="new",
                        scheduled_date="2026-12-01",
                        revision_number=0,
                        is_completed=1,
                        completed_at="2026-12-01T10:00:00Z",
                    ),
                    DBTask(
                        note_id=n_nlp.id,
                        type="new",
                        scheduled_date="2026-12-01",
                        revision_number=0,
                        is_completed=1,
                        completed_at="2026-12-01T11:00:00Z",
                    ),
                    DBTask(
                        note_id=n_cache.id,
                        type="practice",
                        scheduled_date="2026-12-02",
                        revision_number=0,
                        is_completed=1,
                        completed_at="2026-12-02T09:00:00Z",
                    ),
                    DBQuestionAttempt(
                        user_id=user.id,
                        note_id=n_cv.id,
                        question_id="q_cv_1",
                        difficulty_stars=3,
                        is_correct=True,
                        mode="quiz",
                        created_at="2026-12-01T10:05:00Z",
                    ),
                    DBQuestionAttempt(
                        user_id=user.id,
                        note_id=n_nlp.id,
                        question_id="q_nlp_1",
                        difficulty_stars=4,
                        is_correct=True,
                        mode="quiz",
                        created_at="2026-12-01T11:05:00Z",
                    ),
                    DBQuestionAttempt(
                        user_id=user.id,
                        note_id=n_nlp.id,
                        question_id="q_nlp_2",
                        difficulty_stars=2,
                        is_correct=False,
                        mode="quiz",
                        created_at="2026-12-01T11:10:00Z",
                    ),
                ]
            )
            db.commit()
        finally:
            db.close()

        # All mode
        all_stats = client.get("/api/stats").json()
        assert all_stats["completedSeries"] == 2
        assert all_stats["availableTags"] == ["caching", "computer-vision", "nlp"]
        assert all_stats["selectedTags"] == []
        assert all_stats["totalNotes"] == 3
        assert all_stats["totalQuestionsAnswered"] == 3
        assert sum(all_stats["questionsByType"].values()) == 3
        assert all_stats["todayDueRevisionsCompleted"] == 0
        assert all_stats["todayDueRevisionsTotal"] == 0

        # Single tag filter
        cv_stats = client.get("/api/stats", params={"tags": ["computer-vision"]}).json()
        assert cv_stats["completedSeries"] == 1
        assert cv_stats["totalNotes"] == 1
        assert cv_stats["totalQuestionsAnswered"] == 1
        assert sum(cv_stats["questionsByType"].values()) == 1
        assert cv_stats["selectedTags"] == ["computer-vision"]
        assert cv_stats["availableTags"] == ["caching", "computer-vision", "nlp"]

        # Multi-tag filter (toggle multiple)
        multi_stats = client.get(
            "/api/stats", params=[("tags", "computer-vision"), ("tags", "caching")]
        ).json()
        assert multi_stats["completedSeries"] == 2
        assert multi_stats["totalNotes"] == 2
        assert multi_stats["totalQuestionsAnswered"] == 1
        assert multi_stats["selectedTags"] == ["caching", "computer-vision"]
        assert len(multi_stats["tagStats"]) == 2
        assert all(isinstance(row["completedRevision"], int) for row in multi_stats["tagStats"])
        assert sum(row["completedRevision"] for row in all_stats["tagStats"]) == all_stats["totalCompletedRevision"]
    finally:
        app.dependency_overrides.clear()


def test_from_note_on_a_progressed_note_continues_the_schedule():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-01")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.pattern = "B"
            note.repetitions = 5
            note.interval_days = 180
            db.commit()
        finally:
            db.close()

        done = client.post(f"/api/tasks/{task_id}/complete", json={"rating": 3, "actualDate": "2026-11-01"}).json()
        assert done["masteryLevel"] == 6
        assert client.get("/api/stats").json()["completedSeries"] == 1

        # The next revision already exists: a second one is refused (single pending revision).
        dup = client.post(
            "/api/tasks/from-note",
            json={"note_id": note_id, "type": "new", "pattern": "A", "first_date": "2026-12-10"},
        )
        assert dup.status_code == 409
    finally:
        app.dependency_overrides.clear()


def test_archived_note_hides_pending_tasks_and_resumes_them():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        res = client.patch(f"/api/notes/{note_id}/status", json={"status": "archived"})
        assert res.status_code == 200 and res.json() == {"id": note_id, "status": "archived", "tasks_changed": 1}
        assert [t["id"] for t in client.get("/api/tasks").json()] == []
        assert client.get("/api/notes").json()[0]["status"] == "archived"
        refused = client.post(
            "/api/tasks/from-note",
            json={"note_id": note_id, "type": "revision", "pattern": "C", "first_date": "2026-12-10"},
        )
        assert refused.status_code == 409

        res = client.patch(f"/api/notes/{note_id}/status", json={"status": "active"})
        assert res.json()["tasks_changed"] == 1
        tasks = client.get("/api/tasks").json()
        assert [(t["id"], t["scheduled_date"]) for t in tasks] == [(task_id, "2026-11-20")]
        assert tasks[0]["note_status"] == "active"
    finally:
        app.dependency_overrides.clear()


def test_schema_sync_terminates_uncompleted_tasks_for_deleted_external_file(tmp_path):
    client, SessionLocal = _make_test_client()
    try:
        doc_a = tmp_path / "Systems" / "cache" / "index.md"
        doc_b = tmp_path / "Systems" / "wal" / "index.md"
        doc_a.parent.mkdir(parents=True, exist_ok=True)
        doc_b.parent.mkdir(parents=True, exist_ok=True)
        doc_a.write_text(
            "---\nid: doc.cache\ntitle: Cache\ntags: [cache]\nreview: fresh\n---\nCache body.\n",
            encoding="utf-8",
        )
        doc_b.write_text(
            "---\nid: doc.wal\ntitle: WAL\ntags: [wal]\nreview: fresh\n---\nWAL body.\n",
            encoding="utf-8",
        )

        imp1 = client.post(
            "/api/schema-sync/import",
            json={
                "source_dir": str(tmp_path),
                "schema_name": "nexus",
                "only_fresh": False,
                "create_tasks": True,
            },
        )
        assert imp1.status_code == 200
        assert imp1.json()["created"] == 2

        # Delete doc_b externally on disk and re-sync
        doc_b.unlink()
        imp2 = client.post(
            "/api/schema-sync/import",
            json={
                "source_dir": str(tmp_path),
                "schema_name": "nexus",
                "only_fresh": False,
                "create_tasks": False,
            },
        )
        assert imp2.status_code == 200
        assert imp2.json()["terminated_missing_tasks"] == 1

        db = SessionLocal()
        try:
            note_a = db.query(DBNote).filter(DBNote.source_doc_id == "doc.cache").first()
            note_b = db.query(DBNote).filter(DBNote.source_doc_id == "doc.wal").first()
            pending_a = db.query(DBTask).filter(DBTask.note_id == note_a.id, DBTask.is_completed == 0).count()
            pending_b = db.query(DBTask).filter(DBTask.note_id == note_b.id, DBTask.is_completed == 0).count()
            assert pending_a == 1
            assert pending_b == 0
            assert note_b.next_review_date is None
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()
