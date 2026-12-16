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


def _question_note_ids(q: QuizQuestionItem) -> List[int]:
    ids: List[int] = []
    for nid in q.note_ids or []:
        if isinstance(nid, int) and nid > 0 and nid not in ids:
            ids.append(nid)
    if not ids and q.owner_note_id is not None and q.owner_note_id > 0:
        ids = [q.owner_note_id]
    return ids


def _is_owned_by_note(q: QuizQuestionItem, note: DBNote) -> bool:
    note_ids = _question_note_ids(q)
    return note.id in note_ids or bool(
        not note_ids and note.source_doc_id and q.source_doc_id == note.source_doc_id
    )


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
        q for q in all_questions if _is_owned_by_note(q, note)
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
                "note_ids": [note.id],
                "owner_note_id": note.id,
                "category": q.category or note.category,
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


def append_first_class_question(
    db: Session,
    target_notes: Sequence[DBNote],
    question: QuizQuestionItem,
    category: Optional[str] = None,
    bank_path: Optional[Path] = None,
) -> Tuple[Optional[QuizQuestionItem], bool]:
    """
    Create a standalone (`target_notes=[]`) or multi-note (`target_notes=[n1, ...]`)
    question, keeping `note_ids`, `owner_note_id`, `category`, and each linked note's
    `question_ids` bidirectionally synced. Returns `(added_question, is_duplicate)`.
    """
    all_questions = load_question_bank(bank_path)
    target_ids = [n.id for n in target_notes]
    target_set = set(target_ids)

    if target_notes:
        existing_pool = [
            q for q in all_questions if any(nid in target_set for nid in _question_note_ids(q))
        ]
    else:
        existing_pool = [q for q in all_questions if not _question_note_ids(q)]

    if is_duplicate_prompt(question.prompt, [q.prompt for q in existing_pool]):
        return None, True

    primary = target_notes[0] if target_notes else None
    qid = (
        f"q_{primary.id}_{uuid.uuid4().hex[:8]}"
        if primary is not None
        else f"q_standalone_{uuid.uuid4().hex[:8]}"
    )
    resolved_category = (
        (category.strip() if isinstance(category, str) and category.strip() else None)
        or question.category
        or (primary.category if primary is not None else None)
    )
    stamped = question.model_copy(
        update={
            "id": qid,
            "note_ids": target_ids,
            "owner_note_id": primary.id if primary is not None else None,
            "source_doc_id": primary.source_doc_id if primary is not None else None,
            "category": resolved_category,
            "former_note_title": None,
            "former_source_doc_id": None,
        }
    )
    all_questions.append(stamped)
    save_question_bank(all_questions, bank_path)

    for note in target_notes:
        current_ids = list(note.question_ids or [])
        if qid not in current_ids:
            current_ids.append(qid)
            note.question_ids = current_ids
            db.add(note)
    if target_notes:
        db.commit()

    return stamped, False


def append_standalone_questions(
    new_questions: Sequence[QuizQuestionItem],
    category: Optional[str] = None,
    bank_path: Optional[Path] = None,
) -> Tuple[List[QuizQuestionItem], int]:
    """
    Deduplicates `new_questions` against existing standalone questions, stamps
    `q_standalone_<uuid8>` IDs with empty `note_ids` and optional fallback `category`,
    and persists once to the centralized question bank.
    Returns `(added_questions, skipped_duplicates_count)`.
    """
    all_questions = load_question_bank(bank_path)
    existing_prompts = [q.prompt for q in all_questions if not _question_note_ids(q)]
    clean_category = category.strip() if isinstance(category, str) and category.strip() else None

    added: List[QuizQuestionItem] = []
    skipped = 0

    for q in new_questions:
        if is_duplicate_prompt(q.prompt, existing_prompts):
            skipped += 1
            continue

        qid = f"q_standalone_{uuid.uuid4().hex[:8]}"
        resolved_category = clean_category or q.category
        stamped = q.model_copy(
            update={
                "id": qid,
                "note_ids": [],
                "owner_note_id": None,
                "source_doc_id": None,
                "category": resolved_category,
                "former_note_title": None,
                "former_source_doc_id": None,
            }
        )
        all_questions.append(stamped)
        existing_prompts.append(stamped.prompt)
        added.append(stamped)

    if added:
        save_question_bank(all_questions, bank_path)

    return added, skipped


