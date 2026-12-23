import tempfile
from pathlib import Path

from backend.app.core.config import settings
from backend.app.db.models import Note as DBNote, NoteQuestion as DBNoteQuestion, Question as DBQuestion, SchemaSource as DBSchemaSource, Task as DBTask, User as DBUser
from backend.app.domain.schema_source import (
    DocumentSchemaMapping,
    load_schema_by_name,
    parse_simple_yaml_frontmatter,
    scan_markdown_source,
    scan_markdown_source_with_report,
)
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client


def test_parse_simple_yaml_frontmatter_handles_scalars_and_lists():
    raw = """---
id: doc.clustering
title: Clustering Foundations
concepts:
  - concept.clustering
  - concept.noise
status: evergreen # draft | seed | evergreen
review: fresh
---

# Clustering Foundations

Body text here.
"""
    fm, body = parse_simple_yaml_frontmatter(raw)
    assert fm["id"] == "doc.clustering"
    assert fm["title"] == "Clustering Foundations"
    assert fm["concepts"] == ["concept.clustering", "concept.noise"]
    assert fm["status"] == "evergreen"
    assert fm["review"] == "fresh"
    assert body.startswith("# Clustering Foundations")


def test_scan_markdown_source_default_nexus_bundle_schema():
    with tempfile.TemporaryDirectory() as tmp:
        vault = Path(tmp)
        bundle = vault / "wiki" / "AI" / "ML" / "clustering"
        bundle.mkdir(parents=True)
        (bundle / "index.md").write_text(
            "---\nid: doc.clustering\ntitle: Clustering\ntags:\n  - ml\n  - statistics\nsummary: Unsupervised grouping.\nreview: fresh\n---\n\n# Clustering\nDetails.\n",
            encoding="utf-8",
        )
        reviewed = vault / "wiki" / "AI" / "ML" / "pca"
        reviewed.mkdir(parents=True)
        (reviewed / "index.md").write_text(
            "---\nid: doc.pca\ntitle: PCA\nreview: reviewed\n---\n\n# PCA\n",
            encoding="utf-8",
        )

        all_docs = scan_markdown_source(str(vault))
        assert len(all_docs) == 2
        clustering = next(d for d in all_docs if d.source_doc_id == "doc.clustering")
        assert clustering.tags == ["ml", "statistics"]
        assert next(d for d in all_docs if d.source_doc_id == "doc.pca").tags is None  # never guessed from folders
        assert clustering.review_status == "fresh"

        fresh_only = scan_markdown_source(str(vault), only_fresh=True)
        assert [d.source_doc_id for d in fresh_only] == ["doc.clustering"]


def test_scan_markdown_source_with_custom_user_schema_mapping():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "note-1.md").write_text(
            "---\nuid: custom_01\nname: Custom Note\ntopic: Systems\nstate: done\n---\n\n# Custom Note\nHello.\n",
            encoding="utf-8",
        )
        mapping = DocumentSchemaMapping(
            id_field="uid",
            title_field="name",
            tags_field="topic",
            review_field="state",
            reviewed_values=("done",),
        )
        docs = scan_markdown_source(str(folder), mapping=mapping)
        assert len(docs) == 1
        assert docs[0].source_doc_id == "custom_01"
        assert docs[0].title == "Custom Note"
        assert docs[0].tags == ["Systems"]  # raw; resolved against the tag list on import
        assert docs[0].review_status == "reviewed"


