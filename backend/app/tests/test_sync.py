"""Offline sync: docs/specs/phone-access-spec.md §5 (how a batch is applied) and §6 (safe resends)."""

import re
from datetime import date, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from backend.app.api.v1.routers import sync as sync_router
from backend.app.db.models import (
    JournalEvent,
    Note,
    QuestionAttempt,
    QuestionMastery,
    StudyCompletion,
    SyncBatch,
    Task,
)
from backend.app.main import app
from backend.app.schemas.sync import SYNC_VERSION
from backend.app.tests.test_question_bank_api import _note, _question
from backend.app.tests.test_task_scheduling import _make_test_client

DAY = date(2026, 12, 10)
STATE = ("stability", "difficulty", "mastery_score", "attempts", "correct_count", "last_practiced_at", "next_review_date")


def at(day=0, hour=8):
    return (datetime.combine(DAY, datetime.min.time()) + timedelta(days=day, hours=hour)).isoformat()


@pytest.fixture
def api():
    client, SessionLocal = _make_test_client()
    client.get("/api/notes")  # creates the default user
    with SessionLocal() as db:  # one shared connection; the real engine turns this on too
        db.execute(text("PRAGMA foreign_keys=ON"))
    try:
        yield client, SessionLocal
    finally:
        app.dependency_overrides.clear()


def send(client, *ops, batch_id=None, **extra):
    body = {"version": SYNC_VERSION, **extra}
    if ops:
        body["batch"] = {"id": batch_id or str(uuid4()), "ops": list(ops)}
    return client.post("/api/sync", json=body)


def ok(res):
    assert res.status_code == 200, res.text
    return res.json()


def attempt(qid, right, when, **extra):
    return {"kind": "attempt", "at": when, "payload": {"question_id": qid, "is_correct": right, **extra}}


def practice(when, **payload):
    return {"kind": "practice_log", "at": when, "payload": {"questions_answered": 5, **payload}}


def complete(task_id, when, **payload):
    return {"kind": "complete_task", "at": when, "task_id": task_id, "title": "T", "payload": payload}


def state_of(SessionLocal, qid):
    with SessionLocal() as db:
        row = db.query(QuestionMastery).filter_by(question_id=qid).first()
        return row and {k: getattr(row, k) for k in STATE}


def count(SessionLocal, model):
    with SessionLocal() as db:
        return db.query(model).count()


def test_hello_and_version(api):
    client, SessionLocal = api
    assert client.get("/api/sync").json() == {"version": SYNC_VERSION}
    qid = _question(client, "Q?")
    res = client.post(
        "/api/sync", json={"version": SYNC_VERSION + 1, "batch": {"id": str(uuid4()), "ops": [attempt(qid, True, at())]}}
    )
    assert (res.status_code, res.json()["code"]) == (409, "sync_version")
    assert count(SessionLocal, QuestionAttempt) == 0


def test_frontend_uses_the_same_version():
    source = Path(__file__).parents[3] / "frontend/src/offline/mentorion.ts"
    assert int(re.search(r"SYNC_VERSION = (\d+)", source.read_text()).group(1)) == SYNC_VERSION


def test_an_attempt_is_graded_at_the_time_it_was_made(api):
    client, SessionLocal = api
    note = _note(client, "N", ["ai"])
    qid = _question(client, "Q?", [note])
    data = ok(send(client, attempt(qid, True, at(), note_id=note)))
    mastery = data["state"]["mastery"][qid]
    assert mastery["last_practiced_at"] == at()
    assert mastery["next_review_date"] == "2026-12-13"  # three days after the answer, not after the sync
    assert mastery["note_id"] == note


@pytest.mark.parametrize("arrival", [(0, 1, 2), (1, 0, 2), (2, 1, 0), (1, 2, 0)])
def test_attempts_from_both_sides_end_up_as_if_made_in_order(api, arrival):
    client, SessionLocal = api
    timeline = [(True, at(0)), (False, at(4)), (True, at(9))]
    in_order, mixed = _question(client, "In order?"), _question(client, "Completely different wording here?")
    for right, when in timeline:
        ok(send(client, attempt(in_order, right, when)))
    for i in arrival:
        ok(send(client, attempt(mixed, *timeline[i])))
    assert state_of(SessionLocal, mixed) == state_of(SessionLocal, in_order)
    assert state_of(SessionLocal, mixed)["attempts"] == 3


