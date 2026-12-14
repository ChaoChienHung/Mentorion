from __future__ import annotations

import json
import re
import uuid
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

from pydantic import TypeAdapter
from sqlalchemy.orm import Session

from ..core.config import settings
from ..db.models import (
    Note as DBNote,
    QuestionAttempt as DBQuestionAttempt,
    QuestionMastery as DBQuestionMastery,
)
from ..schemas.quiz import QuizQuestionItem

DEFAULT_QUESTION_BANK_PATH = Path(settings.DATABASE) / "questions.json"
_QUESTION_LIST_ADAPTER = TypeAdapter(List[QuizQuestionItem])


def _normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\u4e00-\u9fff]+", " ", text.lower())).strip()


def _tokenize(text: str) -> set[str]:
    norm = _normalize_text(text)
    if not norm:
        return set()
    return set(norm.split(" "))


def is_duplicate_prompt(
    candidate_prompt: str,
    existing_prompts: Sequence[str],
    jaccard_threshold: float = 0.72,
) -> bool:
    cand_norm = _normalize_text(candidate_prompt)
    cand_tokens = _tokenize(candidate_prompt)
    if not cand_norm:
        return True

    for existing in existing_prompts:
        ex_norm = _normalize_text(existing)
        if cand_norm == ex_norm:
            return True
        ex_tokens = _tokenize(existing)
        if cand_tokens and ex_tokens:
            union = cand_tokens | ex_tokens
            inter = cand_tokens & ex_tokens
            if len(inter) / len(union) >= jaccard_threshold:
                return True
    return False


def load_question_bank(bank_path: Optional[Path] = None) -> List[QuizQuestionItem]:
    resolved_path = bank_path or DEFAULT_QUESTION_BANK_PATH
    if not resolved_path.is_file():
        return []
    raw = json.loads(resolved_path.read_text(encoding="utf-8"))
    items = raw.get("questions", []) if isinstance(raw, dict) else raw
    return _QUESTION_LIST_ADAPTER.validate_python(items)


def save_question_bank(
    questions: Sequence[QuizQuestionItem],
    bank_path: Optional[Path] = None,
) -> None:
    resolved_path = bank_path or DEFAULT_QUESTION_BANK_PATH
    resolved_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "version": 1,
        "questions": [q.model_dump() for q in questions],
    }
    resolved_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def _is_owned_by_note(q: QuizQuestionItem, note: DBNote) -> bool:
    return q.owner_note_id == note.id or bool(note.source_doc_id and q.source_doc_id == note.source_doc_id)


def get_questions_for_note(
    db: Session,
    note: DBNote,
    bank_path: Optional[Path] = None,
) -> List[QuizQuestionItem]:
    """
    Loads questions owned by `note` from Mentorion's centralized `questions.json`:
    1. Primary path: O(1) lookup via `note.question_ids`.
    2. Fallback & self-healing: filters `questions.json` by `owner_note_id == note.id`
       (or matching `source_doc_id`), reconciling `note.question_ids` if drifted.
    """
    all_questions = load_question_bank(bank_path)
    by_id: Dict[str, QuizQuestionItem] = {q.id: q for q in all_questions if q.id}

    stored_ids: List[str] = list(note.question_ids or [])
    matched_by_ids = [by_id[qid] for qid in stored_ids if qid in by_id]

    # Fallback: filter directly by ownership in centralized questions.json
    owned_in_bank = [q for q in all_questions if _is_owned_by_note(q, note)]

    # Reconcile if stored_ids is missing or drifted from bank ownership
    reconciled_ids = [q.id for q in owned_in_bank if q.id]
    if reconciled_ids != stored_ids:
        note.question_ids = reconciled_ids
        db.add(note)
        db.commit()
        return owned_in_bank

    return matched_by_ids


