from datetime import date, datetime

import pytest
from pydantic import ValidationError

from backend.app.api.v1.routers import tasks as task_routes
from backend.app.db.models import Note as DBNote, StudyCompletion as DBStudyCompletion, Task as DBTask, User as DBUser
from backend.app.domain.daily_mode import (
    compute_daily_mode_status,
    daily_mode_points_for_completion,
)
from backend.app.main import app
from backend.app.schemas.daily_mode import DailyModeSettings
from backend.app.tests.test_task_scheduling import _make_test_client

TODAY = date(2026, 12, 13)


def _settings(**kw) -> DailyModeSettings:
    base = {"enabled": True, "start_date": date(2026, 12, 10), "daily_target": 5}
    base.update(kw)
    return DailyModeSettings(**base)


# ---------- pure domain ----------

def test_off_returns_zeroes():
    status = compute_daily_mode_status(_settings(enabled=False), {TODAY: 9}, TODAY)
    assert status.phase == "off"
    assert status.debt == 0 and status.today_target == 0


def test_upcoming_before_start_has_no_debt():
    status = compute_daily_mode_status(_settings(start_date=date(2026, 12, 20)), {}, TODAY)
    assert status.phase == "upcoming"
    assert status.debt == 0 and status.debt_days == []


def test_debt_accumulates_per_day_and_today_is_not_debt():
    # start 12/10 -> past days 12/10, 12/11, 12/12 (3 x 5 = 15 owed)
    counts = {date(2026, 12, 10): 5, date(2026, 12, 11): 2, TODAY: 1}
    status = compute_daily_mode_status(_settings(), counts, TODAY)
    assert status.phase == "active"
    assert status.debt == 3 + 5
    assert [(d.date, d.shortfall) for d in status.debt_days] == [
        (date(2026, 12, 11), 3),
        (date(2026, 12, 12), 5),
    ]
    assert status.today_completed == 1
    assert status.today_remaining == 4
    assert status.completed_in_range == 8


def test_extra_work_on_one_day_does_not_offset_another_day():
    counts = {date(2026, 12, 10): 12, date(2026, 12, 11): 0, date(2026, 12, 12): 5}
    status = compute_daily_mode_status(_settings(), counts, TODAY)
    assert status.debt == 5
    assert [d.date for d in status.debt_days] == [date(2026, 12, 11)]


def test_today_overachievement_does_not_reduce_debt():
    counts = {TODAY: 9}
    status = compute_daily_mode_status(_settings(start_date=date(2026, 12, 12)), counts, TODAY)
    assert status.debt == 5
    assert status.today_remaining == 0


def test_no_end_date_keeps_running():
    status = compute_daily_mode_status(_settings(start_date=date(2026, 1, 1), end_date=None), {}, TODAY)
    assert status.phase == "active"
    assert status.debt == (TODAY - date(2026, 1, 1)).days * 5


def test_ended_counts_only_through_end_date():
    counts = {date(2026, 12, 10): 5, date(2026, 12, 11): 1, TODAY: 5}
    status = compute_daily_mode_status(_settings(end_date=date(2026, 12, 11)), counts, TODAY)
    assert status.phase == "ended"
    assert status.debt == 4
    assert status.today_target == 0
    assert status.completed_in_range == 6


def test_end_date_today_is_still_active():
    status = compute_daily_mode_status(_settings(start_date=TODAY, end_date=TODAY), {TODAY: 2}, TODAY)
    assert status.phase == "active"
    assert status.debt == 0 and status.today_remaining == 3


def test_settings_validation():
    with pytest.raises(ValidationError):
        DailyModeSettings(enabled=True, start_date=date(2026, 12, 10), end_date=date(2026, 12, 9))
    with pytest.raises(ValidationError):
        DailyModeSettings(enabled=True, start_date=date(2026, 12, 10), daily_target=0)
    assert DailyModeSettings(start_date=TODAY).daily_target == 10


