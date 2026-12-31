import os

import pytest

from backend.app.core.config import settings
from backend.app.db.models import Note as DBNote
from backend.app.domain.note_kind import note_kind
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client


def _write(path, type_line="", modified=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"---\nid: doc.x\n{type_line}title: X\n---\n\nBody\n", encoding="utf-8")
    if modified:
        os.utime(path, ns=(modified, modified))
    return str(path)


@pytest.mark.parametrize("line, kind", [("type: synthesis\n", "synthesis"), ("type: source\n", "wiki"), ("", "wiki"), ("type: other\n", "wiki")])
def test_reads_the_type_nexus_writes(tmp_path, line, kind):
    assert note_kind(_write(tmp_path / "index.md", line)) == kind


def test_follows_changes_in_the_file_and_survives_a_missing_one(tmp_path):
    path = _write(tmp_path / "index.md", "type: source\n", modified=1_000_000_000)
    assert note_kind(path) == "wiki"
    _write(tmp_path / "index.md", "type: synthesis\n", modified=2_000_000_000)
    assert note_kind(path) == "synthesis"
    assert note_kind(str(tmp_path / "gone.md")) == note_kind(None) == "wiki"


def test_note_list_shows_the_kind_and_editing_keeps_it(tmp_path, monkeypatch):
    client, SessionLocal = _make_test_client()
    monkeypatch.setattr(settings, "LIBRARY_DIR", str(tmp_path))
    path = _write(tmp_path / "mine" / "index.md", "type: synthesis\n")
    try:
        client.get("/api/notes")  # creates the default user
        with SessionLocal() as db:
            db.add(DBNote(title="X", content="Body", user_id=1, created_at="2026-12-31", first_date="2026-12-31", file_path=path))
            db.commit()
        note = client.get("/api/notes").json()[0]
        assert note["kind"] == "synthesis"
        assert client.patch(f"/api/library/notes/{note['id']}", json={"content": "New body"}).status_code == 200
        assert client.get("/api/notes").json()[0]["kind"] == "synthesis"
    finally:
        app.dependency_overrides.clear()
