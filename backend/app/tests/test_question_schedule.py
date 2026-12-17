"""Per-question FSRS schedule: backend computes S / D, 0-6 mastery and `question_mastery.next_review_date`."""

from datetime import date, timedelta

from backend.app.db.models import QuestionMastery as DBQuestionMastery
from backend.app.domain import fsrs
from backend.app.domain.fsrs_migration import backfill_question_memory
from backend.app.domain.question_schedule import attempt_grade, legacy_memory, schedule_question
from backend.app.main import app
from backend.app.tests.test_question_bank_api import _question, _setup


def _days(n: int) -> str:
    return (date.today() + timedelta(days=n)).isoformat()


def test_attempt_grade_mapping():
    assert attempt_grade(True, None) == 3
    assert attempt_grade(False, None) == 1
    assert attempt_grade(True, 4) == 4  # explicit four-level grade wins
    assert attempt_grade(None, None) is None


def test_schedule_question_follows_fsrs():
    first = schedule_question(None, None, None, "2026-12-10T08:00:00", 3)
    assert (first.stability, first.difficulty, first.mastery_score) == (3.173, 5.2824, 2)
    assert first.next_review_date == "2026-12-13"
    second = schedule_question(first.stability, first.difficulty, "2026-12-10T08:00:00", "2026-12-13T09:00:00", 3)
    assert second.stability == fsrs.next_memory(fsrs.Memory(3.173, 5.2824), 3, 3).stability
    assert second.next_review_date == (date(2026, 12, 13) + timedelta(days=fsrs.interval_days(second.stability))).isoformat()


def test_legacy_memory_uses_old_cooldown_days():
    assert [legacy_memory(s) for s in (0, None)] == [None, None]
    assert [legacy_memory(s).stability for s in range(1, 7)] == [1, 3, 10, 30, 90, 180]
    assert {legacy_memory(s).difficulty for s in range(1, 7)} == {5}
    assert [fsrs.mastery_level(legacy_memory(s)) for s in range(1, 7)] == [1, 2, 3, 4, 5, 6]


def test_attempts_store_fsrs_state_and_next_review_date(tmp_path, monkeypatch):
    client, _ = _setup(tmp_path, monkeypatch)
    try:
        qid = _question(client, "FSRS?")

        def attempt(**body):
            res = client.post("/api/questions/attempt", json={"question_id": qid, **body})
            assert res.status_code == 200, res.text
            return res.json()

        first = attempt(is_correct=True)  # grade 3
        assert first["mastery_score"] == 2 and first["next_review_date"] == _days(3)
        mastery = client.get("/api/questions/mastery").json()["mastery"][qid]
        assert (mastery["stability"], mastery["difficulty"]) == (3.173, 5.2824)

        # Same day, wrong: FSRS short-term formula on the stored state.
        wrong = attempt(is_correct=False)
        expected = fsrs.next_memory(fsrs.Memory(3.173, 5.2824), 0, 1)
        assert wrong["next_review_date"] == _days(fsrs.interval_days(expected.stability))
        assert wrong["correct_count"] == 1 and wrong["attempts"] == 2

        # An explicit four-level grade (簡單 = 4) overrides is_correct.
        easy = attempt(is_correct=True, mastery_rating=4)
        expected = fsrs.next_memory(expected, 0, 4)
        assert easy["next_review_date"] == _days(fsrs.interval_days(expected.stability))
        assert client.post(
            "/api/questions/attempt", json={"question_id": qid, "is_correct": True, "mastery_rating": 5}
        ).status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_startup_converts_legacy_scores(tmp_path, monkeypatch):
    client, SessionLocal = _setup(tmp_path, monkeypatch)
    try:
        db = SessionLocal()
        db.add_all(
            [
                DBQuestionMastery(
                    question_id="q-old",
                    mastery_score=4,
                    attempts=4,
                    correct_count=4,
                    last_practiced_at="2026-12-01T09:00:00",
                    next_review_date=None,
                ),
                DBQuestionMastery(
                    question_id="q-learned",
                    mastery_score=6,
                    attempts=9,
                    correct_count=9,
                    last_practiced_at="2026-12-01T09:00:00",
                    next_review_date="2027-05-30",
                ),
                DBQuestionMastery(
                    question_id="q-unseen",
                    mastery_score=0,
                    attempts=1,
                    correct_count=0,
                    last_practiced_at="2026-12-01T09:00:00",
                    next_review_date=None,
                ),
            ]
        )
        db.commit()
        assert backfill_question_memory(db) == 2
        assert backfill_question_memory(db) == 0  # only rows without stability
        rows = {r.question_id: r for r in db.query(DBQuestionMastery).all()}
        assert (rows["q-old"].stability, rows["q-old"].difficulty, rows["q-old"].mastery_score) == (30, 5, 4)
        assert rows["q-old"].next_review_date == "2026-12-31"
        assert (rows["q-learned"].stability, rows["q-learned"].mastery_score) == (180, 6)
        assert rows["q-learned"].next_review_date == "2027-05-30"
        assert rows["q-unseen"].stability is None and rows["q-unseen"].next_review_date is None
        db.close()
    finally:
        app.dependency_overrides.clear()


