"""Tag list sync, tag rules on import, moved source files and the one-time category conversion."""
import json
from pathlib import Path

from sqlalchemy import text

from backend.app.core.config import settings
from backend.app.db.models import (
    Note as DBNote,
    NoteQuestion as DBNoteQuestion,
    Question as DBQuestion,
    StudyCompletion as DBStudyCompletion,
    TagDefinition as DBTagDefinition,
    Task as DBTask,
)
from backend.app.domain.tag_migration import run_tag_migration
from backend.app.domain.tags import raw_tag_values
from backend.app.main import app
from backend.app.tests.test_schema_source import _ensure_local_user, _make_test_client

TAGS = [
    {"id": "machine-learning", "labels": {"en": "Machine Learning", "zh-Hant": "機器學習"}, "description": "Models"},
    {"id": "system-design", "labels": {"en": "System Design", "zh-Hant": "系統設計"}},
]


def _vault(root: Path, tags=TAGS) -> Path:
    vault = root / "vault"
    listing = vault / "data" / "ontology" / "tags.json"
    listing.parent.mkdir(parents=True, exist_ok=True)
    listing.write_text(json.dumps({"version": 1, "tags": tags}), encoding="utf-8")
    return vault


def _write(vault: Path, folder: str, tags="  - machine-learning\n", review="fresh", doc_id="doc.pca") -> Path:
    path = vault / "wiki" / folder / "index.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    tag_block = f"tags:\n{tags}" if tags else ""
    path.write_text(f"---\nid: {doc_id}\ntitle: PCA\n{tag_block}review: {review}\n---\n\n# PCA\nBody.\n", encoding="utf-8")
    return path


def _import(client, vault: Path, **extra):
    res = client.post("/api/schema-sync/import", json={"source_dir": str(vault), "schema_name": "nexus", **extra})
    assert res.status_code == 200, res.text
    return res.json()


def test_raw_tag_values_accepts_list_and_inline_forms():
    assert raw_tag_values(["a", " b ", "a"]) == ["a", "b"]
    assert raw_tag_values("[a, '#b']") == ["a", "b"]
    assert raw_tag_values(None) == []


def test_import_copies_the_tag_list_and_reports_unknown_tags(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "LIBRARY_DIR", str(tmp_path / "library"))
    client, SessionLocal = _make_test_client()
    try:
        _ensure_local_user(SessionLocal)
        vault = _vault(tmp_path)
        _write(vault, "AI/pca", tags="  - 機器學習\n  - cooking\n")
        body = _import(client, vault)
        assert body["unknown_tags"][0]["tags"] == ["cooking"]
        assert client.get("/api/notes").json()[0]["tags"] == ["machine-learning"]
        listed = client.get("/api/tags").json()
        assert listed["fixed"] is True
        assert [(t["id"], t["note_count"]) for t in listed["tags"]] == [("machine-learning", 1), ("system-design", 0)]

        # User input must stay inside the list
        bad = client.post("/api/library/notes", json={"title": "X", "content": "Body", "tags": ["cooking"]})
        assert bad.status_code == 422
        ok = client.post("/api/library/notes", json={"title": "X", "content": "Body", "tags": ["system-design"]})
        assert ok.status_code == 201, ok.text
        written = next((tmp_path / "library").rglob("*.md")).read_text(encoding="utf-8")
        assert "tags:\n  - system-design\n" in written and "category" not in written

        # Removed from the source's list -> removed here
        _vault(tmp_path, TAGS[:1])
        _import(client, vault)
        assert [t["id"] for t in client.get("/api/tags").json()["tags"]][0] == "machine-learning"
        db = SessionLocal()
        assert [d.id for d in db.query(DBTagDefinition).all()] == ["machine-learning"]
        db.close()
    finally:
        app.dependency_overrides.clear()


