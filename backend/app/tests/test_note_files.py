from pathlib import Path

import pytest

from backend.app.db.models import Note as DBNote
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client


@pytest.fixture
def note(tmp_path: Path):
    client, SessionLocal = _make_test_client()
    folder = tmp_path / "vault" / "note"
    (folder / "figures").mkdir(parents=True)
    (folder / "index.md").write_text("# Note", encoding="utf-8")
    (folder / "overview.svg").write_text("<svg/>", encoding="utf-8")
    (folder / "figures" / "圖 1.html").write_text("<p>hi</p>", encoding="utf-8")
    (folder / "secret.txt").write_text("secret", encoding="utf-8")
    (folder / ".hidden.svg").write_text("<svg/>", encoding="utf-8")
    (tmp_path / "vault" / "outside.svg").write_text("<svg/>", encoding="utf-8")
    (folder / "link.svg").symlink_to(tmp_path / "vault" / "outside.svg")
    created = client.post("/api/notes", json={"title": "N", "type": "new", "tags": ["rl"], "first_date": "2026-12-14"})
    note_id = created.json()["id"]
    with SessionLocal() as db:
        db.query(DBNote).filter(DBNote.id == note_id).update({"file_path": str(folder / "index.md")})
        db.commit()
    yield client, note_id
    app.dependency_overrides.clear()


def test_serves_figures_next_to_the_note(note):
    client, note_id = note
    svg = client.get(f"/api/library/notes/{note_id}/files/overview.svg")
    assert (svg.status_code, svg.headers["content-type"]) == (200, "image/svg+xml")
    assert svg.headers["content-security-policy"].startswith("sandbox;")
    page = client.get(f"/api/library/notes/{note_id}/files/figures/%E5%9C%96%201.html")
    assert (page.status_code, page.text) == (200, "<p>hi</p>")


@pytest.mark.parametrize("path", ["index.md", "secret.txt", ".hidden.svg", "missing.svg", "%2E%2E/outside.svg", "%2Fetc/x.svg", "link.svg", "figures"])
def test_refuses_everything_else(note, path):
    client, note_id = note
    assert client.get(f"/api/library/notes/{note_id}/files/{path}").status_code == 404


def test_unknown_note(note):
    client, _ = note
    assert client.get("/api/library/notes/99999/files/overview.svg").status_code == 404


def test_question_pictures_come_from_any_linked_note(note):
    client, note_id = note
    body = {"title": "M", "type": "new", "tags": ["rl"], "first_date": "2026-12-14"}
    first, stranger = (client.post("/api/notes", json={**body, "title": t}).json()["id"] for t in ("M", "S"))
    created = client.post(
        "/api/questions/manual",
        json={
            "type": "mcq", "prompt": "Which?", "options": ["![a](overview.svg)", "b\n\n|x|\n|-|\n|1|"],
            "answer": "![a](overview.svg)", "note_ids": [first, note_id],
        },
    )
    assert created.status_code in (200, 201), created.text
    assert client.get(f"/api/library/notes/{first}/files/overview.svg").status_code == 200
    assert client.get(f"/api/library/notes/{first}/files/secret.txt").status_code == 404
    assert client.get(f"/api/library/notes/{stranger}/files/overview.svg").status_code == 404

    sent = client.post("/api/sync", json={"version": client.get("/api/sync").json()["version"], "batches": []})
    assert sent.status_code == 200, sent.text
    library = sent.json()["library"]
    assert [p["url"] for p in library["pictures"]] == [f"/api/library/notes/{first}/files/overview.svg"]
    [question] = library["questions"]
    assert question["note_ids"] == [first, note_id]
    assert question["options"][1] == "b\n\n|x|\n|-|\n|1|"