def test_single_file_import_and_strict_schema_failure_reporting():
    nexus_schema = load_schema_by_name("nexus")
    with tempfile.TemporaryDirectory() as tmp:
        vault = Path(tmp)
        valid_dir = vault / "wiki" / "AI" / "valid-note"
        valid_dir.mkdir(parents=True)
        valid_file = valid_dir / "index.md"
        valid_file.write_text(
            "---\nid: doc.valid\ntitle: Valid Note\nreview: fresh\n---\n\n# Valid\n",
            encoding="utf-8",
        )

        bad_dir = vault / "wiki" / "AI" / "broken-note"
        bad_dir.mkdir(parents=True)
        (bad_dir / "index.md").write_text(
            "# Missing frontmatter completely\nJust text.\n",
            encoding="utf-8",
        )

        # Folder scan separates valid vs failed with exact path + reason
        docs, failed = scan_markdown_source_with_report(str(vault), mapping=nexus_schema)
        assert [d.source_doc_id for d in docs] == ["doc.valid"]
        assert len(failed) == 1
        assert "broken-note/index.md" in failed[0].path
        assert "frontmatter" in failed[0].reason.lower()

        # Single file path import also works
        single_docs, single_failed = scan_markdown_source_with_report(
            str(valid_file), mapping=nexus_schema
        )
        assert len(single_docs) == 1
        assert single_docs[0].source_doc_id == "doc.valid"
        assert single_failed == []


def _ensure_local_user(SessionLocal) -> int:
    db = SessionLocal()
    try:
        user = db.query(DBUser).filter(DBUser.email == "local@mentorion.app").first()
        if not user:
            user = DBUser(
                username="local",
                email="local@mentorion.app",
                hashed_password="local",
                is_active=True,
                created_at="2026-12-15T00:00:00+00:00",
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        return user.id
    finally:
        db.close()


def test_create_library_note_uses_mentorion_namespace_and_unique_ids(monkeypatch):
    client, SessionLocal = _make_test_client()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            lib_dir = Path(tmp) / "library"
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))

            r1 = client.post(
                "/api/library/notes",
                json={"title": "Attention Mechanism", "content": "QKV", "tags": ["ai"]},
            )
            r2 = client.post(
                "/api/library/notes",
                json={"title": "Attention Mechanism", "content": "QKV v2", "tags": ["ai"]},
            )
            assert r1.status_code == 201
            assert r2.status_code == 201
            d1, d2 = r1.json(), r2.json()
            assert d1["source_doc_id"].startswith("mentorion.attention_mechanism_")
            assert d2["source_doc_id"].startswith("mentorion.attention_mechanism_2_")
            assert d1["source_doc_id"] != d2["source_doc_id"]

            fm1, _ = parse_simple_yaml_frontmatter(Path(d1["file_path"]).read_text(encoding="utf-8"))
            assert fm1["id"] == d1["source_doc_id"]

            db = SessionLocal()
            try:
                note = db.query(DBNote).filter(DBNote.id == d1["id"]).first()
                assert note is not None
                assert note.source_id is None
                assert note.source_doc_id == d1["source_doc_id"]
            finally:
                db.close()
    finally:
        app.dependency_overrides.clear()


