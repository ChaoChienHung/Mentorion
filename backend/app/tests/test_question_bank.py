import json
import tempfile
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.api.v1.dependencies import limiter
from backend.app.db.base import Base
from backend.app.db.dependency import get_db
from backend.app.db.models import Note as DBNote, User as DBUser
from backend.app.domain import question_bank as qb_domain
from backend.app.domain.question_bank import (
    append_questions_for_note,
    delete_question_for_note,
    get_questions_for_note,
    update_question_for_note,
    import_legacy_question_bank,
    verify_question_links,
)
from backend.app.domain import fsrs
from backend.app.main import app
from backend.app.domain.quiz_engine import grade_essay_via_function_calling
from backend.app.schemas.quiz import MCQQuestion, ShortEssayQuestion


def _make_memory_db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine)
    return SessionLocal()


def _create_note(db, title="Clustering Foundations", source_doc_id="doc.clustering"):
    note = DBNote(
        user_id=1,
        source_doc_id=source_doc_id,
        file_path="wiki/AI/clustering/index.md",
        title=title,
        content="Clustering groups unlabeled points by similarity.",
        category="AI / ML",
        type="new",
        pattern="C",
        created_at="2026-11-26T00:00:00Z",
        first_date="2026-11-26",
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    return note


def test_bidirectional_question_ownership_and_deduplication():
    db = _make_memory_db()
    note = _create_note(db)
    with tempfile.TemporaryDirectory() as tmp:
        bank_path = Path(tmp) / "questions.json"
        q1 = MCQQuestion(
            prompt="Which learning paradigm does clustering belong to?",
            options=["Supervised", "Unsupervised"],
            answer="Unsupervised",
            source="llm",
        )
        q2 = ShortEssayQuestion(
            prompt="Explain why distance metrics matter in k-means clustering.",
            reference_points=["assign points to nearest centroid", "scale sensitivity"],
            source="llm",
        )
        dup_q1 = MCQQuestion(
            prompt="Which learning paradigm does clustering belong to",
            options=["Supervised", "Unsupervised"],
            answer="Unsupervised",
            source="llm",
        )

        added, skipped = append_questions_for_note(db, note, [q1, q2, dup_q1])
        assert len(added) == 2
        assert skipped == 1
        assert len(note.question_ids) == 2

        # Verify bidirectional consistency: note.question_ids <-> questions.json.owner_note_id
        errors = verify_question_links(db)
        assert errors == []


def test_legacy_import_unions_note_ids_legacy_mirror_and_source_doc_fallback(tmp_path):
    db = _make_memory_db()
    note = _create_note(db)
    other = _create_note(db, title="Other", source_doc_id="doc.other")
    other.legacy_question_ids = ["q_mirror_only"]
    db.add(other)
    db.commit()

    bank_path = tmp_path / "questions.json"
    bank_path.write_text(
        json.dumps(
            {
                "version": 1,
                "questions": [
                    {"id": "q_owned", "owner_note_id": note.id, "type": "true_false", "prompt": "Owned?", "answer": True},
                    {"id": "q_mirror_only", "type": "true_false", "prompt": "Mirror only?", "answer": False},
                    {"id": "q_by_doc", "source_doc_id": "doc.clustering", "type": "true_false", "prompt": "By doc?", "answer": True},
                    {"id": "q_free", "category": "Systems", "type": "true_false", "prompt": "Free?", "answer": True},
                ],
            }
        ),
        encoding="utf-8",
    )

    assert import_legacy_question_bank(db, bank_path) == 4
    assert [q.id for q in get_questions_for_note(db, note)] == ["q_owned", "q_by_doc"]
    assert note.question_ids == ["q_owned", "q_by_doc"]
    assert other.question_ids == ["q_mirror_only"]
    assert qb_domain.get_question(db, "q_free").note_ids == []
    assert verify_question_links(db) == []
    assert not bank_path.exists()


def test_grade_essay_via_function_calling_mock():
    class FakeModels:
        def generate_content(self, model, contents, config):
            return SimpleNamespace(
                function_calls=[
                    SimpleNamespace(
                        name="grade_essay_answer",
                        args={
                            "score": 4,
                            "correct_points": ["Correctly explained centroid assignment."],
                            "corrections": ["Did not mention feature scaling sensitivity."],
                            "suggestions": ["Add a brief example of standardization before k-means."],
                            "summary_feedback": "Solid core understanding; add feature scaling next time.",
                        },
                    )
                ]
            )

    fake_client = SimpleNamespace(models=FakeModels())
    res = grade_essay_via_function_calling(
        title="Clustering",
        content="K-means assigns points to nearest centroids and is sensitive to feature scaling.",
        prompt="Why do distance metrics matter in k-means?",
        user_answer="Because k-means computes distance to assign each point to the nearest centroid.",
        reference_points=["centroid assignment", "feature scaling"],
        client=fake_client,
    )
    assert res.score == 4
    assert res.is_correct is True
    assert len(res.correct_points) == 1
    assert len(res.corrections) == 1
    assert len(res.suggestions) == 1


def test_update_and_delete_question_preserves_bidirectional_consistency():
    db = _make_memory_db()
    note = _create_note(db)
    with tempfile.TemporaryDirectory() as tmp:
        bank_path = Path(tmp) / "questions.json"
        q1 = MCQQuestion(
            prompt="Which algorithm partitions data into k clusters?",
            options=["K-means", "PCA", "Naive Bayes"],
            answer="K-means",
            difficulty=2,
            source="manual",
        )
        added, _ = append_questions_for_note(db, note, [q1])
        assert len(added) == 1
        qid = added[0].id
        assert qid

        updated_spec = MCQQuestion(
            prompt="Which unsupervised algorithm partitions points into k clusters by centroid?",
            options=["K-means", "PCA", "SVM"],
            answer="K-means",
            difficulty=3,
            explanation="K-means iteratively minimizes within-cluster variance.",
            source="llm",  # update_question_for_note must preserve original source='manual'
        )
        updated = update_question_for_note(db, note, qid, updated_spec)
        assert updated is not None
        assert updated.id == qid
        assert updated.source == "manual"
        assert updated.difficulty == 3
        assert updated.options == ["K-means", "PCA", "SVM"]
        assert verify_question_links(db) == []

        assert delete_question_for_note(db, note, qid) is True
        assert delete_question_for_note(db, note, qid) is False
        assert get_questions_for_note(db, note) == []
        assert verify_question_links(db) == []


def test_note_questions_crud_endpoints(tmp_path, monkeypatch):
    limiter.store.clear()
    monkeypatch.setattr(qb_domain, "LEGACY_QUESTION_BANK_PATH", tmp_path / "questions.json")

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)

    try:
        db = TestingSessionLocal()
        try:
            user = DBUser(
                username="local",
                email="local@mentorion.app",
                hashed_password="local",
                is_active=True,
                created_at="2026-12-08T00:00:00Z",
            )
            db.add(user)
            db.commit()
            note = _create_note(db)
            note_id = note.id
        finally:
            db.close()

        create_res = client.post(
            "/api/questions/manual",
            json={
                "note_id": note_id,
                "type": "mcq",
                "prompt": "Original MCQ prompt?",
                "options": ["Option A", "Option B"],
                "answer": "Option A",
                "difficulty": 2,
            },
        )
        assert create_res.status_code == 201
        qid = create_res.json()["question"]["id"]

        list_res = client.get(f"/api/notes/{note_id}/questions")
        assert list_res.status_code == 200
        assert len(list_res.json()["questions"]) == 1
        assert list_res.json()["questions"][0]["prompt"] == "Original MCQ prompt?"

        update_res = client.put(
            f"/api/notes/{note_id}/questions/{qid}",
            json={
                "type": "mcq",
                "prompt": "Updated MCQ prompt?",
                "options": ["Choice 1", "Choice 2", "Choice 3"],
                "answer": "Choice 2",
                "difficulty": 4,
                "explanation": "Choice 2 is correct.",
            },
        )
        assert update_res.status_code == 200
        updated_q = update_res.json()["question"]
        assert updated_q["id"] == qid
        assert updated_q["prompt"] == "Updated MCQ prompt?"
        assert updated_q["answer"] == "Choice 2"
        assert updated_q["difficulty"] == 4

        del_res = client.delete(f"/api/notes/{note_id}/questions/{qid}")
        assert del_res.status_code == 200
        assert del_res.json()["deleted_id"] == qid
        assert del_res.json()["total_for_note"] == 0

        del_again = client.delete(f"/api/notes/{note_id}/questions/{qid}")
        assert del_again.status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_fill_in_blank_accept_adds_alias_and_corrects_mastery(tmp_path, monkeypatch):
    from backend.app.db.models import QuestionAttempt as DBQuestionAttempt, QuestionMastery as DBQuestionMastery

    limiter.store.clear()
    monkeypatch.setattr(qb_domain, "LEGACY_QUESTION_BANK_PATH", tmp_path / "questions.json")

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)

    try:
        db = TestingSessionLocal()
        try:
            user = DBUser(
                username="local",
                email="local@mentorion.app",
                hashed_password="local",
                is_active=True,
                created_at="2026-12-08T00:00:00Z",
            )
            db.add(user)
            db.commit()
            note = _create_note(db)
            note_id = note.id
        finally:
            db.close()

        create_res = client.post(
            "/api/questions/manual",
            json={
                "note_id": note_id,
                "type": "fill_in_blank",
                "prompt": "Pick ___ and apply ___ correction.",
                "blanks": ["$A$", "log-Q"],
                "difficulty": 3,
            },
        )
        assert create_res.status_code == 201
        qid = create_res.json()["question"]["id"]

        # One right answer (grade 3), then a wrong one (grade 1) on the same day.
        right = client.post(
            "/api/questions/attempt",
            json={"note_id": note_id, "question_id": qid, "difficulty_stars": 3, "is_correct": True},
        )
        assert right.json()["mastery_score"] == 2
        wrong = client.post(
            "/api/questions/attempt",
            json={"note_id": note_id, "question_id": qid, "difficulty_stars": 3, "is_correct": False},
        )
        assert wrong.status_code == 200
        assert wrong.json()["attempts"] == 2

        # 「算我答對」: "A" already normalizes to "$A$" (not duplicated), "log Q" is appended as "|log Q";
        # the wrong attempt is re-graded as 記得 (3) from the state it started from.
        acc = client.post(f"/api/questions/{qid}/blanks/accept", json={"user_blanks": ["A", "log Q"]})
        assert acc.status_code == 200
        body = acc.json()
        assert body["added_aliases"] == ["log Q"]
        assert body["question"]["blanks"] == ["$A$", "log-Q|log Q"]
        expected = fsrs.next_memory(fsrs.init_memory(3), 0, 3)
        assert body["mastery"]["stability"] == expected.stability
        assert body["mastery"]["mastery_score"] == fsrs.mastery_level(expected)
        assert body["mastery"]["attempts"] == 2
        assert body["mastery"]["correct_count"] == 2

        # Accepting again changes nothing: the latest attempt already counts as right.
        again = client.post(f"/api/questions/{qid}/blanks/accept", json={"user_blanks": ["A", "log Q"]}).json()
        assert again["mastery"]["stability"] == expected.stability

        db = TestingSessionLocal()
        try:
            latest = (
                db.query(DBQuestionAttempt)
                .filter(DBQuestionAttempt.question_id == qid)
                .order_by(DBQuestionAttempt.id.desc())
                .first()
            )
            assert latest is not None and latest.is_correct is True
            m = db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id == qid).first()
            assert m is not None and m.stability == expected.stability
        finally:
            db.close()
    finally:
        app.dependency_overrides.clear()
