from pathlib import Path

import pytest

from backend.app.core.config import settings
from backend.app.db.models import Note as DBNote
from backend.app.domain.library_layout import move_flat_notes
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client


@pytest.fixture
def library(tmp_path: Path, monkeypatch):
    root = tmp_path / "library"
    monkeypatch.setattr(settings, "LIBRARY_DIR", str(root))
    client, SessionLocal = _make_test_client()
    yield client, SessionLocal, root
    app.dependency_overrides.clear()


def _create(client, title="圖 Note", content="![a](img/a.png)"):
    res = client.post("/api/library/notes", json={"title": title, "content": content, "tags": []})
    assert res.status_code == 201, res.text
    return res.json()


def test_new_note_has_its_own_folder_with_images(library):
    client, _, root = library
    first, second = _create(client), _create(client)
    assert Path(first["file_path"]) == (root / "圖-note" / "index.md").resolve()
    assert Path(second["file_path"]) == (root / "圖-note-2" / "index.md").resolve()
    (root / "圖-note" / "img" / "a.png").write_bytes(b"png")
    assert client.get(f"/api/library/notes/{first['id']}/files/img/a.png").content == b"png"
    assert client.get(f"/api/library/notes/{second['id']}/files/img/a.png").status_code == 404
    edited = client.patch(f"/api/library/notes/{first['id']}", json={"content": "new"})
    assert edited.status_code == 200
    assert (root / "圖-note" / "index.md").read_text(encoding="utf-8").endswith("new\n")


def test_flat_notes_move_once_and_keep_their_text(library, tmp_path):
    client, SessionLocal, root = library
    flat_id, taken_id, outside_id = (_create(client, t)["id"] for t in ("flat", "taken", "outside"))
    for name in ("flat", "taken"):
        (root / f"{name}.md").write_text(f"---\nid: x\n---\n\n{name}\n", encoding="utf-8")
    (root / "flat" / "index.md").unlink()
    (root / "flat" / "img").rmdir()
    (root / "flat").rmdir()
    outside = tmp_path / "vault" / "n.md"
    outside.parent.mkdir()
    outside.write_text("external", encoding="utf-8")
    with SessionLocal() as db:
        for note_id, path in ((flat_id, root / "flat.md"), (taken_id, root / "taken.md"), (outside_id, outside)):
            db.query(DBNote).filter(DBNote.id == note_id).update({"file_path": str(path)})
        db.commit()
        before = (root / "flat.md").read_bytes()

        assert len(move_flat_notes(db, root)) == 1
        assert (root / "flat.md").is_file()

        assert len(move_flat_notes(db, root, apply=True)) == 1
        assert not (root / "flat.md").exists()
        assert (root / "flat" / "index.md").read_bytes() == before
        assert (root / "flat" / "img").is_dir()
        assert db.get(DBNote, flat_id).file_path == str((root / "flat" / "index.md").resolve())
        assert (root / "taken.md").is_file() and outside.is_file()
        assert move_flat_notes(db, root, apply=True) == []


PNG = b"\x89PNG\r\n\x1a\nrest"


def _upload(client, note_id, name, data=PNG, content_type="image/png"):
    return client.post(
        f"/api/library/notes/{note_id}/images", params={"name": name}, content=data, headers={"Content-Type": content_type}
    )


def test_uploaded_pictures_land_in_img_and_never_replace_a_file(library):
    client, _, root = library
    note_id = _create(client)["id"]
    first = _upload(client, note_id, "圖 (1).png")
    second = _upload(client, note_id, "圖 (1).png", PNG + b"2")
    assert (first.status_code, first.json()) == (201, {"path": "img/圖-1.png"})
    assert second.json() == {"path": "img/圖-1-2.png"}
    assert (root / "圖-note" / "img" / "圖-1.png").read_bytes() == PNG
    assert client.get(f"/api/library/notes/{note_id}/files/img/圖-1-2.png").content == PNG + b"2"


@pytest.mark.parametrize(
    "name, data, saved",
    [
        ("../../evil.png", PNG, "img/evil.png"),
        ("a.html", b"\xff\xd8\xffjpeg", "img/a.jpg"),
        ("", b"GIF89a", "img/image.gif"),
        ("w", b"RIFF0000WEBPVP8", "img/w.webp"),
        ("d.svg", b'<?xml version="1.0"?>\n<!-- hi -->\n<svg xmlns="x"/>', "img/d.svg"),
    ],
)
def test_picture_names_and_types_come_out_safe(library, name, data, saved):
    client, _, _ = library
    assert _upload(client, _create(client)["id"], name, data).json() == {"path": saved}


def test_refused_uploads_write_nothing(library, tmp_path, monkeypatch):
    client, SessionLocal, root = library
    note_id = _create(client)["id"]
    assert _upload(client, note_id, "a.png", b"<html><svg></svg></html>").status_code == 415
    assert _upload(client, note_id, "a.png", PNG, "text/plain").status_code == 415
    assert _upload(client, 9999, "a.png").status_code == 404
    monkeypatch.setattr("backend.app.api.v1.routers.library.MAX_NOTE_IMAGE_BYTES", 4)
    assert _upload(client, note_id, "a.png").status_code == 413
    monkeypatch.undo()
    monkeypatch.setattr(settings, "LIBRARY_DIR", str(root))
    outside = tmp_path / "vault" / "index.md"
    outside.parent.mkdir()
    outside.write_text("external", encoding="utf-8")
    with SessionLocal() as db:
        db.query(DBNote).filter(DBNote.id == note_id).update({"file_path": str(outside)})
        db.commit()
    assert _upload(client, note_id, "a.png").status_code == 403
    assert list((root / "圖-note" / "img").iterdir()) == []
    assert not (outside.parent / "img").exists()
