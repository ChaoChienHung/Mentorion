from datetime import datetime
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.db.base import Base
from backend.app.db.dependency import get_db
from backend.app.db.models import Note as DBNote, Task as DBTask, User as DBUser
from backend.app.main import app


def _make_test_client():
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

        # 1. Wrong answer on a 4-star question -> mastery_score=1, attempts=1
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
        assert res1.json()["mastery_score"] == 1
        assert res1.json()["attempts"] == 1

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

        # 3. Correct answer on a 2-star question -> mastery_score=2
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
        assert res3.json()["mastery_score"] == 2

        mastery_res = client.get(f"/api/questions/mastery?note_id={note_id}")
        assert mastery_res.status_code == 200
        mastery = mastery_res.json()["mastery"]
        assert mastery["q_1"]["mastery_score"] == 3
        assert mastery["q_2"]["mastery_score"] == 2

        stats_res = client.get("/api/stats")
        assert stats_res.status_code == 200
        stats = stats_res.json()
        assert stats["totalQuestionsAnswered"] == 2
        assert stats["questionsByDifficulty"] == {"1": 0, "2": 1, "3": 0, "4": 1, "5": 0}
        assert stats["activityHeatmap"][today_str]["questions"] == 2
    finally:
        app.dependency_overrides.clear()
