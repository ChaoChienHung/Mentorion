from datetime import datetime
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.api.v1.dependencies import limiter
from backend.app.db.base import Base
from backend.app.db.dependency import get_db
from backend.app.db.models import Note as DBNote, QuestionAttempt as DBQuestionAttempt, Task as DBTask, User as DBUser
from backend.app.main import app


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
            category="AI",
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


def test_complete_task_sm2_defaults_to_scheduled_date_anchor():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")

        # SM-2 first repetition (repetitions=0, rating=4 -> interval=1 day from 2026-11-20 = 2026-11-21)
        res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={
                "rating": 4,
                "actualDate": "2026-11-25",
            },
        )
        assert res.status_code == 200

        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.next_review_date == "2026-11-21"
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

        # Default anchor_option="B" -> adds 1d to scheduled_date (2026-11-20 -> 2026-11-21)
        res_b = client.post(
            "/api/review/record-by-source",
            json={
                "source_doc_id": "doc.anchor_external",
                "mode": "sm2",
                "rating": 4,
                "actual_date": "2026-11-25",
            },
        )
        assert res_b.status_code == 200
        assert res_b.json()["next_review_date"] == "2026-11-21"

        # Explicit anchor_option="A" -> adds 6d (2nd rep) to actual_date (2026-11-25 -> 2026-12-01)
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
        assert res_a.json()["next_review_date"] == "2026-12-01"
    finally:
        app.dependency_overrides.clear()