def append_questions_for_note(
    db: Session,
    note: DBNote,
    new_questions: Sequence[QuizQuestionItem],
    bank_path: Optional[Path] = None,
) -> Tuple[List[QuizQuestionItem], int]:
    """
    Deduplicates `new_questions` against existing questions for `note`,
    stamps ownership (`owner_note_id`, `source_doc_id`),
    appends to centralized `questions.json`, and updates `note.question_ids` bidirectionally.
    Returns (added_questions, skipped_duplicates_count).
    """
    all_questions = load_question_bank(bank_path)
    existing_for_note = [
        q for q in all_questions if q.owner_note_id == note.id
    ]
    existing_prompts = [q.prompt for q in existing_for_note]
    current_ids = list(note.question_ids or [])

    added: List[QuizQuestionItem] = []
    skipped = 0

    for q in new_questions:
        if is_duplicate_prompt(q.prompt, existing_prompts):
            skipped += 1
            continue

        qid = f"q_{note.id}_{uuid.uuid4().hex[:8]}"
        stamped = q.model_copy(
            update={
                "id": qid,
                "owner_note_id": note.id,
                "source_doc_id": note.source_doc_id,
            }
        )
        all_questions.append(stamped)
        existing_prompts.append(stamped.prompt)
        if qid not in current_ids:
            current_ids.append(qid)
        added.append(stamped)

    if added:
        save_question_bank(all_questions, bank_path)
        note.question_ids = current_ids
        db.add(note)
        db.commit()

    return added, skipped


def update_and_dedup_note_questions(
    db: Session,
    note: DBNote,
    bloom_tags: Dict[str, str],
    drop_ids: Sequence[str],
    bank_path: Optional[Path] = None,
) -> Tuple[int, List[str]]:
    """
    Applies Bloom's taxonomy `bloom_level` tags and drops duplicate question IDs owned by `note`,
    keeping `data/questions.json` and SQLite `note.question_ids` bidirectionally synced.
    """
    all_questions = load_question_bank(bank_path)
    drop_set = set(drop_ids)
    updated_count = 0
    actually_dropped: List[str] = []
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if q.owner_note_id == note.id and q.id in drop_set:
            actually_dropped.append(q.id)
            continue
        if q.owner_note_id == note.id and q.id and q.id in bloom_tags:
            lvl = bloom_tags[q.id]
            if lvl in ("recall", "understand", "apply", "analyze"):
                q = q.model_copy(update={"bloom_level": lvl})
                updated_count += 1
        next_questions.append(q)

    save_question_bank(next_questions, bank_path)
    note.question_ids = [
        q.id for q in next_questions if q.owner_note_id == note.id and q.id
    ]
    db.add(note)
    db.commit()
    return updated_count, actually_dropped


def update_question_for_note(
    db: Session,
    note: DBNote,
    question_id: str,
    updated_item: QuizQuestionItem,
    bank_path: Optional[Path] = None,
) -> Optional[QuizQuestionItem]:
    """Replaces an existing question owned by `note` in `questions.json` while preserving ID and ownership."""
    all_questions = load_question_bank(bank_path)
    replaced: Optional[QuizQuestionItem] = None
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if q.id == question_id and _is_owned_by_note(q, note):
            replaced = updated_item.model_copy(
                update={
                    "id": question_id,
                    "owner_note_id": note.id,
                    "source_doc_id": note.source_doc_id,
                    "source": q.source,
                }
            )
            next_questions.append(replaced)
        else:
            next_questions.append(q)

    if replaced is None:
        return None

    save_question_bank(next_questions, bank_path)
    current_ids = list(note.question_ids or [])
    if question_id not in current_ids:
        current_ids.append(question_id)
        note.question_ids = current_ids
        db.add(note)
        db.commit()
    return replaced


def delete_question_for_note(
    db: Session,
    note: DBNote,
    question_id: str,
    bank_path: Optional[Path] = None,
) -> bool:
    """Deletes an existing question owned by `note` from `questions.json` and syncs `note.question_ids`."""
    all_questions = load_question_bank(bank_path)
    removed = False
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if not removed and q.id == question_id and _is_owned_by_note(q, note):
            removed = True
            continue
        next_questions.append(q)

    if not removed:
        return False

    save_question_bank(next_questions, bank_path)
    note.question_ids = [qid for qid in (note.question_ids or []) if qid != question_id]
    db.add(note)
    db.commit()
    return True


