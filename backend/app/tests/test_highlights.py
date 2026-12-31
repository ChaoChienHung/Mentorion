import pytest
from sqlalchemy import text

from backend.app.api.v1.dependencies import get_current_user_optional
from backend.app.db.models import Note as DBNote, NoteHighlight as DBHighlight, User as DBUser
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client

MARK = {"quote": "BM25", "prefix": "and ", "suffix": " again", "color": "yellow"}


@pytest.fixture
def api():
    client, SessionLocal = _make_test_client()
    client.get("/api/quick-notes")  # creates the default user
    with SessionLocal() as db:  # one shared connection; the real engine turns this on too
        db.execute(text("PRAGMA foreign_keys=ON"))
    try:
        yield client, SessionLocal
    finally:
        app.dependency_overrides.clear()


def _note(SessionLocal, user_id=1):
    with SessionLocal() as db:
        note = DBNote(title="N", content="BM25 and BM25 again", user_id=user_id, created_at="2026-12-29", first_date="2026-12-29")
        db.add(note)
        db.commit()
        return note.id


def test_add_recolor_and_delete_leave_the_note_alone(api):
    client, SessionLocal = api
    note_id = _note(SessionLocal)
    url = f"/api/library/notes/{note_id}/highlights"
    assert client.get(url).json() == []
    assert client.put(f"{url}/a", json=MARK).json() == {"id": "a", **MARK}
    client.put(f"{url}/b", json={**MARK, "color": "pink"})
    client.put(f"{url}/a", json={**MARK, "color": "blue"})
    assert {x["id"]: x["color"] for x in client.get(url).json()} == {"a": "blue", "b": "pink"}
    assert client.delete(f"{url}/a").status_code == 204
    assert client.delete(f"{url}/a").status_code == 204
    assert [x["id"] for x in client.get(url).json()] == ["b"]
    with SessionLocal() as db:
        assert db.get(DBNote, note_id).content == "BM25 and BM25 again"


def test_same_id_in_two_notes_stays_apart(api):
    client, SessionLocal = api
    first, second = _note(SessionLocal), _note(SessionLocal)
    for note_id, color in ((first, "green"), (second, "pink")):
        client.put(f"/api/library/notes/{note_id}/highlights/a", json={**MARK, "color": color})
    client.delete(f"/api/library/notes/{first}/highlights/a")
    assert client.get(f"/api/library/notes/{second}/highlights").json()[0]["color"] == "pink"


def test_text_can_be_bold_and_colored(api):
    client, SessionLocal = api
    url = f"/api/library/notes/{_note(SessionLocal)}/highlights"
    client.put(f"{url}/a", json=MARK)
    assert client.put(f"{url}/b", json={**MARK, "color": "bold"}).status_code == 200
    assert {x["color"] for x in client.get(url).json()} == {"yellow", "bold"}


@pytest.mark.parametrize("change", [{"color": "url(x)"}, {"quote": ""}, {"prefix": "x" * 201}])
def test_refuses_bad_values(api, change):
    client, SessionLocal = api
    url = f"/api/library/notes/{_note(SessionLocal)}/highlights/a"
    assert client.put(url, json={**MARK, **change}).status_code == 422


def test_other_users_notes_are_not_found(api):
    client, SessionLocal = api
    with SessionLocal() as db:
        other = DBUser(username="o", email="o@example.com", hashed_password="x", created_at="2026-12-29")
        db.add(other)
        db.commit()
        other_id = other.id
    url = f"/api/library/notes/{_note(SessionLocal, other_id)}/highlights"
    assert client.get(url).status_code == 404
    assert client.put(f"{url}/a", json=MARK).status_code == 404
    assert client.delete(f"{url}/a").status_code == 404
    with SessionLocal() as db:
        app.dependency_overrides[get_current_user_optional] = lambda: db.get(DBUser, other_id)
        assert client.put(f"{url}/a", json=MARK).status_code == 200


def test_deleting_a_note_deletes_its_highlights(api):
    client, SessionLocal = api
    note_id = _note(SessionLocal)
    client.put(f"/api/library/notes/{note_id}/highlights/a", json=MARK)
    assert client.delete(f"/api/library/notes/{note_id}").status_code == 200
    with SessionLocal() as db:
        assert db.query(DBHighlight).count() == 0
