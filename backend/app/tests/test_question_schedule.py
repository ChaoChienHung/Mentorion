"""Per-question cooldown: backend computes and stores `question_mastery.next_review_date`."""

from datetime import date, timedelta

from backend.app import main as app_main
from backend.app.db.models import QuestionMastery as DBQuestionMastery
from backend.app.domain.question_schedule import (
    MAX_MASTERY_SCORE,
    is_question_in_cooldown,
    question_cooldown_days,
    question_next_review_date,
)
from backend.app.main import app
from backend.app.tests.test_question_bank_api import _question, _setup


def test_cooldown_table_caps_at_180_days_for_learned_questions():
    assert [question_cooldown_days(s) for s in range(MAX_MASTERY_SCORE + 1)] == [0, 1, 3, 10, 30, 90, 180]
    assert question_cooldown_days(99) == 180
    assert question_cooldown_days(None) == 0


def test_next_review_date_and_cooldown_check():
    assert question_next_review_date("2026-12-10T08:00:00", 3) == "2026-12-20"
    assert question_next_review_date("2026-12-10T08:00:00", 0) is None
    assert question_next_review_date(None, 4) is None
    assert question_next_review_date("garbage", 4) is None
    assert is_question_in_cooldown("2026-12-20", "2026-12-19")
    assert not is_question_in_cooldown("2026-12-20", "2026-12-20")
    assert not is_question_in_cooldown(None, "2026-12-20")


def test_attempts_store_next_review_date(tmp_path, monkeypatch):
    client, _ = _setup(tmp_path, monkeypatch)
    try:
        qid = _question(client, "Cooldown?")
        today = date.today()

        def attempt(correct):
            res = client.post("/api/questions/attempt", json={"question_id": qid, "is_correct": correct})
            assert res.status_code == 200, res.text
            return res.json()

        assert attempt(True)["next_review_date"] == (today + timedelta(days=1)).isoformat()
        assert attempt(True)["next_review_date"] == (today + timedelta(days=3)).isoformat()
        # A wrong answer demotes the score and shortens the cooldown.
        assert attempt(False)["next_review_date"] == (today + timedelta(days=1)).isoformat()
        assert attempt(False)["next_review_date"] is None

        # Six correct answers reach 已熟練 (6): fixed 180-day cooldown, still in rotation.
        for _ in range(5):
            attempt(True)
        learned = attempt(True)
        assert learned["mastery_score"] == MAX_MASTERY_SCORE
        assert learned["next_review_date"] == (today + timedelta(days=180)).isoformat()
        again = attempt(True)
        assert again["mastery_score"] == MAX_MASTERY_SCORE
        assert again["next_review_date"] == (today + timedelta(days=180)).isoformat()
        assert client.get("/api/questions", params={"mastery": "learned"}).json()["total"] == 1
        attempt(False)

        demoted = (today + timedelta(days=90)).isoformat()  # 6 -> 5
        mastery = client.get("/api/questions/mastery").json()["mastery"][qid]
        assert mastery["next_review_date"] == demoted
        pool = client.post("/api/quiz/pool", json={"question_ids": [qid]}).json()
        assert pool["mastery"][qid]["next_review_date"] == demoted
    finally:
        app.dependency_overrides.clear()


def test_startup_backfills_missing_review_dates(tmp_path, monkeypatch):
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
        db.close()

        monkeypatch.setattr(app_main, "SessionLocal", SessionLocal)
        app_main._backfill_question_review_dates()

        db = SessionLocal()
        dates = {r.question_id: r.next_review_date for r in db.query(DBQuestionMastery).all()}
        db.close()
        assert dates == {"q-old": "2026-12-31", "q-unseen": None}
    finally:
        app.dependency_overrides.clear()
