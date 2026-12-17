import json

from backend.app.db.models import (
    Note as DBNote,
    QuestionAttempt as DBQuestionAttempt,
    QuestionMastery as DBQuestionMastery,
)
from backend.app.domain import question_bank as qb_domain
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client


def _setup_api(tmp_path, monkeypatch):
    bank_path = tmp_path / "questions.json"
    monkeypatch.setattr(qb_domain, "LEGACY_QUESTION_BANK_PATH", bank_path)
    client, SessionLocal = _make_test_client()
    return client, SessionLocal, bank_path


def _create_note_with_question(client, title: str, source_doc_id: str | None = None):
    res = client.post(
        "/api/notes",
        json={"title": title, "type": "new", "category": "AI / RL", "first_date": "2026-12-14"},
    )
    assert res.status_code == 201
    note_id = res.json()["id"]
    if source_doc_id:
        pass
    q_res = client.post(
        "/api/questions/manual",
        json={
            "note_id": note_id,
            "type": "true_false",
            "difficulty": 3,
            "prompt": f"Prompt for {title}",
            "answer": True,
            "explanation": "Explained",
        },
    )
    assert q_res.status_code == 201
    qid = q_res.json()["question"]["id"]
    return note_id, qid


def test_delete_note_unlinks_questions_and_preserves_mastery_and_consistency(tmp_path, monkeypatch):
    client, SessionLocal, bank_path = _setup_api(tmp_path, monkeypatch)
    try:
        n1_id, q1_id = _create_note_with_question(client, "Old Policy Note")
        n2_id, q2_id = _create_note_with_question(client, "Old Value Note")

        # Record mastery & attempt on q1
        att = client.post(
            "/api/questions/attempt",
            json={"note_id": n1_id, "question_id": q1_id, "difficulty_stars": 3, "is_correct": True},
        )
        assert att.status_code == 200

        # Delete via both endpoints
        assert client.delete(f"/api/notes/{n1_id}").json()["unlinked_questions"] == 1
        assert client.delete(f"/api/library/notes/{n2_id}").json()["unlinked_questions"] == 1

        unlinked = client.get("/api/questions/unlinked").json()
        assert unlinked["count"] == 2
        by_id = {q["id"]: q for q in unlinked["questions"]}
        assert by_id[q1_id]["owner_note_id"] is None
        assert by_id[q1_id]["former_note_title"] == "Old Policy Note"
        assert by_id[q1_id]["mastery_score"] == 2  # first right answer: FSRS S 3.173 -> level 2
        assert by_id[q2_id]["former_note_title"] == "Old Value Note"

        db = SessionLocal()
        try:
            assert qb_domain.verify_question_links(db) == []
            m = db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id == q1_id).first()
            assert m is not None and m.note_id is None and m.mastery_score == 2
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_reassign_unlinked_questions_migrates_mastery_and_attempts(tmp_path, monkeypatch):
    client, SessionLocal, bank_path = _setup_api(tmp_path, monkeypatch)
    try:
        old_id, q_id = _create_note_with_question(client, "Merged Source")
        target_res = client.post(
            "/api/notes",
            json={"title": "Canonical Synthesis", "type": "new", "category": "AI / RL", "first_date": "2026-12-14"},
        )
        target_id = target_res.json()["id"]

        client.post(
            "/api/questions/attempt",
            json={"note_id": old_id, "question_id": q_id, "difficulty_stars": 3, "is_correct": True},
        )
        assert client.delete(f"/api/library/notes/{old_id}").status_code == 200

        reassign = client.post(
            "/api/questions/unlinked/reassign",
            json={"question_ids": [q_id], "target_note_id": target_id},
        )
        assert reassign.status_code == 200
        assert reassign.json()["reassigned_count"] == 1
        assert reassign.json()["total_for_note"] == 1

        assert client.get("/api/questions/unlinked").json()["count"] == 0
        target_qs = client.get(f"/api/notes/{target_id}/questions").json()["questions"]
        assert [q["id"] for q in target_qs] == [q_id]
        assert target_qs[0]["former_note_title"] is None

        db = SessionLocal()
        try:
            assert qb_domain.verify_question_links(db) == []
            m = db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id == q_id).first()
            a = db.query(DBQuestionAttempt).filter(DBQuestionAttempt.question_id == q_id).first()
            assert m is not None and m.note_id == target_id
            assert a is not None and a.note_id == target_id
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_delete_unlinked_questions_clears_bank_and_mastery(tmp_path, monkeypatch):
    client, SessionLocal, bank_path = _setup_api(tmp_path, monkeypatch)
    try:
        n_id, q_id = _create_note_with_question(client, "Obsolete Note")
        client.post(
            "/api/questions/attempt",
            json={"note_id": n_id, "question_id": q_id, "difficulty_stars": 2, "is_correct": True},
        )
        assert client.delete(f"/api/library/notes/{n_id}").status_code == 200

        del_res = client.post("/api/questions/unlinked/delete", json={"question_ids": [q_id]})
        assert del_res.status_code == 200
        assert del_res.json()["deleted_count"] == 1
        assert client.get("/api/questions/unlinked").json()["count"] == 0

        db = SessionLocal()
        try:
            assert qb_domain.load_question_bank(db) == []
            assert db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id == q_id).count() == 0
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_legacy_json_import_turns_dangling_owner_into_unlinked(tmp_path, monkeypatch):
    client, SessionLocal, bank_path = _setup_api(tmp_path, monkeypatch)
    try:
        bank_path.write_text(
            json.dumps(
                {
                    "version": 1,
                    "questions": [
                        {
                            "id": "q_999_orphan",
                            "owner_note_id": 999,
                            "source_doc_id": "doc.deleted_long_ago",
                            "difficulty": 3,
                            "prompt": "Orphaned question?",
                            "source": "manual",
                            "type": "true_false",
                            "answer": True,
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )

        db = SessionLocal()
        try:
            assert qb_domain.import_legacy_question_bank(db, bank_path) == 1
            # Idempotent: the JSON file is renamed and the table is no longer empty.
            assert qb_domain.import_legacy_question_bank(db, bank_path) == 0
        finally:
            db.close()
        assert not bank_path.exists()
        assert (tmp_path / "questions.json.migrated").exists()

        res = client.get("/api/questions/unlinked").json()
        assert res["count"] == 1
        q = res["questions"][0]
        assert q["id"] == "q_999_orphan"
        assert q["owner_note_id"] is None
        assert q["source_doc_id"] is None
        assert q["former_source_doc_id"] == "doc.deleted_long_ago"

        db = SessionLocal()
        try:
            assert qb_domain.verify_question_links(db) == []
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_unlink_single_question_from_note(tmp_path, monkeypatch):
    client, SessionLocal, bank_path = _setup_api(tmp_path, monkeypatch)
    try:
        n_id, q_id = _create_note_with_question(client, "Split Candidate")
        res = client.post(f"/api/notes/{n_id}/questions/{q_id}/unlink")
        assert res.status_code == 200
        assert res.json()["unlinked_id"] == q_id
        assert res.json()["total_for_note"] == 0

        assert client.get(f"/api/notes/{n_id}/questions").json()["questions"] == []
        unlinked = client.get("/api/questions/unlinked").json()
        assert unlinked["count"] == 1
        assert unlinked["questions"][0]["former_note_title"] == "Split Candidate"

        db = SessionLocal()
        try:
            note = db.get(DBNote, n_id)
            assert note.question_ids == []
            assert qb_domain.verify_question_links(db) == []
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_first_class_standalone_and_multi_note_question_lifecycle(tmp_path, monkeypatch):
    client, SessionLocal, bank_path = _setup_api(tmp_path, monkeypatch)
    try:
        n1_res = client.post(
            "/api/notes",
            json={"title": "Policy Gradient", "type": "new", "category": "AI / RL", "first_date": "2026-12-15"},
        )
        n2_res = client.post(
            "/api/notes",
            json={"title": "Game Theory", "type": "new", "category": "AI / Math", "first_date": "2026-12-15"},
        )
        n1_id = n1_res.json()["id"]
        n2_id = n2_res.json()["id"]

        # 1. Create a standalone question (0 linked notes) with fallback category
        standalone_res = client.post(
            "/api/questions/manual",
            json={
                "note_ids": [],
                "category": "Systems",
                "type": "true_false",
                "difficulty": 3,
                "prompt": "Standalone systems question?",
                "answer": True,
                "explanation": "Standalone explanation",
            },
        )
        assert standalone_res.status_code == 201
        sq = standalone_res.json()["question"]
        sq_id = sq["id"]
        assert sq["note_ids"] == []
        assert sq["owner_note_id"] is None
        assert sq["category"] == "Systems"

        # Standalone question can be practiced via /api/quiz/pool(include_unlinked=True) and /api/questions/attempt
        pool_unlinked = client.post(
            "/api/quiz/pool",
            json={"note_ids": [], "include_unlinked": True},
        )
        assert pool_unlinked.status_code == 200
        pool_data = pool_unlinked.json()
        assert pool_data["total"] == 1
        assert pool_data["questions"][0]["id"] == sq_id
        assert pool_data["questions"][0]["owner_note_id"] is None
        assert pool_data["questions"][0]["owner_note_category"] == "Systems"

        att = client.post(
            "/api/questions/attempt",
            json={"note_id": None, "question_id": sq_id, "difficulty_stars": 3, "is_correct": True},
        )
        assert att.status_code == 200
        assert att.json()["mastery_score"] == 2

        # 2. Link the standalone question to both n1 and n2 via PUT /api/questions/{id}/links
        link_res = client.put(
            f"/api/questions/{sq_id}/links",
            json={"note_ids": [n1_id, n2_id]},
        )
        assert link_res.status_code == 200
        linked_q = link_res.json()["question"]
        assert linked_q["note_ids"] == [n1_id, n2_id]
        assert linked_q["owner_note_id"] == n1_id

        # Visible in both notes' question banks and deduplicated in /api/quiz/pool
        assert len(client.get(f"/api/notes/{n1_id}/questions").json()["questions"]) == 1
        assert len(client.get(f"/api/notes/{n2_id}/questions").json()["questions"]) == 1
        pool_both = client.post(
            "/api/quiz/pool",
            json={"note_ids": [n1_id, n2_id], "include_unlinked": False},
        ).json()
        assert pool_both["total"] == 1
        assert pool_both["questions"][0]["linked_note_titles"] == ["Policy Gradient", "Game Theory"]

        db = SessionLocal()
        try:
            assert qb_domain.verify_question_links(db) == []
        finally:
            db.close()

        # 3. Unlink from n1 only -> remains linked to n2, not in unlinked pool
        unlink_n1 = client.post(f"/api/notes/{n1_id}/questions/{sq_id}/unlink")
        assert unlink_n1.status_code == 200
        assert client.get(f"/api/notes/{n1_id}/questions").json()["questions"] == []
        n2_qs = client.get(f"/api/notes/{n2_id}/questions").json()["questions"]
        assert len(n2_qs) == 1
        assert n2_qs[0]["note_ids"] == [n2_id]
        assert n2_qs[0]["owner_note_id"] == n2_id
        assert client.get("/api/questions/unlinked").json()["count"] == 0

        # 4. Delete n2 -> last link removed, falls back to unlinked pool preserving mastery & category
        del_n2 = client.delete(f"/api/notes/{n2_id}")
        assert del_n2.status_code == 200
        assert del_n2.json()["unlinked_questions"] == 1
        unlinked = client.get("/api/questions/unlinked").json()
        assert unlinked["count"] == 1
        assert unlinked["questions"][0]["id"] == sq_id
        assert unlinked["questions"][0]["category"] == "Systems"
        assert unlinked["questions"][0]["mastery_score"] == 2
        assert unlinked["questions"][0]["former_note_title"] == "Game Theory"

        db = SessionLocal()
        try:
            assert qb_domain.verify_question_links(db) == []
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()