def update_question_links(
    db: Session,
    question_id: str,
    target_notes: Sequence[DBNote],
    category: Optional[str] = None,
    bank_path: Optional[Path] = None,
) -> Optional[QuizQuestionItem]:
    """
    Update a question's linked notes (`note_ids`, 0..N) and optional fallback `category`,
    keeping `notes.question_ids`, `owner_note_id`, and `QuestionMastery` / `QuestionAttempt` synced.
    """
    all_questions = load_question_bank(bank_path)
    new_ids: List[int] = []
    unique_targets: List[DBNote] = []
    for n in target_notes:
        if n.id not in new_ids:
            new_ids.append(n.id)
            unique_targets.append(n)

    updated_item: Optional[QuizQuestionItem] = None
    old_ids: List[int] = []
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if q.id == question_id and updated_item is None:
            old_ids = _question_note_ids(q)
            primary = unique_targets[0] if unique_targets else None

            explicit_cat = (
                category.strip() if isinstance(category, str) and category.strip() else None
            )
            next_category = explicit_cat or q.category
            former_title = q.former_note_title
            former_doc = q.former_source_doc_id

            if not new_ids:
                if old_ids:
                    former_note = db.query(DBNote).filter(DBNote.id == old_ids[0]).first()
                    if former_note:
                        former_title = former_note.title
                        former_doc = former_note.source_doc_id
                        if not next_category:
                            next_category = former_note.category
                updated_item = q.model_copy(
                    update={
                        "note_ids": [],
                        "owner_note_id": None,
                        "source_doc_id": None,
                        "category": next_category,
                        "former_note_title": former_title,
                        "former_source_doc_id": former_doc,
                    }
                )
            else:
                if not next_category and primary is not None:
                    next_category = primary.category
                updated_item = q.model_copy(
                    update={
                        "note_ids": new_ids,
                        "owner_note_id": primary.id if primary else None,
                        "source_doc_id": primary.source_doc_id if primary else None,
                        "category": next_category,
                        "former_note_title": None,
                        "former_source_doc_id": None,
                    }
                )
            next_questions.append(updated_item)
        else:
            next_questions.append(q)

    if updated_item is None:
        return None

    save_question_bank(next_questions, bank_path)

    old_set = set(old_ids)
    new_set = set(new_ids)
    removed_ids = old_set - new_set
    if removed_ids:
        for removed_note in db.query(DBNote).filter(DBNote.id.in_(list(removed_ids))).all():
            removed_note.question_ids = [
                qid for qid in (removed_note.question_ids or []) if qid != question_id
            ]
            db.add(removed_note)

    for target_note in unique_targets:
        current_ids = list(target_note.question_ids or [])
        if question_id not in current_ids:
            current_ids.append(question_id)
            target_note.question_ids = current_ids
            db.add(target_note)

    primary_note_id = new_ids[0] if new_ids else None
    db.query(DBQuestionMastery).filter(
        DBQuestionMastery.question_id == question_id
    ).update({DBQuestionMastery.note_id: primary_note_id}, synchronize_session=False)
    if primary_note_id is not None:
        db.query(DBQuestionAttempt).filter(
            DBQuestionAttempt.question_id == question_id,
            DBQuestionAttempt.note_id.is_(None),
        ).update({DBQuestionAttempt.note_id: primary_note_id}, synchronize_session=False)
    else:
        db.query(DBQuestionAttempt).filter(
            DBQuestionAttempt.question_id == question_id
        ).update({DBQuestionAttempt.note_id: None}, synchronize_session=False)

    db.commit()
    return updated_item


_FULLWIDTH_BLANK_TRANS = str.maketrans("（），：；＝＋－／", "(),:;=+-/")
_LATEX_WRAPPER_RE = re.compile(r"\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}")


def _normalize_blank_for_match(raw: str) -> str:
    s = raw.strip()
    if not s:
        return ""
    s = re.sub(r"(?<!\\)\$", "", s)
    while True:
        nxt = _LATEX_WRAPPER_RE.sub(r"\1", s)
        if nxt == s:
            break
        s = nxt
    s = re.sub(r"\\[,;:! ]", " ", s)
    s = s.replace("\\%", "%").replace("\\$", "$")
    s = re.sub(r"\\times\b", "*", s)
    s = s.translate(_FULLWIDTH_BLANK_TRANS)
    s = re.sub(r"\s+", " ", s).strip().lower()
    s = re.sub(r"\s*([,()[\]=+/:])\s*", r"\1", s)
    return s