def test_schema_sync_import_blocks_overwrite_of_legacy_native_note(monkeypatch):
    client, SessionLocal = _make_test_client()
    try:
        user_id = _ensure_local_user(SessionLocal)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lib_dir = root / "library"
            lib_dir.mkdir(parents=True)
            native_md = lib_dir / "transformer.md"
            native_md.write_text("---\nid: note.transformer\ntitle: Native Transformer\n---\n\nOriginal native body.\n", encoding="utf-8")
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))

            db = SessionLocal()
            try:
                native_note = DBNote(
                    user_id=user_id,
                    source_id=None,
                    source_doc_id="note.transformer",
                    file_path=str(native_md.resolve()),
                    title="Native Transformer",
                    content="Original native body.",
                    tags=["ai"],
                    type="new",
                    pattern="C",
                    created_at="2026-12-01T00:00:00",
                    first_date="2026-12-01",
                )
                db.add(native_note)
                db.commit()
                native_id = native_note.id
            finally:
                db.close()

            nexus_vault = root / "Nexus-Vault"
            bundle = nexus_vault / "wiki" / "AI" / "transformer"
            bundle.mkdir(parents=True)
            (bundle / "index.md").write_text(
                "---\nid: note.transformer\ntitle: Nexus Overwrite Attempt\nreview: fresh\n---\n\nExternal content.\n",
                encoding="utf-8",
            )

            res = client.post(
                "/api/schema-sync/import",
                json={"source_dir": str(nexus_vault), "schema_name": "nexus", "only_fresh": True},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["created"] == 0
            assert body["updated"] == 0
            assert body["failed_count"] == 1
            assert "collision" in body["failed"][0]["reason"].lower()

            db = SessionLocal()
            try:
                preserved = db.query(DBNote).filter(DBNote.id == native_id).first()
                assert preserved is not None
                assert preserved.title == "Native Transformer"
                assert preserved.content == "Original native body."
                assert preserved.file_path == str(native_md.resolve())
            finally:
                db.close()
    finally:
        app.dependency_overrides.clear()


def test_schema_sync_import_blocks_reserved_mentorion_prefix_from_external_vault(monkeypatch):
    client, SessionLocal = _make_test_client()
    try:
        _ensure_local_user(SessionLocal)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lib_dir = root / "library"
            lib_dir.mkdir(parents=True)
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))

            nexus_vault = root / "Nexus-Vault"
            bundle = nexus_vault / "wiki" / "AI" / "spoof"
            bundle.mkdir(parents=True)
            (bundle / "index.md").write_text(
                "---\nid: mentorion.spoofed_1234abcd\ntitle: Spoofed Note\nreview: fresh\n---\n\nSpoofed body.\n",
                encoding="utf-8",
            )

            res = client.post(
                "/api/schema-sync/import",
                json={"source_dir": str(nexus_vault), "schema_name": "nexus", "only_fresh": True},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["created"] == 0
            assert body["updated"] == 0
            assert body["failed_count"] == 1
            assert "mentorion." in body["failed"][0]["reason"]

            db = SessionLocal()
            try:
                assert db.query(DBNote).filter(DBNote.source_doc_id == "mentorion.spoofed_1234abcd").first() is None
            finally:
                db.close()
    finally:
        app.dependency_overrides.clear()


def test_schema_sync_import_updates_external_notes_and_allows_library_reimport(monkeypatch):
    client, SessionLocal = _make_test_client()
    try:
        _ensure_local_user(SessionLocal)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lib_dir = root / "library"
            lib_dir.mkdir(parents=True)
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))

            nexus_vault = root / "Nexus-Vault"
            bundle = nexus_vault / "wiki" / "Systems" / "caching"
            bundle.mkdir(parents=True)
            ext_md = bundle / "index.md"
            ext_md.write_text(
                "---\nid: doc.caching\ntitle: Caching v1\nreview: fresh\n---\n\nBody v1.\n",
                encoding="utf-8",
            )

            db = SessionLocal()
            try:
                src = DBSchemaSource(
                    name="Nexus",
                    source_dir=str(nexus_vault),
                    schema_name="nexus",
                    default_pattern="C",
                    only_fresh=True,
                    enabled=True,
                    created_at="2026-12-15T00:00:00",
                )
                db.add(src)
                db.commit()
                db.refresh(src)
                src_id = src.id
            finally:
                db.close()

            r_create = client.post(
                "/api/schema-sync/import",
                json={"source_dir": str(nexus_vault), "schema_name": "nexus", "only_fresh": True},
            )
            assert r_create.status_code == 200
            assert r_create.json()["created"] == 1

            ext_md.write_text(
                "---\nid: doc.caching\ntitle: Caching v2\nreview: fresh\n---\n\nBody v2.\n",
                encoding="utf-8",
            )
            r_update = client.post(
                "/api/schema-sync/import",
                json={"source_dir": str(nexus_vault), "schema_name": "nexus", "only_fresh": True},
            )
            assert r_update.status_code == 200
            assert r_update.json()["updated"] == 1

            db = SessionLocal()
            try:
                ext_note = db.query(DBNote).filter(DBNote.source_doc_id == "doc.caching").first()
                assert ext_note is not None
                assert ext_note.source_id == src_id
                assert ext_note.title == "Caching v2"
                assert "Body v2." in ext_note.content
            finally:
                db.close()

            # Legitimate re-import directly from LIBRARY_DIR succeeds for mentorion.* notes
            lib_note = client.post(
                "/api/library/notes",
                json={"title": "Local Study Note", "content": "Initial", "tags": ["cs"]},
            ).json()
            Path(lib_note["file_path"]).write_text(
                f"---\nid: {lib_note['source_doc_id']}\ntitle: Local Study Note\ntags: [cs]\n---\n\nUpdated locally.\n",
                encoding="utf-8",
            )
            r_lib = client.post(
                "/api/schema-sync/import",
                json={"source_dir": str(lib_dir), "schema_name": "plain-markdown", "only_fresh": False},
            )
            assert r_lib.status_code == 200
            assert r_lib.json()["updated"] == 1
    finally:
        app.dependency_overrides.clear()