def _unlink_item(
    q: QuizQuestionItem,
    former_title: Optional[str] = None,
    former_source_doc_id: Optional[str] = None,
) -> QuizQuestionItem:
    return q.model_copy(
        update={
            "owner_note_id": None,
            "source_doc_id": None,
            "former_note_title": former_title or q.former_note_title,
            "former_source_doc_id": former_source_doc_id or q.former_source_doc_id or q.source_doc_id,
        }
    )


def unlink_questions_for_note(
    db: Session,
    note: DBNote,
    bank_path: Optional[Path] = None,
) -> int:
    """Move all questions owned by `note` into the unlinked pool with provenance preserved."""
    all_questions = load_question_bank(bank_path)
    stored_ids = set(note.question_ids or [])
    unlinked_count = 0
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if _is_owned_by_note(q, note) or (q.id and q.id in stored_ids):
            next_questions.append(_unlink_item(q, note.title, note.source_doc_id))
            unlinked_count += 1
        else:
            next_questions.append(q)

    if unlinked_count > 0:
        save_question_bank(next_questions, bank_path)
    note.question_ids = []
    db.add(note)
    db.query(DBQuestionMastery).filter(DBQuestionMastery.note_id == note.id).update(
        {DBQuestionMastery.note_id: None}, synchronize_session=False
    )
    db.query(DBQuestionAttempt).filter(DBQuestionAttempt.note_id == note.id).update(
        {DBQuestionAttempt.note_id: None}, synchronize_session=False
    )
    return unlinked_count


def unlink_single_question_from_note(
    db: Session,
    note: DBNote,
    question_id: str,
    bank_path: Optional[Path] = None,
) -> bool:
    """Move one question owned by `note` into the unlinked pool and detach note mastery binding."""
    all_questions = load_question_bank(bank_path)
    unlinked = False
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if not unlinked and q.id == question_id and _is_owned_by_note(q, note):
            next_questions.append(_unlink_item(q, note.title, note.source_doc_id))
            unlinked = True
        else:
            next_questions.append(q)

    if not unlinked:
        return False

    save_question_bank(next_questions, bank_path)
    note.question_ids = [qid for qid in (note.question_ids or []) if qid != question_id]
    db.add(note)
    db.query(DBQuestionMastery).filter(
        DBQuestionMastery.note_id == note.id,
        DBQuestionMastery.question_id == question_id,
    ).update({DBQuestionMastery.note_id: None}, synchronize_session=False)
    db.commit()
    return True


def list_unlinked_questions(
    db: Session,
    bank_path: Optional[Path] = None,
) -> List[QuizQuestionItem]:
    """Return all unlinked questions, self-healing any dangling owner_note_id references."""
    all_questions = load_question_bank(bank_path)
    live_note_ids = {row[0] for row in db.query(DBNote.id).all()}

    changed = False
    healed_all: List[QuizQuestionItem] = []
    unlinked_items: List[QuizQuestionItem] = []

    for q in all_questions:
        if q.owner_note_id is not None and q.owner_note_id not in live_note_ids:
            q = _unlink_item(q)
            changed = True
        healed_all.append(q)
        if q.owner_note_id is None:
            unlinked_items.append(q)

    if changed:
        save_question_bank(healed_all, bank_path)
    return unlinked_items


