"""Question Bank: note-independent list / edit / delete / batch endpoints (SQLite-backed)."""

import json

from backend.app.db.models import Note as DBNote, QuestionMastery as DBQuestionMastery
from backend.app.domain import question_bank as qb_domain
from backend.app.main import app
from backend.app.tests.test_task_scheduling import _make_test_client


def _setup():
    return _make_test_client()


def _note(client, title, tags):
    res = client.post(
        "/api/notes",
        json={"title": title, "type": "new", "tags": tags, "first_date": "2026-12-16"},
    )
    assert res.status_code == 201
    return res.json()["id"]


def _question(client, prompt, note_ids=(), tags=None, qtype="true_false", **extra):
    body = {"note_ids": list(note_ids), "type": qtype, "prompt": prompt, "difficulty": 3, **extra}
    if qtype == "true_false" and "answer" not in extra:
        body["answer"] = True
    if tags:
        body["tags"] = tags
    res = client.post("/api/questions/manual", json=body)
    assert res.status_code == 201, res.text
    return res.json()["question"]["id"]


def test_list_filters_facets_and_tags():
    client, _ = _setup()
    try:
        rl = _note(client, "Policy Gradient", ["rl", "ai"])
        ml = _note(client, "Clustering", ["ml"])
        q_rl = _question(client, "What does REINFORCE estimate?", [rl])
        q_both = _question(client, "Is exploration needed in both settings?", [rl, ml])
        q_free = _question(client, "Is SQLite transactional?", tags=["systems"])
        q_bare = _question(
            client,
            "Pick the prime number",
            qtype="mcq",
            options=["4", "7"],
            answer="7",
        )

        body = client.get("/api/questions").json()
        assert body["total"] == 4 and body["count"] == 4
        # Newest first by default
        assert [e["question"]["id"] for e in body["items"]] == [q_bare, q_free, q_both, q_rl]
        # Linked questions show the owner note's tags
        shown = {e["question"]["id"]: e["question"]["tags"] for e in body["items"]}
        assert shown == {q_rl: ["rl", "ai"], q_both: ["rl", "ai"], q_free: ["systems"], q_bare: []}
        facets = body["facets"]
        assert {f["value"]: f["count"] for f in facets["tags"]} == {
            "rl": 2,
            "ai": 2,
            "systems": 1,
            "__untagged__": 1,
        }
        assert {f["id"]: f["count"] for f in facets["notes"]} == {rl: 2, ml: 1}
        assert facets["unlinked_count"] == 2

        def ids(**params):
            res = client.get("/api/questions", params=params)
            assert res.status_code == 200, res.text
            return {e["question"]["id"] for e in res.json()["items"]}

        assert ids(link="unlinked") == {q_free, q_bare}
        assert ids(link="linked") == {q_rl, q_both}
        assert ids(note_id=ml) == {q_both}
        assert ids(tag=["systems", "__untagged__"]) == {q_free, q_bare}
        assert ids(tag="ai") == {q_rl, q_both}
        assert ids(type="mcq") == {q_bare}
        assert ids(q="reinforce") == {q_rl}
        assert ids(q="7") == {q_bare}  # option text is searchable
        assert ids(q=q_bare) == {q_bare}  # a copied ID finds its question
        assert ids(q=q_bare[:-1]) == set()  # only the full ID counts
        assert ids(mastery="unseen") == {q_rl, q_both, q_free, q_bare}

        client.post("/api/questions/attempt", json={"question_id": q_free, "is_correct": True})
        assert ids(mastery="unseen") == {q_rl, q_both, q_bare}
        assert ids(mastery="weak") == {q_free}
        assert client.get("/api/questions", params={"link": "bogus"}).status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_notes_list_question_ids_come_from_links():
    """Regression: the list read the unused `notes.question_ids` column and hid linked questions."""
    client, SessionLocal = _setup()
    try:
        n1 = _note(client, "Policy Gradient", ["rl"])
        n2 = _note(client, "Clustering", ["ml"])
        empty = _note(client, "No questions", ["ml"])
        first = _question(client, "First?", [n1])
        shared = _question(client, "Shared?", [n2, n1])
        _question(client, "Unlinked?")

        def listed():
            return {n["id"]: n["question_ids"] for n in client.get("/api/notes").json()}

        assert listed() == {n1: [first, shared], n2: [shared], empty: []}
        with SessionLocal() as db:
            assert {n.id: n.question_ids for n in db.query(DBNote).all()} == listed()

        client.post("/api/questions/batch/delete", json={"question_ids": [shared]})
        assert listed() == {n1: [first], n2: [], empty: []}
    finally:
        app.dependency_overrides.clear()