def test_external_review_endpoints_ignore_mentorion_native_notes(monkeypatch):
    client, SessionLocal = _make_test_client()
    try:
        user_id = _ensure_local_user(SessionLocal)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lib_dir = root / "library"
            lib_dir.mkdir(parents=True)
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))

            native_resp = client.post(
                "/api/library/notes",
                json={"title": "Native Isolated Note", "content": "Body", "tags": ["cs"]},
            )
            assert native_resp.status_code == 201
            native_data = native_resp.json()

            # Legacy note.* sitting inside LIBRARY_DIR + one external Nexus note
            legacy_md = lib_dir / "legacy.md"
            legacy_md.write_text("---\nid: note.legacy\ntitle: Legacy Native\n---\n\nBody\n", encoding="utf-8")

            db = SessionLocal()
            try:
                legacy_note = DBNote(
                    user_id=user_id,
                    source_doc_id="note.legacy",
                    file_path=str(legacy_md.resolve()),
                    title="Legacy Native",
                    content="Body",
                    tags=["cs"],
                    type="new",
                    pattern="C",
                    created_at="2026-12-01T00:00:00",
                    first_date="2026-12-01",
                )
                ext_note = DBNote(
                    user_id=user_id,
                    source_doc_id="doc.nexus_real",
                    file_path=str((root / "Nexus-Vault" / "wiki" / "CS" / "real" / "index.md").resolve()),
                    title="Nexus Real",
                    content="Body",
                    tags=["cs"],
                    type="new",
                    pattern="C",
                    created_at="2026-12-01T00:00:00",
                    first_date="2026-12-01",
                )
                db.add_all([legacy_note, ext_note])
                db.flush()
                db.add(
                    DBTask(
                        note_id=native_data["id"],
                        type="revision",
                        scheduled_date="2026-12-15",
                        revision_number=1,
                        is_completed=0,
                    )
                )
                db.add(
                    DBTask(
                        note_id=legacy_note.id,
                        type="revision",
                        scheduled_date="2026-12-15",
                        revision_number=1,
                        is_completed=0,
                    )
                )
                db.commit()
            finally:
                db.close()

            tracked = client.get("/api/review/tracked-sources").json()
            tracked_ids = {item["source_doc_id"] for item in tracked}
            assert "doc.nexus_real" in tracked_ids
            assert native_data["source_doc_id"] not in tracked_ids
            assert "note.legacy" not in tracked_ids

            rec_native = client.post(
                "/api/review/record-by-source",
                json={
                    "source_doc_id": native_data["source_doc_id"],
                    "file_path": native_data["file_path"],
                    "mode": "sm2",
                    "rating": 5,
                },
            )
            assert rec_native.status_code == 200
            assert rec_native.json()["scheduled"] is False
            assert rec_native.json()["note_id"] is None

            rec_legacy = client.post(
                "/api/review/record-by-source",
                json={"source_doc_id": "note.legacy", "mode": "sm2", "rating": 5},
            )
            assert rec_legacy.status_code == 200
            assert rec_legacy.json()["scheduled"] is False
            assert rec_legacy.json()["note_id"] is None

            mark_native = client.post(
                "/api/schema-sync/mark-reviewed",
                json={"source_doc_id": native_data["source_doc_id"], "grade": 5},
            )
            assert mark_native.status_code == 200
            assert mark_native.json()["synced"] is False
            assert mark_native.json()["reason"] == "note_not_registered"
    finally:
        app.dependency_overrides.clear()