def test_daily_mode_points_for_completion_rules():
    assert daily_mode_points_for_completion("new", 0) == 2
    assert daily_mode_points_for_completion("practice", 25) == 1
    assert daily_mode_points_for_completion("practice", 40) == 1
    assert daily_mode_points_for_completion("practice", 24) == 0
    assert daily_mode_points_for_completion("practice", 0) == 0
    assert daily_mode_points_for_completion("revision", 50) == 0


# ---------- API ----------

@pytest.fixture
def api(monkeypatch):
    monkeypatch.setattr(task_routes, "_local_today", lambda: TODAY)
    client, SessionLocal = _make_test_client()
    try:
        yield client, SessionLocal
    finally:
        app.dependency_overrides.clear()


def _seed_tasks(SessionLocal, specs):
    """specs: list of (type, scheduled_date, is_completed)."""
    db = SessionLocal()
    try:
        # The token-less API falls back to user id 1.
        user = db.query(DBUser).filter(DBUser.id == 1).first()
        if not user:
            user = DBUser(
                id=1,
                username="default_user",
                email="default@mentorion.internal",
                hashed_password="local",
                is_active=True,
                created_at=datetime.now().isoformat(),
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        for i, (ttype, sched, done) in enumerate(specs):
            note = DBNote(
                user_id=user.id,
                title=f"Note {i}",
                content="",
                category="AI",
                type="new",
                pattern="C",
                first_date=sched,
                created_at=datetime.now().isoformat(),
            )
            db.add(note)
            db.commit()
            db.refresh(note)
            db.add(
                DBTask(
                    note_id=note.id,
                    type=ttype,
                    scheduled_date=sched,
                    revision_number=0,
                    is_completed=1 if done else 0,
                    completed_at=datetime.now().isoformat() if done else None,
                    is_archived=0,
                )
            )
        db.commit()
    finally:
        db.close()


def test_api_defaults_to_off_with_target_ten(api):
    client, _ = api
    res = client.get("/api/daily-mode")
    assert res.status_code == 200
    body = res.json()
    assert body["phase"] == "off"
    assert body["settings"]["daily_target"] == 10
    assert body["settings"]["start_date"] == "2026-12-13"
    assert body["settings"]["end_date"] is None


def test_api_counts_tasks_completed_before_enabling_and_excludes_revisions(api):
    client, SessionLocal = api
    _seed_tasks(
        SessionLocal,
        [
            ("new", "2026-12-11", True),
            ("new", "2026-12-11", True),
            ("new", "2026-12-11", False),  # not completed
            ("revision", "2026-12-11", True),  # revisions never count (Core credit)
            ("practice", "2026-12-11", True),  # 0 questions -> <25 -> Core credit
            ("new", "2026-12-09", True),  # before start_date
            ("new", "2026-12-13", True),
        ],
    )
    # Enable the mode *after* the work above was done, backdated to 12/11 (target 10 pt/day).
    res = client.put(
        "/api/daily-mode",
        json={"enabled": True, "start_date": "2026-12-11", "end_date": None, "daily_target": 10},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["phase"] == "active"
    assert body["today_completed"] == 2
    assert body["today_remaining"] == 8
    assert body["today_new_count"] == 1
    assert body["today_qualifying_practice_count"] == 0
    # 12/11: 2 new (4 pt) -> 6 pt short; 12/12: 0 pt -> 10 pt short
    assert body["debt"] == 16
    assert [(d["date"], d["shortfall"]) for d in body["debt_days"]] == [
        ("2026-12-11", 6),
        ("2026-12-12", 10),
    ]
    # Settings persist
    again = client.get("/api/daily-mode").json()
    assert again == body


def test_api_backfilling_a_past_day_reduces_that_days_debt(api):
    client, SessionLocal = api
    client.put("/api/daily-mode", json={"enabled": True, "start_date": "2026-12-12", "daily_target": 4})
    assert client.get("/api/daily-mode").json()["debt"] == 4
    _seed_tasks(SessionLocal, [("new", "2026-12-12", True)])
    assert client.get("/api/daily-mode").json()["debt"] == 2


def test_api_debt_accumulates_across_days(api, monkeypatch):
    client, _ = api
    client.put("/api/daily-mode", json={"enabled": True, "start_date": "2026-12-13"})
    assert client.get("/api/daily-mode").json()["debt"] == 0
    monkeypatch.setattr(task_routes, "_local_today", lambda: date(2026, 12, 15))
    body = client.get("/api/daily-mode").json()
    assert body["debt"] == 20
    assert body["today_remaining"] == 10


def test_api_rejects_end_before_start(api):
    client, _ = api
    res = client.put(
        "/api/daily-mode",
        json={"enabled": True, "start_date": "2026-12-13", "end_date": "2026-12-01"},
    )
    assert res.status_code == 422


# ---------- setting a task's date (back-fill) ----------

def _task_ids(SessionLocal):
    db = SessionLocal()
    try:
        return [(t.id, t.note_id) for t in db.query(DBTask).order_by(DBTask.id).all()]
    finally:
        db.close()


def test_api_create_task_on_past_date_counts_for_that_day(api):
    client, _ = api
    client.put("/api/daily-mode", json={"enabled": True, "start_date": "2026-12-11", "daily_target": 1})
    res = client.post("/api/notes", json={"title": "Backfill", "type": "new", "first_date": "2026-12-11"})
    assert res.status_code == 201
    task_id = next(t["id"] for t in client.get("/api/tasks").json() if t["note_title"] == "Backfill")
    assert client.post(f"/api/tasks/{task_id}/complete", json={"rating": 4}).status_code == 200
    body = client.get("/api/daily-mode").json()
    assert [d["date"] for d in body["debt_days"]] == ["2026-12-12"]


def test_api_move_pending_task_to_past_date_backfills_debt(api):
    client, SessionLocal = api
    _seed_tasks(SessionLocal, [("new", "2026-12-20", False)])
    (task_id, note_id), = _task_ids(SessionLocal)
    client.put("/api/daily-mode", json={"enabled": True, "start_date": "2026-12-12", "daily_target": 1})

    res = client.patch(f"/api/tasks/{task_id}/date", json={"scheduled_date": "2026-12-12"})
    assert res.status_code == 200
    assert res.json() == {"id": task_id, "scheduled_date": "2026-12-12"}
    db = SessionLocal()
    try:
        note = db.get(DBNote, note_id)
        assert note.first_date == "2026-12-12"
        assert note.next_review_date == "2026-12-12"
    finally:
        db.close()

    assert client.get("/api/daily-mode").json()["debt"] == 1
    client.post(f"/api/tasks/{task_id}/complete", json={"rating": 4})
    assert client.get("/api/daily-mode").json()["debt"] == 0


def test_api_move_task_rejects_completed_missing_and_bad_dates(api):
    client, SessionLocal = api
    _seed_tasks(SessionLocal, [("new", "2026-12-10", True)])
    (task_id, _), = _task_ids(SessionLocal)
    assert client.patch(f"/api/tasks/{task_id}/date", json={"scheduled_date": "2026-12-01"}).status_code == 409
    assert client.patch("/api/tasks/9999/date", json={"scheduled_date": "2026-12-01"}).status_code == 404
    assert client.patch(f"/api/tasks/{task_id}/date", json={"scheduled_date": "12/01"}).status_code == 422


# ---------- decoupled study_completions ledger & hard-delete clear-completed ----------

def test_clear_completed_hard_deletes_tasks_but_preserves_daily_mode_and_stats(api):
    client, SessionLocal = api
    client.put("/api/daily-mode", json={"enabled": True, "start_date": "2026-12-13", "daily_target": 5})
    assert client.post("/api/notes", json={"title": "Keep Stats", "type": "new", "first_date": "2026-12-13"}).status_code == 201
    task_id = next(t["id"] for t in client.get("/api/tasks").json() if t["note_title"] == "Keep Stats")
    assert client.post(f"/api/tasks/{task_id}/complete", json={"rating": 4}).status_code == 200

    clear_res = client.post("/api/tasks/clear-completed")
    assert clear_res.status_code == 200
    assert clear_res.json()["deleted_count"] >= 1

    db = SessionLocal()
    try:
        assert db.query(DBTask).filter(DBTask.is_completed == 1).count() == 0
        assert db.query(DBStudyCompletion).filter(DBStudyCompletion.task_type == "new").count() == 1
    finally:
        db.close()

    dm = client.get("/api/daily-mode").json()
    assert dm["today_completed"] == 2
    assert dm["today_remaining"] == 3
    stats = client.get("/api/stats").json()
    assert stats["totalCompletedNew"] == 1
    notes = client.get("/api/notes").json()
    assert notes[0]["completed_tasks"] == 1


def test_delete_completed_task_preserves_daily_mode_and_stats(api):
    client, SessionLocal = api
    client.put("/api/daily-mode", json={"enabled": True, "start_date": "2026-12-13", "daily_target": 5})
    assert client.post("/api/notes", json={"title": "Delete Task", "type": "new", "first_date": "2026-12-13"}).status_code == 201
    task_id = next(t["id"] for t in client.get("/api/tasks").json() if t["note_title"] == "Delete Task")
    assert client.post(f"/api/tasks/{task_id}/complete", json={"rating": 4}).status_code == 200

    del_res = client.delete(f"/api/tasks/{task_id}", params={"scope": "single"})
    assert del_res.status_code == 200

    assert client.get("/api/daily-mode").json()["today_completed"] == 2
    assert client.get("/api/stats").json()["totalCompletedNew"] == 1


def test_delete_note_preserves_daily_mode_and_stats(api):
    client, SessionLocal = api
    client.put("/api/daily-mode", json={"enabled": True, "start_date": "2026-12-13", "daily_target": 5})
    created = client.post("/api/notes", json={"title": "Delete Note", "type": "new", "first_date": "2026-12-13"}).json()
    note_id = created["id"]
    task_id = next(t["id"] for t in client.get("/api/tasks").json() if t["note_id"] == note_id)
    assert client.post(f"/api/tasks/{task_id}/complete", json={"rating": 4}).status_code == 200

    assert client.delete(f"/api/notes/{note_id}").status_code == 200

    db = SessionLocal()
    try:
        assert db.query(DBNote).filter(DBNote.id == note_id).count() == 0
        assert db.query(DBTask).filter(DBTask.note_id == note_id).count() == 0
    finally:
        db.close()

    assert client.get("/api/daily-mode").json()["today_completed"] == 2
    assert client.get("/api/stats").json()["totalCompletedNew"] == 1


def test_uncomplete_task_revokes_completion_in_daily_mode_and_stats(api):
    client, _ = api
    client.put("/api/daily-mode", json={"enabled": True, "start_date": "2026-12-13", "daily_target": 5})
    assert client.post("/api/notes", json={"title": "Undo Me", "type": "new", "first_date": "2026-12-13"}).status_code == 201
    task_id = next(t["id"] for t in client.get("/api/tasks").json() if t["note_title"] == "Undo Me")
    assert client.post(f"/api/tasks/{task_id}/complete", json={"rating": 4}).status_code == 200
    assert client.get("/api/daily-mode").json()["today_completed"] == 2

    assert client.post(f"/api/tasks/{task_id}/uncomplete").status_code == 200
    assert client.get("/api/daily-mode").json()["today_completed"] == 0
    assert client.get("/api/stats").json()["totalCompletedNew"] == 0


def test_uncomplete_revision_after_clear_completed_still_rolls_back_fsrs(api):
    client, SessionLocal = api
    created = client.post(
        "/api/notes",
        json={"title": "FSRS Rollback", "type": "new", "pattern": "C", "first_date": "2026-12-10"},
    ).json()
    note_id = created["id"]
    t_new = next(t["id"] for t in client.get("/api/tasks").json() if t["note_id"] == note_id)
    assert client.post(f"/api/tasks/{t_new}/complete", json={"rating": 3}).status_code == 200

    # Clear completed new task -> hard-deleted from tasks, preserved in study_completions
    assert client.post("/api/tasks/clear-completed").status_code == 200

    # Complete the spawned revision task (rev 1)
    t_rev = next(t["id"] for t in client.get("/api/tasks").json() if t["note_id"] == note_id and t["is_completed"] == 0)
    assert client.post(f"/api/tasks/{t_rev}/complete", json={"rating": 3}).status_code == 200

    # Uncomplete rev 1 -> FSRS must roll back to the post-new-task state (first grade 3: S 3.173, 3 days), not 0!
    assert client.post(f"/api/tasks/{t_rev}/uncomplete").status_code == 200
    db = SessionLocal()
    try:
        note = db.get(DBNote, note_id)
        assert note.repetitions == 1
        assert note.interval_days == 3
        assert note.stability == 3.173
        assert note.last_reviewed_at is not None
    finally:
        db.close()


def test_stats_today_study_load_weights_and_actual_completion_date(api):
    """Study Load sums New (+2), Revision (+1), Practice (+1) by actual completion date."""
    client, SessionLocal = api
    db = SessionLocal()
    try:
        note = DBNote(
            user_id=1,
            title="Study Load Seed",
            content="Body",
            category="CS",
            type="new",
            pattern="C",
            created_at="2026-12-10T00:00:00",
            first_date="2026-12-10",
            ease_factor=2.5,
            interval_days=1,
            repetitions=1,
        )
        db.add(note)
        db.commit()
        db.refresh(note)

        # Past-scheduled (overdue) tasks completed on TODAY (2026-12-13) count toward today's load;
        # completions recorded yesterday (2026-12-12) must NOT be included in todayStudyLoad.
        db.add_all([
            DBStudyCompletion(
                user_id=1,
                note_id=note.id,
                task_type="new",
                scheduled_date="2026-12-10",
                completed_at="2026-12-13T09:00:00",
                category="CS",
                duration_minutes=45,
            ),
            DBStudyCompletion(
                user_id=1,
                note_id=note.id,
                task_type="revision",
                scheduled_date="2026-12-11",
                completed_at="2026-12-13T10:00:00",
                category="CS",
                duration_minutes=20,
            ),
            DBStudyCompletion(
                user_id=1,
                note_id=note.id,
                task_type="practice",
                scheduled_date="2026-12-13",
                completed_at="2026-12-13T11:00:00",
                category="CS",
                duration_minutes=30,
            ),
            DBStudyCompletion(
                user_id=1,
                note_id=note.id,
                task_type="new",
                scheduled_date="2026-12-12",
                completed_at="2026-12-12T18:00:00",
                category="CS",
                duration_minutes=45,
            ),
        ])
        db.commit()
    finally:
        db.close()

    stats = client.get("/api/stats").json()
    assert stats["todayStudyLoad"] == {
        "points": 4,  # 1*2 + 1*1 + 1*1
        "corePoints": 2,  # 1 revision + 1 short practice (<25)
        "electivePoints": 2,  # 1 new
        "newCount": 1,
        "revisionCount": 1,
        "practiceCount": 1,
        "corePracticeCount": 1,
        "electivePracticeCount": 0,
    }
    assert stats["activityHeatmap"]["2026-12-13"]["points"] == 4
    assert stats["activityHeatmap"]["2026-12-12"]["points"] == 2


def test_stats_today_study_load_survives_clear_completed_and_reverts_on_uncomplete(api, monkeypatch):
    client, _ = api
    real_today = datetime.now().date()
    today_str = real_today.isoformat()
    monkeypatch.setattr(task_routes, "_local_today", lambda: real_today)

    created = client.post(
        "/api/notes",
        json={"title": "Load Lifecycle", "type": "new", "pattern": "C", "first_date": today_str},
    ).json()
    note_id = created["id"]
    t_new = next(t["id"] for t in client.get("/api/tasks").json() if t["note_id"] == note_id)

    assert client.post(f"/api/tasks/{t_new}/complete", json={"rating": 4}).status_code == 200
    assert client.post("/api/tasks/practice-log", json={"note_id": note_id, "scheduled_date": today_str}).status_code == 201

    stats1 = client.get("/api/stats").json()
    assert stats1["todayStudyLoad"] == {
        "points": 3,
        "corePoints": 1,
        "electivePoints": 2,
        "newCount": 1,
        "revisionCount": 0,
        "practiceCount": 1,
        "corePracticeCount": 1,
        "electivePracticeCount": 0,
    }

    # Clear completed removes completed tasks from Calendar, but Study Load stays intact
    assert client.post("/api/tasks/clear-completed").status_code == 200
    stats2 = client.get("/api/stats").json()
    assert stats2["todayStudyLoad"] == stats1["todayStudyLoad"]

    # Complete spawned revision -> +1 Core pt
    t_rev = next(t["id"] for t in client.get("/api/tasks").json() if t["note_id"] == note_id and t["is_completed"] == 0)
    assert client.post(f"/api/tasks/{t_rev}/complete", json={"rating": 4}).status_code == 200
    stats3 = client.get("/api/stats").json()
    assert stats3["todayStudyLoad"] == {
        "points": 4,
        "corePoints": 2,
        "electivePoints": 2,
        "newCount": 1,
        "revisionCount": 1,
        "practiceCount": 1,
        "corePracticeCount": 1,
        "electivePracticeCount": 0,
    }

    # Uncomplete revision -> reverts -1 Core pt cleanly
    assert client.post(f"/api/tasks/{t_rev}/uncomplete").status_code == 200
    stats4 = client.get("/api/stats").json()
    assert stats4["todayStudyLoad"] == stats1["todayStudyLoad"]


def test_dual_credit_practice_threshold_splits_core_and_elective(api, monkeypatch):
    """Practice <25 questions earns Core +1 pt; Practice >=25 earns Elective/Daily Mode +1 pt."""
    client, _ = api
    real_today = datetime.now().date()
    today_str = real_today.isoformat()
    monkeypatch.setattr(task_routes, "_local_today", lambda: real_today)

    client.put(
        "/api/daily-mode",
        json={"enabled": True, "start_date": today_str, "daily_target": 10},
    )

    # 1 short practice (24 questions) -> Core +1 pt, Daily Mode +0 pt
    assert (
        client.post(
            "/api/tasks/practice-log",
            json={"scheduled_date": today_str, "questions_answered": 24},
        ).status_code
        == 201
    )
    # 1 qualifying practice (25 questions) -> Elective +1 pt, Daily Mode +1 pt
    assert (
        client.post(
            "/api/tasks/practice-log",
            json={"scheduled_date": today_str, "questions_answered": 25},
        ).status_code
        == 201
    )
    # 1 completed new task -> Elective +2 pt, Daily Mode +2 pt
    created = client.post(
        "/api/notes",
        json={"title": "Elective Note", "type": "new", "pattern": "C", "first_date": today_str},
    ).json()
    t_new = next(t["id"] for t in client.get("/api/tasks").json() if t["note_id"] == created["id"])
    assert client.post(f"/api/tasks/{t_new}/complete", json={"rating": 4}).status_code == 200

    dm = client.get("/api/daily-mode").json()
    assert dm["today_completed"] == 3
    assert dm["today_remaining"] == 7
    assert dm["today_new_count"] == 1
    assert dm["today_qualifying_practice_count"] == 1

    load = client.get("/api/stats").json()["todayStudyLoad"]
    assert load == {
        "points": 4,
        "corePoints": 1,
        "electivePoints": 3,
        "newCount": 1,
        "revisionCount": 0,
        "practiceCount": 2,
        "corePracticeCount": 1,
        "electivePracticeCount": 1,
    }
    assert load["points"] == load["corePoints"] + load["electivePoints"]