def test_edit_and_delete_unlinked_question():
    client, SessionLocal = _setup()
    try:
        qid = _question(client, "Old prompt?", tags=["systems"])
        client.post("/api/questions/attempt", json={"question_id": qid, "is_correct": True})

        res = client.put(
            f"/api/questions/{qid}",
            json={
                "type": "mcq",
                "prompt": "New prompt with options",
                "options": ["A", "B", "C"],
                "answer": "B",
                "explanation": "Because B.",
            },
        )
        assert res.status_code == 200, res.text
        q = res.json()["question"]
        assert q["id"] == qid
        assert q["type"] == "mcq" and q["answer"] == "B"
        assert q["tags"] == ["systems"]  # kept when not provided
        assert q["source"] == "manual"  # source is preserved
        assert q["note_ids"] == []

        got = client.get(f"/api/questions/{qid}").json()["question"]
        assert got["prompt"] == "New prompt with options"

        bad = client.put(f"/api/questions/{qid}", json={"type": "mcq", "prompt": "x", "options": ["A", "B"], "answer": "Z"})
        assert bad.status_code == 422
        assert client.put("/api/questions/missing", json={"type": "true_false", "prompt": "x", "answer": True}).status_code == 404

        assert client.delete(f"/api/questions/{qid}").status_code == 200
        assert client.delete(f"/api/questions/{qid}").status_code == 404
        assert client.get(f"/api/questions/{qid}").status_code == 404
        db = SessionLocal()
        try:
            assert db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id == qid).count() == 0
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_edit_linked_question_keeps_links():
    client, _ = _setup()
    try:
        n1 = _note(client, "A", ["cat-a"])
        n2 = _note(client, "B", ["cat-b"])
        qid = _question(client, "Linked prompt?", [n1, n2])
        res = client.put(
            f"/api/questions/{qid}",
            json={"type": "true_false", "prompt": "Edited linked prompt?", "answer": False, "tags": ["moved"]},
        )
        assert res.status_code == 200
        q = res.json()["question"]
        assert q["note_ids"] == [n1, n2] and q["owner_note_id"] == n1
        assert q["tags"] == ["cat-a"]  # the owner note decides, not the payload
        assert client.get(f"/api/notes/{n2}/questions").json()["questions"][0]["prompt"] == "Edited linked prompt?"
    finally:
        app.dependency_overrides.clear()


def test_batch_update_tags_and_links():
    client, SessionLocal = _setup()
    try:
        n1 = _note(client, "One", ["cat-one"])
        n2 = _note(client, "Two", ["cat-two"])
        a = _question(client, "Alpha question?")
        b = _question(client, "Beta question?", [n1])
        client.post("/api/questions/attempt", json={"question_id": a, "is_correct": True})

        # Tags only: the linked question is skipped
        res = client.post("/api/questions/batch/update", json={"question_ids": [a, b], "tags": ["bulk"]})
        assert res.status_code == 200 and res.json()["updated_count"] == 2
        assert res.json()["tags_skipped_count"] == 1
        assert client.get(f"/api/questions/{a}").json()["question"]["tags"] == ["bulk"]
        assert client.get(f"/api/questions/{b}").json()["question"]["tags"] == ["cat-one"]

        # Add n2 to both -> a gets [n2], b gets [n1, n2]; mastery follows the new owner
        res = client.post(
            "/api/questions/batch/update",
            json={"question_ids": [a, b], "note_ids": [n2], "link_mode": "add"},
        )
        assert res.json()["updated_count"] == 2
        assert client.get(f"/api/questions/{a}").json()["question"]["note_ids"] == [n2]
        assert client.get(f"/api/questions/{b}").json()["question"]["note_ids"] == [n1, n2]
        db = SessionLocal()
        try:
            m = db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id == a).first()
            assert m.note_id == n2
        finally:
            db.close()

        # Remove n1 -> b keeps only n2
        client.post("/api/questions/batch/update", json={"question_ids": [b], "note_ids": [n1], "link_mode": "remove"})
        assert client.get(f"/api/questions/{b}").json()["question"]["note_ids"] == [n2]

        # Set to [] -> both become unlinked with provenance kept
        client.post("/api/questions/batch/update", json={"question_ids": [a, b], "note_ids": [], "link_mode": "set"})
        unlinked = client.get("/api/questions", params={"link": "unlinked"}).json()
        assert unlinked["count"] == 2
        assert {e["question"]["former_note_title"] for e in unlinked["items"]} == {"Two"}

        # Validation
        assert client.post("/api/questions/batch/update", json={"question_ids": [a]}).status_code == 422
        assert (
            client.post("/api/questions/batch/update", json={"question_ids": [a], "note_ids": [999]}).status_code
            == 404
        )
        db = SessionLocal()
        try:
            assert qb_domain.verify_question_links(db) == []
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()


def test_batch_delete_and_practice_selected_pool():
    client, _ = _setup()
    try:
        n1 = _note(client, "Linked", "Cat")
        a = _question(client, "Linked one?", [n1])
        b = _question(client, "Free one?", tags=["free"])
        c = _question(client, "Free two?", tags=["free"])

        pool = client.post("/api/quiz/pool", json={"question_ids": [b, a]}).json()
        assert [q["id"] for q in pool["questions"]] == [b, a]
        by_id = {q["id"]: q for q in pool["questions"]}
        assert by_id[a]["owner_note_title"] == "Linked"
        assert by_id[b]["owner_note_id"] is None and by_id[b]["tags"] == ["free"]

        res = client.post("/api/questions/batch/delete", json={"question_ids": [a, c, "missing"]})
        assert res.json()["deleted_count"] == 2
        assert [e["question"]["id"] for e in client.get("/api/questions").json()["items"]] == [b]
        assert client.get(f"/api/notes/{n1}/questions").json()["questions"] == []
    finally:
        app.dependency_overrides.clear()


def test_export_whole_bank_as_json():
    client, _ = _setup()
    try:
        qid = _question(client, "Exported?", tags=["backup"])
        res = client.get("/api/questions/export", params={"format": "json"})
        assert res.status_code == 200
        assert "attachment" in res.headers["content-disposition"]
        data = json.loads(res.text)
        assert data["version"] == 2
        assert [q["id"] for q in data["questions"]] == [qid]
        assert client.get("/api/questions/export", params={"format": "csv"}).status_code == 200
    finally:
        app.dependency_overrides.clear()