def test_get_notes_reports_is_editable_accurately(monkeypatch):
    client, SessionLocal = _make_test_client()
    try:
        user_id = _ensure_local_user(SessionLocal)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lib_dir = root / "library"
            lib_dir.mkdir(parents=True)
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))

            created = client.post(
                "/api/library/notes",
                json={"title": "Native Editable", "content": "Body", "tags": ["cs"]},
            ).json()

            legacy_md = lib_dir / "legacy_edit.md"
            legacy_md.write_text("---\nid: note.legacy_edit\ntitle: Legacy Edit\n---\n\nBody\n", encoding="utf-8")

            nexus_vault = root / "Nexus-Vault"
            bundle = nexus_vault / "wiki" / "CS" / "ext"
            bundle.mkdir(parents=True)
            ext_md = bundle / "index.md"
            ext_md.write_text("---\nid: doc.ext_ro\ntitle: External RO\nreview: fresh\n---\n\nExt body\n", encoding="utf-8")

            db = SessionLocal()
            try:
                db.add_all([
                    DBNote(
                        user_id=user_id,
                        source_doc_id="note.legacy_edit",
                        file_path=str(legacy_md.resolve()),
                        title="Legacy Edit",
                        content="Body",
                        tags=["cs"],
                        type="new",
                        pattern="C",
                        created_at="2026-12-01T00:00:00",
                        first_date="2026-12-01",
                    ),
                    DBNote(
                        user_id=user_id,
                        source_doc_id=None,
                        file_path=None,
                        title="DB Only Note",
                        content="Body",
                        tags=["cs"],
                        type="new",
                        pattern="C",
                        created_at="2026-12-01T00:00:00",
                        first_date="2026-12-01",
                    ),
                    DBNote(
                        user_id=user_id,
                        source_doc_id="doc.stub_ro",
                        file_path=None,
                        title="External Stub RO",
                        content="Body",
                        tags=["cs"],
                        type="new",
                        pattern="C",
                        created_at="2026-12-01T00:00:00",
                        first_date="2026-12-01",
                    ),
                ])
                db.commit()
            finally:
                db.close()

            client.post(
                "/api/schema-sync/import",
                json={"source_dir": str(nexus_vault), "schema_name": "nexus", "only_fresh": True},
            )

            notes_by_title = {n["title"]: n for n in client.get("/api/notes").json()}
            assert notes_by_title[created["title"]]["is_editable"] is True
            assert notes_by_title["Legacy Edit"]["is_editable"] is True
            assert notes_by_title["DB Only Note"]["is_editable"] is True
            assert notes_by_title["External RO"]["is_editable"] is False
            assert notes_by_title["External Stub RO"]["is_editable"] is False
    finally:
        app.dependency_overrides.clear()