def test_complete_task_sm2_graduates_when_interval_reaches_365():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.repetitions = 5
            note.interval_days = 200
            note.ease_factor = 2.5
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            task.type = "revision"
            task.revision_number = 5
            db.commit()
        finally:
            db.close()

        # 200 * 2.5 = 500 >= 365 -> graduates
        res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={"rating": 4, "actualDate": "2026-11-20"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["graduated"] is True
        assert body["nextInterval"] is None

        db = SessionLocal()
        try:
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            assert task.is_completed == 1
            assert task.is_archived == 0
            pending = (
                db.query(DBTask)
                .filter(DBTask.note_id == note_id, DBTask.is_completed == 0)
                .all()
            )
            assert pending == []
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.next_review_date is None
            assert note.interval_days >= 365
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_complete_task_sm2_does_not_graduate_when_rating_below_3():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.repetitions = 5
            note.interval_days = 343
            note.ease_factor = 2.0
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            task.type = "revision"
            task.revision_number = 5
            db.commit()
        finally:
            db.close()

        res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={"rating": 2, "actualDate": "2026-11-20"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["graduated"] is False
        assert body["nextInterval"] == 1

        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.interval_days == 1
            assert note.repetitions == 0
            assert note.next_review_date == "2026-11-21"
            next_task = (
                db.query(DBTask)
                .filter(DBTask.note_id == note_id, DBTask.is_completed == 0)
                .first()
            )
            assert next_task is not None
            assert next_task.scheduled_date == "2026-11-21"
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_complete_task_sm2_schedules_normally_below_365():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.repetitions = 3
            note.interval_days = 100
            note.ease_factor = 2.5
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            task.type = "revision"
            task.revision_number = 3
            db.commit()
        finally:
            db.close()

        # 100 * 2.5 = 250 < 365 -> schedules normally
        res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={"rating": 4, "actualDate": "2026-11-20"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["graduated"] is False
        assert body["nextInterval"] == 250

        db = SessionLocal()
        try:
            next_task = (
                db.query(DBTask)
                .filter(DBTask.note_id == note_id, DBTask.is_completed == 0)
                .first()
            )
            assert next_task is not None
            assert next_task.scheduled_date == "2027-07-28"
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_record_review_by_source_sm2_graduates_at_365():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.source_doc_id = "doc.graduate"
            note.repetitions = 5
            note.interval_days = 300
            note.ease_factor = 2.0
            db.commit()
        finally:
            db.close()

        res = client.post(
            "/api/review/record-by-source",
            json={
                "source_doc_id": "doc.graduate",
                "mode": "sm2",
                "rating": 4,
                "actual_date": "2026-11-20",
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["graduated"] is True
        assert body["next_review_date"] is None

        db = SessionLocal()
        try:
            pending = (
                db.query(DBTask)
                .filter(DBTask.note_id == note_id, DBTask.is_completed == 0)
                .all()
            )
            assert pending == []
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.next_review_date is None
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_uncomplete_graduated_task_restores_next_review_date():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.repetitions = 5
            note.interval_days = 200
            note.ease_factor = 2.5
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            task.type = "revision"
            task.revision_number = 5
            db.commit()
        finally:
            db.close()

        grad_res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={"rating": 4, "actualDate": "2026-11-20"},
        )
        assert grad_res.status_code == 200
        assert grad_res.json()["graduated"] is True

        uncomp_res = client.post(f"/api/tasks/{task_id}/uncomplete")
        assert uncomp_res.status_code == 200

        db = SessionLocal()
        try:
            task = db.query(DBTask).filter(DBTask.id == task_id).first()
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert task.is_completed == 0
            assert note.next_review_date == "2026-11-20"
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

        # 1. Wrong answer on unseen 4-star question -> pure -1 clamped at 0, attempts=1, no per-question schedule
        res1 = client.post(
            "/api/questions/attempt",
            json={
                "note_id": note_id,
                "question_id": "q_1",
                "difficulty_stars": 4,
                "is_correct": False,
                "mode": "quiz",
            },
        )
        assert res1.status_code == 200
        assert res1.json()["mastery_score"] == 0
        assert res1.json()["attempts"] == 1
        assert res1.json()["next_review_date"] is None

        # 2. Manual mastery override with update_only=True -> does not double-count attempts
        res2 = client.post(
            "/api/questions/attempt",
            json={
                "note_id": note_id,
                "question_id": "q_1",
                "difficulty_stars": 4,
                "mastery_rating": 3,
                "update_only": True,
            },
        )
        assert res2.status_code == 200
        assert res2.json()["mastery_score"] == 3
        assert res2.json()["attempts"] == 1

        # 3. Correct answer on unseen 2-star question -> pure +1 from 0 -> 1
        res3 = client.post(
            "/api/questions/attempt",
            json={
                "note_id": note_id,
                "question_id": "q_2",
                "difficulty_stars": 2,
                "is_correct": True,
                "mode": "revision",
            },
        )
        assert res3.status_code == 200
        assert res3.json()["mastery_score"] == 1
        assert res3.json()["next_review_date"] is None

        mastery_res = client.get(f"/api/questions/mastery?note_id={note_id}")
        assert mastery_res.status_code == 200
        mastery = mastery_res.json()["mastery"]
        assert mastery["q_1"]["mastery_score"] == 3
        assert mastery["q_2"]["mastery_score"] == 1

        stats_res = client.get("/api/stats")
        assert stats_res.status_code == 200
        stats = stats_res.json()
        assert stats["totalQuestionsAnswered"] == 2
        assert stats["questionsByDifficulty"] == {"1": 0, "2": 1, "3": 0, "4": 1, "5": 0}
        assert stats["activityHeatmap"][today_str]["questions"] == 2
    finally:
        app.dependency_overrides.clear()


def test_pattern_a_and_b_complete_updates_next_review_date_and_graduates():
    client, SessionLocal = _make_test_client()
    try:
        note_id_a, task_id_a = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-01")
        note_id_b, task_id_b = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-01")
        db = SessionLocal()
        try:
            note_a = db.query(DBNote).filter(DBNote.id == note_id_a).first()
            note_a.pattern = "A"
            note_a.repetitions = 0
            note_a.interval_days = 0  # Initial study starts at stage 0 (2^0 = 1d)
            note_b = db.query(DBNote).filter(DBNote.id == note_id_b).first()
            note_b.pattern = "B"
            note_b.repetitions = 4  # Stage 4 (3^4 = 81d)
            note_b.interval_days = 81
            db.commit()
        finally:
            db.close()

        def _next_pending_id(note_id: str) -> str:
            s = SessionLocal()
            try:
                t = s.query(DBTask).filter(DBTask.note_id == note_id, DBTask.is_completed == 0).first()
                assert t is not None
                return t.id
            finally:
                s.close()

        # Pattern A initial study -> stage 0 (2^0 = 1d) regardless of high rating
        res_a0 = client.post(
            f"/api/tasks/{task_id_a}/complete",
            json={"rating": 4, "anchorOption": "B", "actualDate": "2026-11-01"},
        )
        assert res_a0.status_code == 200
        assert res_a0.json()["nextInterval"] == 1
        assert res_a0.json()["nextReviewDate"] == "2026-11-02"

        # Rating 4 -> advance stage 0 -> 1 (2^1 = 2d)
        res_a1 = client.post(
            f"/api/tasks/{_next_pending_id(note_id_a)}/complete",
            json={"rating": 4, "anchorOption": "B", "actualDate": "2026-11-02"},
        )
        assert res_a1.status_code == 200
        assert res_a1.json()["nextInterval"] == 2
        assert res_a1.json()["nextReviewDate"] == "2026-11-04"

        # Rating 5 -> advance stage 1 -> 2 (2^2 = 4d)
        res_a2 = client.post(
            f"/api/tasks/{_next_pending_id(note_id_a)}/complete",
            json={"rating": 5, "anchorOption": "B", "actualDate": "2026-11-04"},
        )
        assert res_a2.status_code == 200
        assert res_a2.json()["nextInterval"] == 4
        assert res_a2.json()["nextReviewDate"] == "2026-11-08"

        # Rating 3 -> maintain same stage 2 (2^2 = 4d)
        res_a_stay = client.post(
            f"/api/tasks/{_next_pending_id(note_id_a)}/complete",
            json={"rating": 3, "anchorOption": "B", "actualDate": "2026-11-08"},
        )
        assert res_a_stay.status_code == 200
        assert res_a_stay.json()["nextInterval"] == 4
        assert res_a_stay.json()["nextReviewDate"] == "2026-11-12"

        # Rating 1 -> step back stage 2 -> 1 (2^1 = 2d)
        res_a_back = client.post(
            f"/api/tasks/{_next_pending_id(note_id_a)}/complete",
            json={"rating": 1, "anchorOption": "B", "actualDate": "2026-11-12"},
        )
        assert res_a_back.status_code == 200
        assert res_a_back.json()["nextInterval"] == 2
        assert res_a_back.json()["nextReviewDate"] == "2026-11-14"

        # Rating 0 -> reset to stage 0 (2^0 = 1d)
        res_a_reset = client.post(
            f"/api/tasks/{_next_pending_id(note_id_a)}/complete",
            json={"rating": 0, "anchorOption": "B", "actualDate": "2026-11-14"},
        )
        assert res_a_reset.status_code == 200
        assert res_a_reset.json()["graduated"] is False
        assert res_a_reset.json()["nextInterval"] == 1
        assert res_a_reset.json()["nextReviewDate"] == "2026-11-15"

        # Pattern B from stage 4 (81d) with rating 5 -> stage 5 (3^5 = 243d < 365)
        res_b1 = client.post(
            f"/api/tasks/{task_id_b}/complete",
            json={"rating": 5, "anchorOption": "B", "actualDate": "2026-11-01"},
        )
        assert res_b1.status_code == 200
        assert res_b1.json()["graduated"] is False
        assert res_b1.json()["nextInterval"] == 243
        assert res_b1.json()["nextReviewDate"] == "2027-07-02"

        # Complete next_b with rating 4 -> stage 6 (3^6 = 729 >= 365) -> graduates!
        res_b2 = client.post(
            f"/api/tasks/{_next_pending_id(note_id_b)}/complete",
            json={"rating": 4, "anchorOption": "B", "actualDate": "2027-07-02"},
        )
        assert res_b2.status_code == 200
        assert res_b2.json()["graduated"] is True
        assert res_b2.json()["nextInterval"] is None
        assert res_b2.json()["nextReviewDate"] is None

        db = SessionLocal()
        try:
            pending_b = (
                db.query(DBTask)
                .filter(DBTask.note_id == note_id_b, DBTask.is_completed == 0)
                .all()
            )
            assert pending_b == []
            note_b = db.query(DBNote).filter(DBNote.id == note_id_b).first()
            assert note_b.next_review_date is None
        finally:
            db.close()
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


def test_batch_question_attempts_pure_heuristic_no_per_question_schedule():
    client, SessionLocal = _make_test_client()
    try:
        note_id, _ = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-20")

        # Batch 1: q_a correct (+1 -> 1), q_b wrong (-1 clamped -> 0)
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
        assert body1["mastery"]["q_a"]["mastery_score"] == 1
        assert body1["mastery"]["q_a"]["next_review_date"] is None
        assert body1["mastery"]["q_b"]["mastery_score"] == 0
        assert body1["mastery"]["q_b"]["next_review_date"] is None

        # Batch 2: q_a correct again -> +1 -> 2; q_b correct -> +1 -> 1
        res2 = client.post(
            "/api/questions/attempts/batch",
            json={
                "items": [
                    {"note_id": note_id, "question_id": "q_a", "difficulty_stars": 3, "is_correct": True, "mode": "revision"},
                    {"note_id": note_id, "question_id": "q_b", "difficulty_stars": 5, "is_correct": True, "mode": "revision"},
                ]
            },
        )
        assert res2.status_code == 200
        body2 = res2.json()
        assert body2["mastery"]["q_a"]["mastery_score"] == 2
        assert body2["mastery"]["q_b"]["mastery_score"] == 1

        stats = client.get("/api/stats").json()
        assert stats["totalQuestionsAnswered"] == 4
        assert stats["questionsByDifficulty"] == {"1": 0, "2": 0, "3": 2, "4": 0, "5": 2}
    finally:
        app.dependency_overrides.clear()


def test_quiz_pool_multi_note_returns_questions_with_note_metadata_and_mastery(tmp_path, monkeypatch):
    from backend.app.domain.question_bank import append_questions_for_note, get_questions_for_note
    from backend.app.schemas.quiz import TrueFalseQuestion

    tmp_bank = tmp_path / "questions.json"
    monkeypatch.setattr(
        "backend.app.api.v1.routers.quiz.get_questions_for_note",
        lambda db, note: get_questions_for_note(db, note, bank_path=tmp_bank),
    )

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
                bank_path=tmp_bank,
            )
            append_questions_for_note(
                db,
                n2,
                [TrueFalseQuestion(prompt="Beta TF?", answer=False, difficulty=4, source="manual")],
                bank_path=tmp_bank,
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


def test_uncomplete_rolls_back_pattern_a_and_sm2_counters():
    client, SessionLocal = _make_test_client()
    try:
        # 1. Pattern A rollback check
        note_id_a, task_id_a = _seed_note_and_task(SessionLocal, scheduled_date="2026-12-01")
        db = SessionLocal()
        try:
            note_a = db.query(DBNote).filter(DBNote.id == note_id_a).first()
            note_a.pattern = "A"
            db.commit()
        finally:
            db.close()

        res_a1 = client.post(
            f"/api/tasks/{task_id_a}/complete",
            json={"rating": 4, "anchorOption": "B", "actualDate": "2026-12-01"},
        )
        assert res_a1.status_code == 200
        assert res_a1.json()["nextInterval"] == 1
        assert res_a1.json()["nextReviewDate"] == "2026-12-02"

        un_a = client.post(f"/api/tasks/{task_id_a}/uncomplete")
        assert un_a.status_code == 200

        db = SessionLocal()
        try:
            note_a = db.query(DBNote).filter(DBNote.id == note_id_a).first()
            assert note_a.repetitions == 0
            assert note_a.interval_days == 0
            assert note_a.next_review_date == "2026-12-01"
            pending_a = db.query(DBTask).filter(DBTask.note_id == note_id_a, DBTask.is_completed == 0).all()
            assert [t.id for t in pending_a] == [task_id_a]
        finally:
            db.close()

        # Re-completing after uncomplete must give 1d (stage 0), not 2d!
        res_a2 = client.post(
            f"/api/tasks/{task_id_a}/complete",
            json={"rating": 4, "anchorOption": "B", "actualDate": "2026-12-01"},
        )
        assert res_a2.status_code == 200
        assert res_a2.json()["nextInterval"] == 1
        assert res_a2.json()["nextReviewDate"] == "2026-12-02"

        # 2. Pattern C (SM-2) second-task rollback check
        note_id_c, task_c0 = _seed_note_and_task(SessionLocal, scheduled_date="2026-12-01")
        res_c0 = client.post(
            f"/api/tasks/{task_c0}/complete",
            json={"rating": 5, "anchorOption": "B", "actualDate": "2026-12-01"},
        )
        assert res_c0.status_code == 200
        assert res_c0.json()["nextInterval"] == 1

        db = SessionLocal()
        try:
            task_c1_row = (
                db.query(DBTask)
                .filter(DBTask.note_id == note_id_c, DBTask.is_completed == 0)
                .first()
            )
            assert task_c1_row is not None
            task_c1 = task_c1_row.id
            task_c1_date = task_c1_row.scheduled_date
        finally:
            db.close()

        res_c1 = client.post(
            f"/api/tasks/{task_c1}/complete",
            json={"rating": 5, "anchorOption": "B", "actualDate": task_c1_date},
        )
        assert res_c1.status_code == 200
        assert res_c1.json()["nextInterval"] == 6

        un_c1 = client.post(f"/api/tasks/{task_c1}/uncomplete")
        assert un_c1.status_code == 200

        db = SessionLocal()
        try:
            note_c = db.query(DBNote).filter(DBNote.id == note_id_c).first()
            assert note_c.repetitions == 1
            assert note_c.interval_days == 1
            assert note_c.next_review_date == task_c1_date
        finally:
            db.close()

        # Re-completing task_c1 must yield 6 days (rep 1 -> 6d), not ~16 days
        res_c1_again = client.post(
            f"/api/tasks/{task_c1}/complete",
            json={"rating": 5, "anchorOption": "B", "actualDate": task_c1_date},
        )
        assert res_c1_again.status_code == 200
        assert res_c1_again.json()["nextInterval"] == 6
    finally:
        app.dependency_overrides.clear()


def test_stats_completed_series_and_multi_genre_filter():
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
                category="Artificial Intelligence / Computer Vision",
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
                category="Artificial Intelligence / NLP",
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
                category="Systems / Caching",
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
        assert all_stats["availableGenres"] == ["Caching", "Computer Vision", "NLP"]
        assert all_stats["selectedGenres"] == []
        assert all_stats["totalNotes"] == 3
        assert all_stats["totalQuestionsAnswered"] == 3
        assert all_stats["todayDueRevisionsCompleted"] == 0
        assert all_stats["todayDueRevisionsTotal"] == 0

        # Single genre filter
        cv_stats = client.get("/api/stats", params={"genres": ["Computer Vision"]}).json()
        assert cv_stats["completedSeries"] == 1
        assert cv_stats["totalNotes"] == 1
        assert cv_stats["totalQuestionsAnswered"] == 1
        assert cv_stats["selectedGenres"] == ["Computer Vision"]
        assert cv_stats["availableGenres"] == ["Caching", "Computer Vision", "NLP"]

        # Multi-genre filter (toggle multiple)
        multi_stats = client.get(
            "/api/stats", params=[("genres", "Computer Vision"), ("genres", "Caching")]
        ).json()
        assert multi_stats["completedSeries"] == 2
        assert multi_stats["totalNotes"] == 2
        assert multi_stats["totalQuestionsAnswered"] == 1
        assert multi_stats["selectedGenres"] == ["Caching", "Computer Vision"]
        assert len(multi_stats["genreStats"]) == 2
        assert all(isinstance(row["completedRevision"], int) for row in multi_stats["genreStats"])
        assert sum(row["completedRevision"] for row in all_stats["genreStats"]) == all_stats["totalCompletedRevision"]
    finally:
        app.dependency_overrides.clear()


def test_graduated_note_re_enrollment_resets_counters_and_preserves_completed_series():
    client, SessionLocal = _make_test_client()
    try:
        note_id, task_id = _seed_note_and_task(SessionLocal, scheduled_date="2026-11-01")
        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            note.pattern = "B"
            note.repetitions = 5
            note.interval_days = 243
            db.commit()
        finally:
            db.close()

        # Graduate at stage 6 (3^6 = 729 >= 365)
        grad_res = client.post(
            f"/api/tasks/{task_id}/complete",
            json={"rating": 4, "anchorOption": "B", "actualDate": "2026-11-01"},
        )
        assert grad_res.status_code == 200
        assert grad_res.json()["graduated"] is True

        assert client.get("/api/stats").json()["completedSeries"] == 1

        # Re-enroll graduated note into a brand new cycle
        reenroll = client.post(
            "/api/tasks/from-note",
            json={"note_id": note_id, "type": "new", "pattern": "A", "first_date": "2026-12-10"},
        )
        assert reenroll.status_code == 201
        new_task_id = reenroll.json()["task_id"]

        db = SessionLocal()
        try:
            note = db.query(DBNote).filter(DBNote.id == note_id).first()
            assert note.repetitions == 0
            assert note.interval_days == 0
            assert note.next_review_date == "2026-12-10"
        finally:
            db.close()

        # Preserves prior completedSeries count!
        stats_during_new_cycle = client.get("/api/stats").json()
        assert stats_during_new_cycle["completedSeries"] == 1

        # First completion of restarted cycle must start from stage 0 (1 day), not graduate immediately
        step0 = client.post(
            f"/api/tasks/{new_task_id}/complete",
            json={"rating": 4, "anchorOption": "B", "actualDate": "2026-12-10"},
        )
        assert step0.status_code == 200
        assert step0.json()["graduated"] is False
        assert step0.json()["nextInterval"] == 1
        assert step0.json()["nextReviewDate"] == "2026-12-11"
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
            "---\nid: doc.cache\ntitle: Cache\ncategory: Systems / Cache\nreview: fresh\n---\nCache body.\n",
            encoding="utf-8",
        )
        doc_b.write_text(
            "---\nid: doc.wal\ntitle: WAL\ncategory: Systems / WAL\nreview: fresh\n---\nWAL body.\n",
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