def reassign_unlinked_questions(
    db: Session,
    target_note: DBNote,
    question_ids: Sequence[str],
    bank_path: Optional[Path] = None,
) -> Tuple[List[QuizQuestionItem], int]:
    """Bind unlinked (or dangling-orphan) questions to `target_note` and migrate mastery/attempt note_id."""
    all_questions = load_question_bank(bank_path)
    live_note_ids = {row[0] for row in db.query(DBNote.id).all()}
    target_set = {qid for qid in question_ids if qid}
    current_ids = list(target_note.question_ids or [])

    reassigned: List[QuizQuestionItem] = []
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        is_unlinked = q.owner_note_id is None or q.owner_note_id not in live_note_ids
        if q.id and q.id in target_set and is_unlinked:
            rebound = q.model_copy(
                update={
                    "owner_note_id": target_note.id,
                    "source_doc_id": target_note.source_doc_id,
                    "former_note_title": None,
                    "former_source_doc_id": None,
                }
            )
            next_questions.append(rebound)
            reassigned.append(rebound)
            if q.id not in current_ids:
                current_ids.append(q.id)
        else:
            next_questions.append(q)

    skipped = len(target_set) - len(reassigned)
    if reassigned:
        reassigned_ids = [q.id for q in reassigned if q.id]
        save_question_bank(next_questions, bank_path)
        target_note.question_ids = current_ids
        db.add(target_note)
        db.query(DBQuestionMastery).filter(
            DBQuestionMastery.question_id.in_(reassigned_ids)
        ).update({DBQuestionMastery.note_id: target_note.id}, synchronize_session=False)
        db.query(DBQuestionAttempt).filter(
            DBQuestionAttempt.question_id.in_(reassigned_ids)
        ).update({DBQuestionAttempt.note_id: target_note.id}, synchronize_session=False)
        db.commit()

    return reassigned, max(0, skipped)


def delete_unlinked_questions(
    db: Session,
    question_ids: Sequence[str],
    bank_path: Optional[Path] = None,
) -> int:
    """Permanently delete unlinked (or dangling-orphan) questions and clear their mastery state."""
    all_questions = load_question_bank(bank_path)
    live_note_ids = {row[0] for row in db.query(DBNote.id).all()}
    target_set = {qid for qid in question_ids if qid}

    deleted_ids: List[str] = []
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        is_unlinked = q.owner_note_id is None or q.owner_note_id not in live_note_ids
        if q.id and q.id in target_set and is_unlinked:
            deleted_ids.append(q.id)
            continue
        next_questions.append(q)

    if deleted_ids:
        save_question_bank(next_questions, bank_path)
        db.query(DBQuestionMastery).filter(
            DBQuestionMastery.question_id.in_(deleted_ids)
        ).delete(synchronize_session=False)
        db.commit()

    return len(deleted_ids)


def verify_bidirectional_consistency(
    db: Session,
    bank_path: Optional[Path] = None,
) -> List[str]:
    """
    Verifies bidirectional integrity between SQLite `notes.question_ids`
    and centralized `questions.json` (`owner_note_id`). Returns a list of errors (empty = valid).
    """
    errors: List[str] = []
    all_questions = load_question_bank(bank_path)
    by_id: Dict[str, QuizQuestionItem] = {q.id: q for q in all_questions if q.id}
    notes = db.query(DBNote).all()
    notes_by_id: Dict[int, DBNote] = {n.id: n for n in notes}

    # Forward check: note.question_ids -> questions.json.owner_note_id
    for note in notes:
        for qid in note.question_ids or []:
            q = by_id.get(qid)
            if not q:
                errors.append(f"Note {note.id} references missing question_id: {qid}")
            elif q.owner_note_id != note.id:
                errors.append(
                    f"Note {note.id} lists {qid}, but question.owner_note_id is {q.owner_note_id}"
                )

    # Reverse check: questions.json.owner_note_id -> note.question_ids
    for q in all_questions:
        if q.owner_note_id is None:
            continue
        owner = notes_by_id.get(q.owner_note_id)
        if not owner:
            errors.append(f"Question {q.id} references missing owner_note_id: {q.owner_note_id}")
        elif q.id not in (owner.question_ids or []):
            errors.append(
                f"Question {q.id} is owned by note {owner.id}, but missing from note.question_ids"
            )

    return errors