def append_blank_aliases(
    question_id: str,
    user_blanks: Sequence[str],
    bank_path: Optional[Path] = None,
) -> Tuple[Optional[QuizQuestionItem], List[str]]:
    """
    Append user-supplied fill-in-the-blank answers as `|`-separated aliases on `q.blanks`
    when not already matched after LaTeX/whitespace normalization.
    """
    all_questions = load_question_bank(bank_path)
    updated_item: Optional[QuizQuestionItem] = None
    added_aliases: List[str] = []
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if q.id == question_id and updated_item is None:
            if q.type != "fill_in_blank" or not getattr(q, "blanks", None):
                return None, []
            new_blanks = list(q.blanks)
            for idx, raw_user in enumerate(user_blanks):
                if idx >= len(new_blanks):
                    break
                candidate = str(raw_user).replace("|", "").strip()
                norm_cand = _normalize_blank_for_match(candidate)
                if not norm_cand:
                    continue
                existing_variants = [p.strip() for p in new_blanks[idx].split("|") if p.strip()]
                if any(_normalize_blank_for_match(v) == norm_cand for v in existing_variants):
                    continue
                new_blanks[idx] = f"{new_blanks[idx]}|{candidate}" if new_blanks[idx] else candidate
                added_aliases.append(candidate)
            updated_item = q.model_copy(update={"blanks": new_blanks})
            next_questions.append(updated_item)
        else:
            next_questions.append(q)

    if updated_item is None:
        return None, []

    if added_aliases:
        save_question_bank(next_questions, bank_path)
    return updated_item, added_aliases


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
        is_linked = _is_owned_by_note(q, note)
        if is_linked and q.id in drop_set:
            actually_dropped.append(q.id)
            continue
        if is_linked and q.id and q.id in bloom_tags:
            lvl = bloom_tags[q.id]
            if lvl in ("recall", "understand", "apply", "analyze"):
                q = q.model_copy(update={"bloom_level": lvl})
                updated_count += 1
        next_questions.append(q)

    save_question_bank(next_questions, bank_path)
    if actually_dropped:
        dropped_set = set(actually_dropped)
        for other_note in db.query(DBNote).all():
            if other_note.id != note.id and any(qid in dropped_set for qid in (other_note.question_ids or [])):
                other_note.question_ids = [
                    qid for qid in (other_note.question_ids or []) if qid not in dropped_set
                ]
                db.add(other_note)
    note.question_ids = [
        q.id for q in next_questions if _is_owned_by_note(q, note) and q.id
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
    """Replaces an existing question linked to `note` in `questions.json` while preserving ID and links."""
    all_questions = load_question_bank(bank_path)
    replaced: Optional[QuizQuestionItem] = None
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if q.id == question_id and _is_owned_by_note(q, note):
            note_ids = _question_note_ids(q) or [note.id]
            replaced = updated_item.model_copy(
                update={
                    "id": question_id,
                    "note_ids": note_ids,
                    "owner_note_id": note_ids[0],
                    "source_doc_id": q.source_doc_id or note.source_doc_id,
                    "category": updated_item.category or q.category or note.category,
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
    """Deletes an existing question linked to `note` from `questions.json` and syncs all linked notes."""
    all_questions = load_question_bank(bank_path)
    removed_ids: List[int] = []
    removed = False
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if not removed and q.id == question_id and _is_owned_by_note(q, note):
            removed_ids = _question_note_ids(q)
            removed = True
            continue
        next_questions.append(q)

    if not removed:
        return False

    save_question_bank(next_questions, bank_path)
    note.question_ids = [qid for qid in (note.question_ids or []) if qid != question_id]
    db.add(note)
    other_ids = [nid for nid in removed_ids if nid != note.id]
    if other_ids:
        for other_note in db.query(DBNote).filter(DBNote.id.in_(other_ids)).all():
            other_note.question_ids = [
                qid for qid in (other_note.question_ids or []) if qid != question_id
            ]
            db.add(other_note)
    db.query(DBQuestionMastery).filter(
        DBQuestionMastery.question_id == question_id
    ).delete(synchronize_session=False)
    db.commit()
    return True


def _unlink_item(
    q: QuizQuestionItem,
    former_title: Optional[str] = None,
    former_source_doc_id: Optional[str] = None,
    fallback_category: Optional[str] = None,
) -> QuizQuestionItem:
    return q.model_copy(
        update={
            "note_ids": [],
            "owner_note_id": None,
            "source_doc_id": None,
            "category": q.category or fallback_category,
            "former_note_title": former_title or q.former_note_title,
            "former_source_doc_id": former_source_doc_id or q.former_source_doc_id or q.source_doc_id,
        }
    )


def _detach_note_from_item(
    db: Session,
    q: QuizQuestionItem,
    note: DBNote,
) -> Tuple[QuizQuestionItem, Optional[int]]:
    """Detach `note.id` from `q`; keep remaining links if multi-note, else move to unlinked pool."""
    remaining_ids = [nid for nid in _question_note_ids(q) if nid != note.id]
    if remaining_ids:
        next_primary_id = remaining_ids[0]
        next_primary = db.query(DBNote).filter(DBNote.id == next_primary_id).first()
        return (
            q.model_copy(
                update={
                    "note_ids": remaining_ids,
                    "owner_note_id": next_primary_id,
                    "source_doc_id": next_primary.source_doc_id if next_primary else None,
                    "category": q.category or (next_primary.category if next_primary else note.category),
                }
            ),
            next_primary_id,
        )
    return _unlink_item(q, note.title, note.source_doc_id, note.category), None


def unlink_questions_for_note(
    db: Session,
    note: DBNote,
    bank_path: Optional[Path] = None,
) -> int:
    """
    Detach `note` from all its questions. Multi-note questions stay linked to their remaining
    notes; single-note questions move into the unlinked pool with provenance & category preserved.
    """
    all_questions = load_question_bank(bank_path)
    stored_ids = set(note.question_ids or [])
    touched_count = 0
    unlinked_count = 0
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if _is_owned_by_note(q, note) or (q.id and q.id in stored_ids):
            detached, next_primary_id = _detach_note_from_item(db, q, note)
            next_questions.append(detached)
            touched_count += 1
            if next_primary_id is None:
                unlinked_count += 1
            elif q.id:
                db.query(DBQuestionMastery).filter(
                    DBQuestionMastery.note_id == note.id,
                    DBQuestionMastery.question_id == q.id,
                ).update({DBQuestionMastery.note_id: next_primary_id}, synchronize_session=False)
                db.query(DBQuestionAttempt).filter(
                    DBQuestionAttempt.note_id == note.id,
                    DBQuestionAttempt.question_id == q.id,
                ).update({DBQuestionAttempt.note_id: next_primary_id}, synchronize_session=False)
        else:
            next_questions.append(q)

    if touched_count > 0:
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
    """Detach `note` from one question; keeps remaining links if multi-note, else unlinks it."""
    all_questions = load_question_bank(bank_path)
    unlinked = False
    next_primary_id: Optional[int] = None
    next_questions: List[QuizQuestionItem] = []

    for q in all_questions:
        if not unlinked and q.id == question_id and _is_owned_by_note(q, note):
            detached, next_primary_id = _detach_note_from_item(db, q, note)
            next_questions.append(detached)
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
    ).update({DBQuestionMastery.note_id: next_primary_id}, synchronize_session=False)
    db.commit()
    return True


def list_unlinked_questions(
    db: Session,
    bank_path: Optional[Path] = None,
) -> List[QuizQuestionItem]:
    """Return all unlinked questions (`note_ids` empty), self-healing any dangling note IDs."""
    all_questions = load_question_bank(bank_path)
    live_note_ids = {row[0] for row in db.query(DBNote.id).all()}

    changed = False
    healed_all: List[QuizQuestionItem] = []
    unlinked_items: List[QuizQuestionItem] = []

    for q in all_questions:
        orig_ids = _question_note_ids(q)
        live_ids = [nid for nid in orig_ids if nid in live_note_ids]
        if len(live_ids) != len(orig_ids):
            changed = True
            if not live_ids:
                q = _unlink_item(q)
            else:
                q = q.model_copy(
                    update={"note_ids": live_ids, "owner_note_id": live_ids[0]}
                )
        healed_all.append(q)
        if not _question_note_ids(q):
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
        live_ids = [nid for nid in _question_note_ids(q) if nid in live_note_ids]
        is_unlinked = len(live_ids) == 0
        if q.id and q.id in target_set and is_unlinked:
            rebound = q.model_copy(
                update={
                    "note_ids": [target_note.id],
                    "owner_note_id": target_note.id,
                    "source_doc_id": target_note.source_doc_id,
                    "category": q.category or target_note.category,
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
        live_ids = [nid for nid in _question_note_ids(q) if nid in live_note_ids]
        is_unlinked = len(live_ids) == 0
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
    and centralized `questions.json` (`note_ids` / `owner_note_id`). Returns a list of errors (empty = valid).
    """
    errors: List[str] = []
    all_questions = load_question_bank(bank_path)
    by_id: Dict[str, QuizQuestionItem] = {q.id: q for q in all_questions if q.id}
    notes = db.query(DBNote).all()
    notes_by_id: Dict[int, DBNote] = {n.id: n for n in notes}

    # Forward check: note.question_ids -> questions.json.note_ids
    for note in notes:
        for qid in note.question_ids or []:
            q = by_id.get(qid)
            if not q:
                errors.append(f"Note {note.id} references missing question_id: {qid}")
            elif note.id not in _question_note_ids(q):
                errors.append(
                    f"Note {note.id} lists {qid}, but question.note_ids is {_question_note_ids(q)}"
                )

    # Reverse check: questions.json.note_ids -> note.question_ids
    for q in all_questions:
        for nid in _question_note_ids(q):
            owner = notes_by_id.get(nid)
            if not owner:
                errors.append(f"Question {q.id} references missing note_id: {nid}")
            elif q.id not in (owner.question_ids or []):
                errors.append(
                    f"Question {q.id} is linked to note {owner.id}, but missing from note.question_ids"
                )

    return errors