def test_accepting_a_blank_regrades_that_attempt_and_later_ones(api):
    client, SessionLocal = api
    blank = {"qtype": "fill_in_blank", "blanks": ["cat"]}
    qid = _question(client, "A ___ purrs", **blank)
    ok(send(client, attempt(qid, True, at(6))))  # answered on the computer, later
    accept = {"kind": "accept_blanks", "at": at(0, 9), "question_id": qid, "user_blanks": ["kitty"]}
    data = ok(send(client, attempt(qid, False, at(0)), accept))
    question = next(q for q in data["library"]["questions"] if q["id"] == qid)
    assert question["blanks"] == ["cat|kitty"]

    same = _question(client, "Water boils at ___ degrees", **blank)
    ok(send(client, attempt(same, True, at(0)), attempt(same, True, at(6))))
    assert state_of(SessionLocal, qid) == state_of(SessionLocal, same)

    gone = {**accept, "question_id": "deleted"}
    assert ok(send(client, gone))["skipped"] == [{"reason": "question_gone", "title": ""}]


def test_deleted_question_and_note_keep_only_the_attempt(api):
    client, SessionLocal = api
    note = _note(client, "N", ["ai"])
    qid = _question(client, "Q?", [note])
    client.delete(f"/api/questions/{qid}")
    client.delete(f"/api/notes/{note}")
    data = ok(send(client, attempt(qid, True, at(), note_id=note)))
    assert qid not in data["state"]["mastery"]
    assert data["state"]["stats"]["totalQuestionsAnswered"] == 1


def test_completing_a_task_matches_doing_it_online(api):
    client, SessionLocal = api
    note = _note(client, "N", ["ai"])
    task = client.get("/api/tasks").json()[0]
    data = ok(send(client, complete(task["id"], at(6), rating=3, anchorOption="A", actualDate="2026-12-16")))
    tasks = data["state"]["tasks"]
    done = next(t for t in tasks if t["id"] == task["id"])
    following = [t for t in tasks if not t["is_completed"]]
    assert (done["is_completed"], done["completed_at"], done["user_rating"]) == (1, at(6), 3)
    assert [(t["type"], t["scheduled_date"], t["note_id"]) for t in following] == [("revision", "2026-12-19", note)]
    assert data["skipped"] == []


@pytest.mark.parametrize("change", ["done", "cleared", "deleted"])
def test_a_task_the_computer_already_handled_is_not_counted_twice(api, change):
    client, SessionLocal = api
    _note(client, "N", ["ai"])
    task_id = client.get("/api/tasks").json()[0]["id"]
    if change == "deleted":
        client.delete(f"/api/tasks/{task_id}")
    else:
        client.post(f"/api/tasks/{task_id}/complete", json={"rating": 4})
    if change == "cleared":
        client.post("/api/tasks/clear-completed")
    before = [(t["id"], t["scheduled_date"], t["user_rating"]) for t in client.get("/api/tasks").json()]
    completions = count(SessionLocal, StudyCompletion)
    data = ok(send(client, complete(task_id, at(6), rating=1)))
    assert data["skipped"][0]["reason"] == ("task_already_done" if change == "done" else "task_gone")
    assert [(t["id"], t["scheduled_date"], t["user_rating"]) for t in data["state"]["tasks"]] == before
    assert count(SessionLocal, StudyCompletion) == completions
    with SessionLocal() as db:
        assert db.query(JournalEvent).filter(JournalEvent.title.contains("未計入")).count() == 1


def test_archived_note_gets_no_visible_revision(api):
    client, SessionLocal = api
    note = _note(client, "N", ["ai"])
    task_id = client.get("/api/tasks").json()[0]["id"]
    client.patch(f"/api/notes/{note}/status", json={"status": "archived"})
    data = ok(send(client, complete(task_id, at(6), rating=3)))
    assert [t for t in data["state"]["tasks"] if not t["is_completed"]] == []