def test_moving_a_reviewed_note_keeps_its_tasks(tmp_path, monkeypatch):
    """Regression: a reviewed note that moved folders was treated as missing and lost its pending tasks."""
    monkeypatch.setattr(settings, "LIBRARY_DIR", str(tmp_path / "library"))
    client, SessionLocal = _make_test_client()
    try:
        _ensure_local_user(SessionLocal)
        vault = _vault(tmp_path)
        old = _write(vault, "AI/ML/pca")
        _import(client, vault)
        db = SessionLocal()
        note = db.query(DBNote).one()
        db.add(DBTask(note_id=note.id, type="revision", revision_number=1, scheduled_date="2026-12-30", is_completed=0))
        db.commit()
        db.close()

        old.unlink()
        moved = _write(vault, "pca", tags="  - system-design\n", review="reviewed")
        body = _import(client, vault, only_fresh=True)
        assert body["terminated_missing_tasks"] == 0
        db = SessionLocal()
        note = db.query(DBNote).one()
        assert Path(note.file_path).resolve() == moved.resolve()
        assert note.tags == ["system-design"]
        assert db.query(DBTask).filter(DBTask.is_completed == 0).count() == 1
        db.close()

        # A file that is really gone still ends its tasks
        moved.unlink()
        _write(vault, "other", doc_id="doc.other")
        assert _import(client, vault, only_fresh=True)["terminated_missing_tasks"] == 1
    finally:
        app.dependency_overrides.clear()


def test_category_conversion_runs_once(tmp_path):
    client, SessionLocal = _make_test_client()
    try:
        user_id = _ensure_local_user(SessionLocal)
        path = _write(_vault(tmp_path), "AI/pca", tags="  - system-design\n")
        base = {"user_id": user_id, "content": "x", "first_date": "2026-12-01", "created_at": "2026-12-01"}
        db = SessionLocal()
        db.execute(text("CREATE TABLE IF NOT EXISTS app_migrations (name TEXT PRIMARY KEY, applied_at TEXT)"))
        from_file = DBNote(title="File", file_path=str(path), legacy_category="AI / Machine Learning", **base)
        from_category = DBNote(title="Category", legacy_category="AI / Machine Learning", **base)
        unlisted = DBNote(title="Unlisted", legacy_category="Cooking", **base)
        db.add_all([from_file, from_category, unlisted])
        db.flush()
        payload = {"type": "true_false", "prompt": "?", "answer": True}
        db.add_all([
            DBQuestion(id="free", type="true_false", prompt="?", payload=payload, created_at="2026-12-01", updated_at="2026-12-01", legacy_category="Machine Learning"),
            DBQuestion(id="linked", type="true_false", prompt="?", payload=payload, created_at="2026-12-01", updated_at="2026-12-01", legacy_category="Machine Learning"),
            DBNoteQuestion(note_id=from_file.id, question_id="linked"),
        ])
        db.commit()
        run_tag_migration(db)
        assert [n.tags for n in (from_file, from_category, unlisted)] == [["system-design"], ["machine-learning"], []]
        tags = {q.id: q.tags for q in db.query(DBQuestion).all()}
        assert tags["free"] == ["machine-learning"] and not tags["linked"]
        assert run_tag_migration(db) == {}
        db.close()
    finally:
        app.dependency_overrides.clear()


def test_stats_count_a_note_under_each_of_its_tags():
    client, SessionLocal = _make_test_client()
    try:
        user_id = _ensure_local_user(SessionLocal)
        with SessionLocal() as db:
            for i, tags in enumerate((["ml", "design"], ["design"])):
                note = DBNote(
                    user_id=user_id, title=f"N{i}", content="", tags=tags, type="new", pattern="C",
                    created_at="2026-12-01", first_date="2026-12-01",
                )
                db.add(note)
                db.flush()
                db.add(DBTask(note_id=note.id, type="new", scheduled_date="2026-12-01", revision_number=0))
                db.add(
                    DBStudyCompletion(
                        user_id=user_id, note_id=note.id, tags=tags, task_type="practice",
                        scheduled_date="2026-12-01", completed_at="2026-12-01T10:00:00", duration_minutes=10,
                    )
                )
            db.commit()

        def rows(**params):
            stats = client.get("/api/stats", params=params).json()
            notes = {r["tag"]: r["totalNotes"] for r in stats["tagStats"]}
            time = {r["tag"]: (r["total"], r["timeSpentMinutes"]) for r in stats["timeByTag"]}
            return stats["totalNotes"], stats["totalCompletedPractice"], notes, time

        assert rows() == (2, 2, {"ml": 1, "design": 2}, {"ml": (2, 10), "design": (4, 20)})
        # While filtering, only the selected tags get a row, with the same numbers as without the filter.
        assert rows(tags="ml") == (1, 1, {"ml": 1}, {"ml": (2, 10)})
        assert rows(tags="design") == (2, 2, {"design": 2}, {"design": (4, 20)})
    finally:
        app.dependency_overrides.clear()