def test_patch_library_note_updates_db_and_markdown_preserving_metadata(monkeypatch):
    client, SessionLocal = _make_test_client()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            lib_dir = Path(tmp) / "library"
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))

            created = client.post(
                "/api/library/notes",
                json={"title": "Original Title", "content": "Original content", "tags": ["ai"]},
            ).json()

            db = SessionLocal()
            try:
                db_note = db.query(DBNote).filter(DBNote.id == created["id"]).first()
                db_note.ease_factor = 2.75
                db_note.interval_days = 12
                db_note.repetitions = 3
                db.add(
                    DBQuestion(
                        id="q_keep_1", type="true_false", prompt="Keep?", source="manual",
                        payload={"answer": True}, created_at="2026-12-16", updated_at="2026-12-16",
                    )
                )
                db.add(DBNoteQuestion(note_id=db_note.id, question_id="q_keep_1", position=0))
                db.commit()
            finally:
                db.close()

            res = client.patch(
                f"/api/library/notes/{created['id']}",
                json={
                    "title": "Updated Title",
                    "tags": ["agents"],
                    "content": "# Updated\n\nFact -> Invariant -> Method",
                },
            )
            assert res.status_code == 200
            body = res.json()
            assert body["title"] == "Updated Title"
            assert body["tags"] == ["agents"]
            assert body["is_editable"] is True
            assert body["source_doc_id"] == created["source_doc_id"]

            md_text = Path(created["file_path"]).read_text(encoding="utf-8")
            fm, md_body = parse_simple_yaml_frontmatter(md_text)
            assert fm["id"] == created["source_doc_id"]
            assert fm["title"] == "Updated Title"
            assert fm["tags"] == ["agents"]
            assert "created" in fm
            assert "updated" in fm
            assert "Fact -> Invariant -> Method" in md_body

            db = SessionLocal()
            try:
                refreshed = db.query(DBNote).filter(DBNote.id == created["id"]).first()
                assert refreshed.title == "Updated Title"
                assert refreshed.ease_factor == 2.75
                assert refreshed.interval_days == 12
                assert refreshed.repetitions == 3
                assert refreshed.question_ids == ["q_keep_1"]
            finally:
                db.close()
    finally:
        app.dependency_overrides.clear()


def test_patch_library_note_rejects_external_vault_note_with_403(monkeypatch):
    client, SessionLocal = _make_test_client()
    try:
        _ensure_local_user(SessionLocal)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lib_dir = root / "library"
            lib_dir.mkdir(parents=True)
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(lib_dir))

            nexus_vault = root / "Nexus-Vault"
            bundle = nexus_vault / "wiki" / "CS" / "immutable"
            bundle.mkdir(parents=True)
            ext_md = bundle / "index.md"
            original_raw = "---\nid: doc.immutable\ntitle: Nexus Immutable\nreview: fresh\n---\n\nOriginal external content.\n"
            ext_md.write_text(original_raw, encoding="utf-8")

            client.post(
                "/api/schema-sync/import",
                json={"source_dir": str(nexus_vault), "schema_name": "nexus", "only_fresh": True},
            )

            ext_note = next(n for n in client.get("/api/notes").json() if n["source_doc_id"] == "doc.immutable")
            assert ext_note["is_editable"] is False

            res = client.patch(
                f"/api/library/notes/{ext_note['id']}",
                json={"title": "Hacked Title", "content": "Hacked body"},
            )
            assert res.status_code == 403
            assert "read-only" in res.json()["detail"].lower()
            assert ext_md.read_text(encoding="utf-8") == original_raw
    finally:
        app.dependency_overrides.clear()


def test_patch_library_note_validation_and_not_found(monkeypatch):
    client, _SessionLocal = _make_test_client()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            monkeypatch.setattr(settings, "LIBRARY_DIR", str(Path(tmp) / "library"))
            created = client.post(
                "/api/library/notes",
                json={"title": "Valid Title", "content": "Body", "tags": ["cs"]},
            ).json()

            res_empty = client.patch(
                f"/api/library/notes/{created['id']}",
                json={"title": "   "},
            )
            assert res_empty.status_code == 400

            res_404 = client.patch(
                "/api/library/notes/999999",
                json={"title": "Missing"},
            )
            assert res_404.status_code == 404
    finally:
        app.dependency_overrides.clear()