def test_learned_filter_reads_mastery_six(tmp_path, monkeypatch):
    client, SessionLocal = _setup(tmp_path, monkeypatch)
    try:
        qid = _question(client, "Learned?")
        db = SessionLocal()
        db.add(DBQuestionMastery(question_id=qid, mastery_score=6, stability=200.0, difficulty=5.0,
                                 attempts=8, correct_count=8, last_practiced_at="2026-12-01T09:00:00",
                                 next_review_date="2027-05-30"))
        db.commit()
        db.close()
        assert client.get("/api/questions", params={"mastery": "learned"}).json()["total"] == 1
        # Still in rotation: a right answer keeps it at the 180-day cap, not out of the pool for good.
        res = client.post("/api/questions/attempt", json={"question_id": qid, "is_correct": True}).json()
        assert res["mastery_score"] == 6 and res["next_review_date"] == _days(180)
    finally:
        app.dependency_overrides.clear()


def test_archived_questions_leave_the_pool_and_keep_mastery(tmp_path, monkeypatch):
    client, _ = _setup(tmp_path, monkeypatch)
    try:
        a = _question(client, "Keep me")
        b = _question(client, "Archive me")
        client.post("/api/questions/attempt", json={"question_id": b, "is_correct": True})

        res = client.post("/api/questions/batch/status", json={"question_ids": [b], "status": "archived"})
        assert res.status_code == 200 and res.json()["updated_count"] == 1

        listing = client.get("/api/questions").json()
        assert listing["facets"]["archived_count"] == 1
        assert [e["question"]["id"] for e in client.get("/api/questions", params={"status": "archived"}).json()["items"]] == [b]
        assert [e["question"]["id"] for e in client.get("/api/questions", params={"status": "active"}).json()["items"]] == [a]

        pool = client.post("/api/quiz/pool", json={"question_ids": [a, b]}).json()
        assert [q["id"] for q in pool["questions"]] == [a]
        pool = client.post("/api/quiz/pool", json={"include_unlinked": True}).json()
        assert [q["id"] for q in pool["questions"]] == [a]
        assert pool["mastery"][b]["mastery_score"] == 2  # schedule kept while archived

        client.post("/api/questions/batch/status", json={"question_ids": [a, b], "status": "active"})
        pool = client.post("/api/quiz/pool", json={"question_ids": [a, b]}).json()
        assert sorted(q["id"] for q in pool["questions"]) == sorted([a, b])
        assert client.get(f"/api/questions/{b}").json()["question"]["status"] == "active"
    finally:
        app.dependency_overrides.clear()