def test_practice_counts_on_its_day_even_when_the_note_is_gone(api):
    client, SessionLocal = api
    note = _note(client, "N", ["ai"])
    ok(send(client, practice(at(1), note_id=note), practice(at(2), title="Mixed")))
    client.delete(f"/api/notes/{note}")
    data = ok(send(client, practice(at(3), note_id=note)))
    assert data["state"]["stats"]["totalCompletedPractice"] == 3
    with SessionLocal() as db:
        assert [c.completed_at for c in db.query(StudyCompletion).order_by(StudyCompletion.id)] == [at(1), at(2), at(3)]


def test_resending_a_batch_changes_nothing_and_repeats_the_answer(api):
    client, SessionLocal = api
    _note(client, "N", ["ai"])
    qid = _question(client, "Q?")
    task_id = client.get("/api/tasks").json()[0]["id"]
    client.post(f"/api/tasks/{task_id}/complete", json={"rating": 3})
    ops = [attempt(qid, True, at()), complete(task_id, at(1), rating=1), practice(at(1))]
    batch_id = str(uuid4())
    first = ok(send(client, *ops, batch_id=batch_id))
    counts = [count(SessionLocal, m) for m in (QuestionAttempt, StudyCompletion, Task, JournalEvent, SyncBatch)]
    again = ok(send(client, *ops, batch_id=batch_id))
    assert again["skipped"] == first["skipped"] and len(first["skipped"]) == 1
    assert again["state"]["mastery"] == first["state"]["mastery"]
    assert counts == [count(SessionLocal, m) for m in (QuestionAttempt, StudyCompletion, Task, JournalEvent, SyncBatch)]


def test_a_batch_that_fails_halfway_writes_nothing_and_can_be_resent(api, monkeypatch):
    _, SessionLocal = api
    client = TestClient(app, raise_server_exceptions=False)
    note = _note(client, "N", ["ai"])
    qid = _question(client, "Q?", [note])
    ops = [attempt(qid, True, at()), practice(at(1)), practice(at(2))]
    batch_id = str(uuid4())
    real, calls = sync_router._apply_op, []

    def breaks_on_third(db, user_id, op):
        calls.append(op)
        if len(calls) == 3:
            raise RuntimeError("disk full")
        return real(db, user_id, op)

    monkeypatch.setattr(sync_router, "_apply_op", breaks_on_third)
    assert send(client, *ops, batch_id=batch_id).status_code == 500
    assert [count(SessionLocal, m) for m in (QuestionAttempt, QuestionMastery, StudyCompletion, SyncBatch)] == [0, 0, 0, 0]
    assert count(SessionLocal, Note) == 1  # nor the hidden note mixed practice creates

    monkeypatch.setattr(sync_router, "_apply_op", real)
    ok(send(client, *ops, batch_id=batch_id))
    assert [count(SessionLocal, m) for m in (QuestionAttempt, StudyCompletion, SyncBatch)] == [1, 2, 1]


def test_an_invalid_batch_is_refused_whole(api):
    client, SessionLocal = api
    qid = _question(client, "Q?")
    bad = {"kind": "attempt", "at": at(), "payload": {"question_id": qid, "mastery_rating": 9}}
    assert send(client, attempt(qid, True, at()), bad).status_code == 422
    assert count(SessionLocal, QuestionAttempt) == 0


def test_the_library_is_sent_only_when_it_changed(api, tmp_path):
    client, SessionLocal = api
    note = _note(client, "N", ["ai"])
    qid = _question(client, "Q?", [note])
    varied = _question(
        client, "{{a}} + 1 = ?", qtype="fill_in_blank", blanks=["{{a+1}}"], variables={"a": {"min": 1, "max": 9}}
    )
    (tmp_path / "img").mkdir()
    (tmp_path / "img" / "a b.png").write_bytes(b"png")
    (tmp_path / "secret.txt").write_text("no")
    with SessionLocal() as db:
        row = db.get(Note, note)
        row.file_path = str(tmp_path / "index.md")
        row.content = "![one](img/a%20b.png) ![gone](img/none.png) ![x](secret.txt) ![web](https://example.com/x.png)"
        db.commit()

    first = ok(send(client))
    library = first["library"]
    assert [q["id"] for q in library["questions"]] == [qid]
    assert [p["url"] for p in library["pictures"]] == [f"/api/library/notes/{note}/files/img/a%20b.png"]
    assert client.get(library["pictures"][0]["url"]).status_code == 200
    assert library["note_contents"][str(note)].startswith("![one]")
    assert "content" not in first["state"]["notes"][0]
    [served] = first["state"]["variable_questions"]
    assert served["id"] == varied and "{{" not in served["prompt"]

    ok(send(client, attempt(qid, True, at())))
    assert ok(send(client, library_hash=first["library_hash"]))["library"] is None
    client.post("/api/questions/batch/status", json={"question_ids": [qid], "status": "archived"})
    assert ok(send(client, library_hash=first["library_hash"]))["library"]["questions"] == []


