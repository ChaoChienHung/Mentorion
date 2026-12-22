import pytest

from backend.app.api.v1.dependencies import get_current_user_optional
from backend.app.db.models import Note as DBNote, Task as DBTask, User as DBUser
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client


@pytest.fixture
def api():
    client, SessionLocal = _make_test_client()
    try:
        yield client, SessionLocal
    finally:
        app.dependency_overrides.clear()


def _create(client, title="Note", **extra):
    res = client.post("/api/quick-notes", json={"title": title, **extra})
    assert res.status_code == 201, res.text
    return res.json()


def test_create_list_and_delete(api):
    client, _ = api
    assert client.get("/api/quick-notes").json() == []
    content = "## 標題\n\n$$\n\\nabla L\n$$\n"
    note = _create(client, title="  Policy   gradient ", content=content)
    assert note["title"] == "Policy gradient"
    assert note["content"] == content
    assert client.get("/api/quick-notes").json() == [note]
    assert client.delete(f"/api/quick-notes/{note['id']}").status_code == 204
    assert client.get("/api/quick-notes").json() == []


def test_pinned_first_and_pinning_is_not_an_edit(api):
    client, _ = api
    first, second = _create(client, "First"), _create(client, "Second")
    assert [n["title"] for n in client.get("/api/quick-notes").json()] == ["Second", "First"]
    pinned = client.patch(f"/api/quick-notes/{first['id']}", json={"pinned": True}).json()
    assert pinned["pinned"] is True and pinned["updated_at"] == first["updated_at"]
    assert [n["id"] for n in client.get("/api/quick-notes").json()] == [first["id"], second["id"]]


def test_update_keeps_omitted_fields_and_refuses_stale_content(api):
    client, _ = api
    note = _create(client, "Shared", content="v1")
    url = f"/api/quick-notes/{note['id']}"
    updated = client.patch(url, json={"content": "v2", "base_content": "v1"}).json()
    assert (updated["title"], updated["content"]) == ("Shared", "v2")
    assert updated["updated_at"] > note["updated_at"]
    stale = client.patch(url, json={"content": "v3", "base_content": "v1"})
    assert stale.status_code == 409 and stale.json()["code"] == "conflict"
    assert client.get("/api/quick-notes").json()[0]["content"] == "v2"


@pytest.mark.parametrize("title", ["", "   ", "x" * 201])
def test_rejects_bad_titles(api, title):
    client, _ = api
    assert client.post("/api/quick-notes", json={"title": title}).status_code == 422
    note = _create(client)
    assert client.patch(f"/api/quick-notes/{note['id']}", json={"title": title}).status_code == 422


def test_notes_are_private_to_their_user(api):
    client, SessionLocal = api
    note = _create(client, "Mine")
    db = SessionLocal()
    other = DBUser(username="other", email="o@example.com", hashed_password="x", created_at="2026-12-22")
    db.add(other)
    db.commit()
    db.refresh(other)
    db.expunge(other)
    db.close()
    app.dependency_overrides[get_current_user_optional] = lambda: other
    url = f"/api/quick-notes/{note['id']}"
    assert client.get("/api/quick-notes").json() == []
    assert client.patch(url, json={"title": "Taken"}).status_code == 404
    assert client.delete(url).status_code == 404


def test_quick_notes_never_enter_the_library_or_schedule(api):
    client, SessionLocal = api
    _create(client, "Loose")
    db = SessionLocal()
    try:
        assert db.query(DBNote).count() == 0
        assert db.query(DBTask).count() == 0
    finally:
        db.close()