# --- Quick notes -------------------------------------------------------------------------------------------------

MADE = "2026-12-10T01:02:03.000417"


def save_note(content, base=None, created_at=MADE, title="Idea", **extra):
    return {
        "kind": "quick_note_save",
        "at": at(),
        "created_at": created_at,
        "updated_at": "2026-12-10T01:05:00.000001",
        "title": title,
        "content": content,
        "base_content": base,
        **extra,
    }


def delete_note(base, created_at=MADE):
    return {"kind": "quick_note_delete", "at": at(), "created_at": created_at, "title": "Idea", "base_content": base}


def quick_notes(client):
    return {n["title"]: n["content"] for n in client.get("/api/quick-notes").json()}


def test_a_quick_note_written_edited_and_pinned_offline(api):
    client, _ = api
    data = ok(send(client, save_note("a"), save_note("b", "a"), {"kind": "quick_note_pin", "at": at(), "created_at": MADE, "pinned": True}))
    assert data["skipped"] == []
    [note] = data["state"]["quick_notes"]
    assert (note["content"], note["pinned"], note["created_at"]) == ("b", True, MADE)
    # A later batch still finds it, although the device never learned its id.
    assert ok(send(client, save_note("c", "b"), delete_note("c")))["state"]["quick_notes"] == []


def test_resending_a_new_quick_note_does_not_duplicate_it(api):
    client, _ = api
    for _ in range(2):
        ok(send(client, save_note("a"), batch_id="same-batch"))
    assert quick_notes(client) == {"Idea": "a"}


def test_a_quick_note_changed_on_both_sides_keeps_both(api):
    client, _ = api
    note = client.post("/api/quick-notes", json={"title": "Idea", "content": "a"}).json()
    client.patch(f"/api/quick-notes/{note['id']}", json={"content": "computer"})
    made = note["created_at"]
    data = ok(send(client, save_note("phone", "a", made), save_note("phone 2", "phone", made)))
    assert {s["reason"] for s in data["skipped"]} == {"quick_note_conflict"}
    assert quick_notes(client) == {"Idea": "computer", "Idea (2)": "phone 2"}


def test_a_quick_note_edited_on_the_computer_is_not_deleted(api):
    client, _ = api
    note = client.post("/api/quick-notes", json={"title": "Idea", "content": "a"}).json()
    client.patch(f"/api/quick-notes/{note['id']}", json={"content": "computer"})
    data = ok(send(client, delete_note("a", note["created_at"])))
    assert [s["reason"] for s in data["skipped"]] == ["quick_note_conflict"]
    assert quick_notes(client) == {"Idea": "computer"}


def test_a_quick_note_deleted_on_the_computer_comes_back_with_the_edit(api):
    client, _ = api
    note = client.post("/api/quick-notes", json={"title": "Idea", "content": "a"}).json()
    client.delete(f"/api/quick-notes/{note['id']}")
    ok(send(client, save_note("phone", "a", note["created_at"]), delete_note("x", "2026-01-01T00:00:00")))
    assert quick_notes(client) == {"Idea": "phone"}


def test_an_odd_quick_note_title_does_not_hold_back_other_records(api):
    client, SessionLocal = api
    qid = _question(client, "Q?")
    ok(send(client, save_note("a", title=" "), attempt(qid, True, at())))
    assert quick_notes(client) == {"Untitled": "a"}
    assert count(SessionLocal, QuestionAttempt) == 1
