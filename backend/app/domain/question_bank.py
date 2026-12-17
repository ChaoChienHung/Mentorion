"""Mentorion's first-class question bank, persisted in SQLite.

Storage SSOT:
- `questions` holds one row per question; `payload` is the validated `QuizQuestionItem` body.
- `note_questions` holds the ordered note links; the lowest `position` is the owner note.
  `QuizQuestionItem.note_ids` / `owner_note_id` and `Note.question_ids` are always derived from it.

Every write validates through the Pydantic schemas in `schemas/quiz.py` first.
`questions.json` is only read once by `import_legacy_question_bank` and then renamed.
"""

from __future__ import annotations

import json
import logging
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Iterable, List, Literal, Optional, Sequence, Tuple

from pydantic import TypeAdapter
from sqlalchemy import delete, insert, literal_column
from sqlalchemy.orm import Session

from ..core.config import settings
from ..db.models import (
    Note as DBNote,
    NoteQuestion as DBNoteQuestion,
    Question as DBQuestion,
    QuestionAttempt as DBQuestionAttempt,
    QuestionMastery as DBQuestionMastery,
)
from ..schemas.quiz import QuizQuestionItem
from .fsrs import MAX_MASTERY_LEVEL

logger = logging.getLogger(__name__)

LEGACY_QUESTION_BANK_PATH = Path(settings.DATABASE) / "questions.json"
_ITEM_ADAPTER = TypeAdapter(QuizQuestionItem)
_QUESTION_LIST_ADAPTER = TypeAdapter(List[QuizQuestionItem])
# Not stored in the payload: links live in note_questions; `variable_values` only exists on served copies.
_LINK_FIELDS = {"id", "note_ids", "owner_note_id", "variable_values", "status"}
_ROWID = literal_column("questions.rowid")

LinkMode = Literal["set", "add", "remove"]


# ---------------------------------------------------------------------------
# Duplicate detection
# ---------------------------------------------------------------------------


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


# ---------------------------------------------------------------------------
# Row <-> item mapping
# ---------------------------------------------------------------------------


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _clean(value: Optional[str]) -> Optional[str]:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def _links_for(db: Session, question_ids: Optional[Iterable[str]] = None) -> Dict[str, List[int]]:
    """Ordered live note links per question (links to deleted notes are ignored)."""
    query = (
        db.query(DBNoteQuestion.question_id, DBNoteQuestion.note_id)
        .join(DBNote, DBNote.id == DBNoteQuestion.note_id)
        .order_by(DBNoteQuestion.question_id.asc(), DBNoteQuestion.position.asc())
    )
    if question_ids is not None:
        ids = list(question_ids)
        if not ids:
            return {}
        query = query.filter(DBNoteQuestion.question_id.in_(ids))
    links: Dict[str, List[int]] = {}
    for qid, nid in query.all():
        links.setdefault(qid, []).append(nid)
    return links


def _row_to_item(row: DBQuestion, note_ids: List[int]) -> QuizQuestionItem:
    data = dict(row.payload or {})
    data.update(
        {
            "id": row.id,
            "type": row.type,
            "prompt": row.prompt,
            "category": row.category,
            "difficulty": row.difficulty,
            "source": row.source,
            "note_ids": list(note_ids),
            "owner_note_id": note_ids[0] if note_ids else None,
            "status": row.status or "active",
        }
    )
    return _ITEM_ADAPTER.validate_python(data)


def _save_item(db: Session, item: QuizQuestionItem) -> QuizQuestionItem:
    """Upserts `item` (row + ordered note links). Does not commit."""
    if not item.id:
        raise ValueError("question id is required to persist")
    now = _utc_now_iso()
    payload = item.model_dump(mode="json", exclude=_LINK_FIELDS)
    row = db.query(DBQuestion).filter(DBQuestion.id == item.id).first()
    if row is None:
        row = DBQuestion(id=item.id, created_at=now)
        db.add(row)
    row.type = item.type
    row.prompt = item.prompt
    row.category = _clean(item.category)
    row.difficulty = item.difficulty
    row.source = item.source
    row.payload = payload
    row.updated_at = now

    db.flush()
    link_table = DBNoteQuestion.__table__
    db.execute(delete(link_table).where(link_table.c.question_id == item.id))
    rows = [
        {"note_id": nid, "question_id": item.id, "position": position}
        for position, nid in enumerate(item.note_ids or [])
    ]
    if rows:
        db.execute(insert(link_table), rows)
    return item


def _delete_items(db: Session, question_ids: Sequence[str]) -> None:
    """Deletes question rows, their links and mastery state. Does not commit."""
    ids = [qid for qid in question_ids if qid]
    if not ids:
        return
    db.query(DBNoteQuestion).filter(DBNoteQuestion.question_id.in_(ids)).delete(
        synchronize_session=False
    )
    db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id.in_(ids)).delete(
        synchronize_session=False
    )
    db.query(DBQuestion).filter(DBQuestion.id.in_(ids)).delete(synchronize_session="fetch")
    db.flush()


def _sync_progress_owner(db: Session, question_id: str, primary_note_id: Optional[int]) -> None:
    """Keeps `QuestionMastery.note_id` / `QuestionAttempt.note_id` on the current owner note."""
    db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id == question_id).update(
        {DBQuestionMastery.note_id: primary_note_id}, synchronize_session=False
    )
    if primary_note_id is not None:
        db.query(DBQuestionAttempt).filter(
            DBQuestionAttempt.question_id == question_id,
            DBQuestionAttempt.note_id.is_(None),
        ).update({DBQuestionAttempt.note_id: primary_note_id}, synchronize_session=False)
    else:
        db.query(DBQuestionAttempt).filter(DBQuestionAttempt.question_id == question_id).update(
            {DBQuestionAttempt.note_id: None}, synchronize_session=False
        )


# ---------------------------------------------------------------------------
# Reads
# ---------------------------------------------------------------------------


def load_question_bank(db: Session) -> List[QuizQuestionItem]:
    """All questions in creation order, with live note links."""
    rows = db.query(DBQuestion).order_by(_ROWID.asc()).all()
    links = _links_for(db)
    return [_row_to_item(row, links.get(row.id, [])) for row in rows]


def get_question(db: Session, question_id: str) -> Optional[QuizQuestionItem]:
    row = db.query(DBQuestion).filter(DBQuestion.id == question_id).first()
    if row is None:
        return None
    return _row_to_item(row, _links_for(db, [question_id]).get(question_id, []))


def count_questions(db: Session) -> int:
    return db.query(DBQuestion).count()


def get_questions_for_note(db: Session, note: DBNote) -> List[QuizQuestionItem]:
    """Questions linked to `note`, in creation order."""
    rows = (
        db.query(DBQuestion)
        .join(DBNoteQuestion, DBNoteQuestion.question_id == DBQuestion.id)
        .filter(DBNoteQuestion.note_id == note.id)
        .order_by(_ROWID.asc())
        .all()
    )
    links = _links_for(db, [r.id for r in rows])
    return [_row_to_item(row, links.get(row.id, [])) for row in rows]


def set_question_status(db: Session, question_ids: Sequence[str], status: str) -> int:
    """複習中 / 封存. Archiving keeps mastery and schedule; un-archiving resumes them. Returns rows changed."""
    ids = [qid for qid in dict.fromkeys(question_ids) if qid]
    if not ids:
        return 0
    rows = db.query(DBQuestion).filter(DBQuestion.id.in_(ids), DBQuestion.status != status).all()
    now = _utc_now_iso()
    for row in rows:
        row.status = status
        row.updated_at = now
    if rows:
        db.commit()
    return len(rows)


def list_unlinked_questions(db: Session) -> List[QuizQuestionItem]:
    """Questions without any live note link, in creation order."""
    prune_dangling_links(db)
    return [q for q in load_question_bank(db) if not q.note_ids]


def prune_dangling_links(db: Session) -> int:
    """Removes link rows whose note or question no longer exists (FK cascade safety net)."""
    live_notes = db.query(DBNote.id)
    live_questions = db.query(DBQuestion.id)
    removed = (
        db.query(DBNoteQuestion)
        .filter(
            ~DBNoteQuestion.note_id.in_(live_notes) | ~DBNoteQuestion.question_id.in_(live_questions)
        )
        .delete(synchronize_session=False)
    )
    if removed:
        db.commit()
    return removed


# ---------------------------------------------------------------------------
# Creates
# ---------------------------------------------------------------------------


def append_questions_for_note(
    db: Session,
    note: DBNote,
    new_questions: Sequence[QuizQuestionItem],
) -> Tuple[List[QuizQuestionItem], int]:
    """
    Deduplicates `new_questions` against `note`'s questions, stamps ownership
    (`note_ids=[note.id]`, `source_doc_id`, fallback `category`) and persists them.
    Returns (added_questions, skipped_duplicates_count).
    """
    existing_prompts = [q.prompt for q in get_questions_for_note(db, note)]
    added: List[QuizQuestionItem] = []
    skipped = 0

    for q in new_questions:
        if is_duplicate_prompt(q.prompt, existing_prompts):
            skipped += 1
            continue
        stamped = q.model_copy(
            update={
                "id": f"q_{note.id}_{uuid.uuid4().hex[:8]}",
                "note_ids": [note.id],
                "owner_note_id": note.id,
                "category": q.category or note.category,
                "source_doc_id": note.source_doc_id,
            }
        )
        _save_item(db, stamped)
        existing_prompts.append(stamped.prompt)
        added.append(stamped)

    if added:
        db.commit()
    return added, skipped


def append_first_class_question(
    db: Session,
    target_notes: Sequence[DBNote],
    question: QuizQuestionItem,
    category: Optional[str] = None,
) -> Tuple[Optional[QuizQuestionItem], bool]:
    """
    Create a standalone (`target_notes=[]`) or multi-note question.
    Returns `(added_question, is_duplicate)`.
    """
    target_ids: List[int] = []
    for n in target_notes:
        if n.id not in target_ids:
            target_ids.append(n.id)
    target_set = set(target_ids)

    pool = load_question_bank(db)
    if target_ids:
        existing_pool = [q for q in pool if target_set & set(q.note_ids)]
    else:
        existing_pool = [q for q in pool if not q.note_ids]
    if is_duplicate_prompt(question.prompt, [q.prompt for q in existing_pool]):
        return None, True

    primary = target_notes[0] if target_notes else None
    qid = (
        f"q_{primary.id}_{uuid.uuid4().hex[:8]}"
        if primary is not None
        else f"q_standalone_{uuid.uuid4().hex[:8]}"
    )
    stamped = question.model_copy(
        update={
            "id": qid,
            "note_ids": target_ids,
            "owner_note_id": primary.id if primary is not None else None,
            "source_doc_id": primary.source_doc_id if primary is not None else None,
            "category": _clean(category)
            or question.category
            or (primary.category if primary is not None else None),
            "former_note_title": None,
            "former_source_doc_id": None,
        }
    )
    _save_item(db, stamped)
    db.commit()
    return stamped, False


def append_standalone_questions(
    db: Session,
    new_questions: Sequence[QuizQuestionItem],
    category: Optional[str] = None,
) -> Tuple[List[QuizQuestionItem], int]:
    """
    Deduplicates `new_questions` against existing standalone questions and persists them
    with `q_standalone_<uuid8>` IDs, empty `note_ids` and optional fallback `category`.
    """
    existing_prompts = [q.prompt for q in load_question_bank(db) if not q.note_ids]
    clean_category = _clean(category)
    added: List[QuizQuestionItem] = []
    skipped = 0

    for q in new_questions:
        if is_duplicate_prompt(q.prompt, existing_prompts):
            skipped += 1
            continue
        stamped = q.model_copy(
            update={
                "id": f"q_standalone_{uuid.uuid4().hex[:8]}",
                "note_ids": [],
                "owner_note_id": None,
                "source_doc_id": None,
                "category": clean_category or q.category,
                "former_note_title": None,
                "former_source_doc_id": None,
            }
        )
        _save_item(db, stamped)
        existing_prompts.append(stamped.prompt)
        added.append(stamped)

    if added:
        db.commit()
    return added, skipped


# ---------------------------------------------------------------------------
# Updates
# ---------------------------------------------------------------------------


def _relink_item(
    db: Session,
    q: QuizQuestionItem,
    target_notes: Sequence[DBNote],
    category: Optional[str],
) -> QuizQuestionItem:
    """Returns `q` relinked to `target_notes` (0..N) with provenance/category kept coherent."""
    new_ids: List[int] = []
    unique_targets: List[DBNote] = []
    for n in target_notes:
        if n.id not in new_ids:
            new_ids.append(n.id)
            unique_targets.append(n)

    next_category = _clean(category) or q.category
    if not new_ids:
        former_title = q.former_note_title
        former_doc = q.former_source_doc_id
        if q.note_ids:
            former_note = db.query(DBNote).filter(DBNote.id == q.note_ids[0]).first()
            if former_note:
                former_title = former_note.title
                former_doc = former_note.source_doc_id
                next_category = next_category or former_note.category
        return q.model_copy(
            update={
                "note_ids": [],
                "owner_note_id": None,
                "source_doc_id": None,
                "category": next_category,
                "former_note_title": former_title,
                "former_source_doc_id": former_doc,
            }
        )

    primary = unique_targets[0]
    return q.model_copy(
        update={
            "note_ids": new_ids,
            "owner_note_id": primary.id,
            "source_doc_id": primary.source_doc_id,
            "category": next_category or primary.category,
            "former_note_title": None,
            "former_source_doc_id": None,
        }
    )


def update_question_links(
    db: Session,
    question_id: str,
    target_notes: Sequence[DBNote],
    category: Optional[str] = None,
) -> Optional[QuizQuestionItem]:
    """Sets a question's linked notes (0..N) and optional fallback `category`."""
    q = get_question(db, question_id)
    if q is None:
        return None
    updated = _relink_item(db, q, target_notes, category)
    _save_item(db, updated)
    _sync_progress_owner(db, question_id, updated.owner_note_id)
    db.commit()
    return updated


def batch_update_questions(
    db: Session,
    question_ids: Sequence[str],
    *,
    category: Optional[str] = None,
    target_notes: Optional[Sequence[DBNote]] = None,
    link_mode: LinkMode = "set",
) -> List[QuizQuestionItem]:
    """
    Applies one category change and/or one link change to many questions in one transaction.
    `link_mode`: `set` replaces links, `add` appends missing notes, `remove` detaches them.
    """
    clean_category = _clean(category)
    updated: List[QuizQuestionItem] = []
    notes_by_id: Dict[int, DBNote] = {n.id: n for n in (target_notes or [])}

    for qid in dict.fromkeys(question_ids):
        q = get_question(db, qid)
        if q is None:
            continue
        if target_notes is None:
            next_item = q.model_copy(update={"category": clean_category}) if clean_category else q
        else:
            current = list(q.note_ids)
            requested = [n.id for n in target_notes]
            if link_mode == "add":
                next_ids = current + [nid for nid in requested if nid not in current]
            elif link_mode == "remove":
                next_ids = [nid for nid in current if nid not in set(requested)]
            else:
                next_ids = requested
            missing = [nid for nid in next_ids if nid not in notes_by_id]
            if missing:
                for n in db.query(DBNote).filter(DBNote.id.in_(missing)).all():
                    notes_by_id[n.id] = n
            ordered = [notes_by_id[nid] for nid in next_ids if nid in notes_by_id]
            next_item = _relink_item(db, q, ordered, clean_category)
        _save_item(db, next_item)
        _sync_progress_owner(db, qid, next_item.owner_note_id)
        updated.append(next_item)

    if updated:
        db.commit()
    return updated


def update_question_content(
    db: Session,
    question_id: str,
    updated_item: QuizQuestionItem,
    category: Optional[str] = None,
) -> Optional[QuizQuestionItem]:
    """Replaces a question's content while preserving its ID, links, source and provenance."""
    existing = get_question(db, question_id)
    if existing is None:
        return None
    replaced = updated_item.model_copy(
        update={
            "id": question_id,
            "note_ids": existing.note_ids,
            "owner_note_id": existing.owner_note_id,
            "source_doc_id": existing.source_doc_id,
            "former_note_title": existing.former_note_title,
            "former_source_doc_id": existing.former_source_doc_id,
            "category": _clean(category) or updated_item.category or existing.category,
            "source": existing.source,
        }
    )
    _save_item(db, replaced)
    db.commit()
    return replaced


def update_question_for_note(
    db: Session,
    note: DBNote,
    question_id: str,
    updated_item: QuizQuestionItem,
) -> Optional[QuizQuestionItem]:
    """Note-scoped variant of `update_question_content` (404 when not linked to `note`)."""
    existing = get_question(db, question_id)
    if existing is None or note.id not in existing.note_ids:
        return None
    return update_question_content(
        db,
        question_id,
        updated_item.model_copy(update={"category": updated_item.category or existing.category or note.category}),
    )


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
    db: Session,
    question_id: str,
    user_blanks: Sequence[str],
) -> Tuple[Optional[QuizQuestionItem], List[str]]:
    """
    Append user-supplied fill-in-the-blank answers as `|`-separated aliases on `q.blanks`
    when not already matched after LaTeX/whitespace normalization.
    """
    q = get_question(db, question_id)
    if q is None or q.type != "fill_in_blank" or not getattr(q, "blanks", None):
        return None, []
    if q.variables:
        # Answers to a parameterized question are specific numbers; saving one as an alias would
        # pin it into the template. Count the attempt as correct without editing the blanks.
        return q, []

    new_blanks = list(q.blanks)
    added_aliases: List[str] = []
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
    if added_aliases:
        _save_item(db, updated_item)
        db.commit()
    return updated_item, added_aliases


def update_and_dedup_note_questions(
    db: Session,
    note: DBNote,
    bloom_tags: Dict[str, str],
    drop_ids: Sequence[str],
) -> Tuple[int, List[str]]:
    """Applies Bloom's taxonomy tags and deletes duplicate questions linked to `note`."""
    drop_set = set(drop_ids)
    updated_count = 0
    dropped: List[str] = []

    for q in get_questions_for_note(db, note):
        if q.id in drop_set:
            dropped.append(q.id)
            continue
        lvl = bloom_tags.get(q.id or "")
        if lvl in ("recall", "understand", "apply", "analyze"):
            _save_item(db, q.model_copy(update={"bloom_level": lvl}))
            updated_count += 1

    _delete_items(db, dropped)
    db.commit()
    return updated_count, dropped


# ---------------------------------------------------------------------------
# Deletes & unlinking
# ---------------------------------------------------------------------------


def delete_question(db: Session, question_id: str) -> bool:
    """Permanently deletes a question with its links and mastery state."""
    if db.query(DBQuestion.id).filter(DBQuestion.id == question_id).first() is None:
        return False
    _delete_items(db, [question_id])
    db.commit()
    return True


def delete_questions(db: Session, question_ids: Sequence[str]) -> int:
    ids = [
        row[0]
        for row in db.query(DBQuestion.id).filter(DBQuestion.id.in_([q for q in question_ids if q])).all()
    ]
    if ids:
        _delete_items(db, ids)
        db.commit()
    return len(ids)


def delete_question_for_note(db: Session, note: DBNote, question_id: str) -> bool:
    """Note-scoped delete (False when the question is not linked to `note`)."""
    existing = get_question(db, question_id)
    if existing is None or note.id not in existing.note_ids:
        return False
    return delete_question(db, question_id)


def _detach_note_from_item(
    db: Session,
    q: QuizQuestionItem,
    note: DBNote,
) -> QuizQuestionItem:
    """Detach `note` from `q`; keep remaining links if multi-note, else move it to the unlinked pool."""
    remaining_ids = [nid for nid in q.note_ids if nid != note.id]
    if remaining_ids:
        next_primary = db.query(DBNote).filter(DBNote.id == remaining_ids[0]).first()
        return q.model_copy(
            update={
                "note_ids": remaining_ids,
                "owner_note_id": remaining_ids[0],
                "source_doc_id": next_primary.source_doc_id if next_primary else None,
                "category": q.category or (next_primary.category if next_primary else note.category),
            }
        )
    return q.model_copy(
        update={
            "note_ids": [],
            "owner_note_id": None,
            "source_doc_id": None,
            "category": q.category or note.category,
            "former_note_title": note.title or q.former_note_title,
            "former_source_doc_id": note.source_doc_id or q.former_source_doc_id or q.source_doc_id,
        }
    )


def unlink_questions_for_note(db: Session, note: DBNote) -> int:
    """
    Detach `note` from all its questions (used before deleting a note). Multi-note questions stay
    linked to their remaining notes; single-note questions move into the unlinked pool with
    provenance & category preserved. Returns the number moved to the unlinked pool. Does not commit.
    """
    unlinked_count = 0
    for q in get_questions_for_note(db, note):
        detached = _detach_note_from_item(db, q, note)
        _save_item(db, detached)
        if detached.owner_note_id is None:
            unlinked_count += 1
        elif q.id:
            db.query(DBQuestionMastery).filter(
                DBQuestionMastery.note_id == note.id,
                DBQuestionMastery.question_id == q.id,
            ).update({DBQuestionMastery.note_id: detached.owner_note_id}, synchronize_session=False)
            db.query(DBQuestionAttempt).filter(
                DBQuestionAttempt.note_id == note.id,
                DBQuestionAttempt.question_id == q.id,
            ).update({DBQuestionAttempt.note_id: detached.owner_note_id}, synchronize_session=False)

    db.query(DBNoteQuestion).filter(DBNoteQuestion.note_id == note.id).delete(synchronize_session=False)
    db.query(DBQuestionMastery).filter(DBQuestionMastery.note_id == note.id).update(
        {DBQuestionMastery.note_id: None}, synchronize_session=False
    )
    db.query(DBQuestionAttempt).filter(DBQuestionAttempt.note_id == note.id).update(
        {DBQuestionAttempt.note_id: None}, synchronize_session=False
    )
    db.flush()
    return unlinked_count


def unlink_single_question_from_note(db: Session, note: DBNote, question_id: str) -> bool:
    """Detach `note` from one question; keeps remaining links if multi-note, else unlinks it."""
    q = get_question(db, question_id)
    if q is None or note.id not in q.note_ids:
        return False
    detached = _detach_note_from_item(db, q, note)
    _save_item(db, detached)
    db.query(DBQuestionMastery).filter(
        DBQuestionMastery.note_id == note.id,
        DBQuestionMastery.question_id == question_id,
    ).update({DBQuestionMastery.note_id: detached.owner_note_id}, synchronize_session=False)
    db.commit()
    return True


def reassign_unlinked_questions(
    db: Session,
    target_note: DBNote,
    question_ids: Sequence[str],
) -> Tuple[List[QuizQuestionItem], int]:
    """Bind unlinked questions to `target_note` and migrate mastery/attempt note_id."""
    target_set = [qid for qid in dict.fromkeys(question_ids) if qid]
    reassigned: List[QuizQuestionItem] = []
    for qid in target_set:
        q = get_question(db, qid)
        if q is None or q.note_ids:
            continue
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
        _save_item(db, rebound)
        reassigned.append(rebound)

    if reassigned:
        ids = [q.id for q in reassigned if q.id]
        db.query(DBQuestionMastery).filter(DBQuestionMastery.question_id.in_(ids)).update(
            {DBQuestionMastery.note_id: target_note.id}, synchronize_session=False
        )
        db.query(DBQuestionAttempt).filter(DBQuestionAttempt.question_id.in_(ids)).update(
            {DBQuestionAttempt.note_id: target_note.id}, synchronize_session=False
        )
        db.commit()
    return reassigned, max(0, len(target_set) - len(reassigned))


def delete_unlinked_questions(db: Session, question_ids: Sequence[str]) -> int:
    """Permanently delete the given questions that are currently unlinked."""
    links = _links_for(db, question_ids)
    ids = [qid for qid in dict.fromkeys(question_ids) if qid and not links.get(qid)]
    return delete_questions(db, ids)


# ---------------------------------------------------------------------------
# Integrity & legacy import
# ---------------------------------------------------------------------------


def verify_question_links(db: Session) -> List[str]:
    """Returns link-table integrity errors (empty = valid)."""
    errors: List[str] = []
    note_ids = {row[0] for row in db.query(DBNote.id).all()}
    question_ids = {row[0] for row in db.query(DBQuestion.id).all()}
    seen_positions: Dict[str, set[int]] = {}
    for link in db.query(DBNoteQuestion).all():
        if link.note_id not in note_ids:
            errors.append(f"Link {link.question_id} -> missing note {link.note_id}")
        if link.question_id not in question_ids:
            errors.append(f"Link note {link.note_id} -> missing question {link.question_id}")
        positions = seen_positions.setdefault(link.question_id, set())
        if link.position in positions:
            errors.append(f"Question {link.question_id} has duplicate link position {link.position}")
        positions.add(link.position)
    return errors


def import_legacy_question_bank(db: Session, json_path: Optional[Path] = None) -> int:
    """
    One-time, idempotent import of the legacy `questions.json` into SQLite.

    Runs only while the `questions` table is empty. Note links are the union of each item's
    `note_ids` / `owner_note_id`, the legacy `notes.question_ids` mirror, and (for items with no
    link at all) a note sharing its `source_doc_id`; links to missing notes are dropped.
    On success the JSON file is renamed to `questions.json.migrated` as a backup.
    Returns the number of imported questions.
    """
    path = json_path or LEGACY_QUESTION_BANK_PATH
    if not path.is_file() or db.query(DBQuestion.id).first() is not None:
        return 0

    raw = json.loads(path.read_text(encoding="utf-8"))
    raw_items = raw.get("questions", []) if isinstance(raw, dict) else raw
    items = _QUESTION_LIST_ADAPTER.validate_python(raw_items)

    notes = db.query(DBNote).all()
    live_ids = {n.id for n in notes}
    legacy_links: Dict[str, List[int]] = {}
    by_doc: Dict[str, int] = {}
    for n in notes:
        for qid in n.legacy_question_ids or []:
            legacy_links.setdefault(qid, []).append(n.id)
        if n.source_doc_id and n.source_doc_id not in by_doc:
            by_doc[n.source_doc_id] = n.id

    imported = 0
    seen: set[str] = set()
    for q in items:
        qid = q.id or f"q_standalone_{uuid.uuid4().hex[:8]}"
        if qid in seen:
            continue
        seen.add(qid)
        linked: List[int] = []
        for nid in list(q.note_ids) + legacy_links.get(qid, []):
            if nid in live_ids and nid not in linked:
                linked.append(nid)
        if not linked and not q.note_ids and q.source_doc_id in by_doc:
            linked = [by_doc[q.source_doc_id]]
        update: Dict[str, object] = {
            "id": qid,
            "note_ids": linked,
            "owner_note_id": linked[0] if linked else None,
        }
        if not linked:
            # Unlinked (or dangling-orphan) item: keep provenance as `former_*` only.
            update["source_doc_id"] = None
            update["former_source_doc_id"] = q.former_source_doc_id or q.source_doc_id
        _save_item(db, q.model_copy(update=update))
        imported += 1

    db.commit()
    backup = path.with_name(path.name + ".migrated")
    if backup.exists():
        backup = path.with_name(f"{path.name}.migrated-{datetime.now().strftime('%Y%m%d%H%M%S')}")
    path.rename(backup)
    logger.info("Imported %d questions from %s into SQLite (backup: %s)", imported, path, backup)
    return imported


# ---------------------------------------------------------------------------
# Question Bank listing (filters + facets)
# ---------------------------------------------------------------------------

UNCATEGORIZED_LABEL = "General"


def _mastery_bucket(score: Optional[int]) -> str:
    """Same buckets as the frontend mastery chips: unseen 0, weak 1-2, fair 3, mastered 4-5, learned 6."""
    s = score or 0
    if s <= 0:
        return "unseen"
    if s <= 2:
        return "weak"
    if s == 3:
        return "fair"
    if s < MAX_MASTERY_LEVEL:
        return "mastered"
    return "learned"


def query_question_bank(
    db: Session,
    user_id: int,
    *,
    categories: Sequence[str] = (),
    note_ids: Sequence[int] = (),
    link: str = "all",
    types: Sequence[str] = (),
    difficulties: Sequence[int] = (),
    mastery: str = "all",
    status: str = "all",
    search: Optional[str] = None,
    sort: str = "newest",
):
    """
    Lists the whole question bank with effective category, linked notes and mastery,
    applying optional filters. Facets are computed over the unfiltered bank so filter
    menus always show every available value.
    """
    from ..schemas.quiz import (
        QuestionBankEntry,
        QuestionBankFacetCount,
        QuestionBankFacets,
        QuestionBankLinkedNote,
        QuestionBankListResponse,
        QuestionBankNoteFacet,
    )

    prune_dangling_links(db)
    rows = db.query(DBQuestion).order_by(_ROWID.asc()).all()
    links = _links_for(db)
    notes = {n.id: n for n in db.query(DBNote).all()}
    mastery_rows = {
        m.question_id: m
        for m in db.query(DBQuestionMastery).filter(DBQuestionMastery.user_id == user_id).all()
    }

    entries: List[QuestionBankEntry] = []
    for row in rows:
        linked_ids = links.get(row.id, [])
        item = _row_to_item(row, linked_ids)
        owner = notes.get(linked_ids[0]) if linked_ids else None
        m = mastery_rows.get(row.id)
        entries.append(
            QuestionBankEntry(
                question=item,
                effective_category=_clean(item.category)
                or (_clean(owner.category) if owner else None)
                or UNCATEGORIZED_LABEL,
                linked_notes=[
                    QuestionBankLinkedNote(id=nid, title=notes[nid].title, category=notes[nid].category)
                    for nid in linked_ids
                    if nid in notes
                ],
                mastery_score=int(m.mastery_score or 0) if m else None,
                attempts=int(m.attempts or 0) if m else 0,
                correct_count=int(m.correct_count or 0) if m else 0,
                last_practiced_at=m.last_practiced_at if m else None,
                next_review_date=m.next_review_date if m else None,
                created_at=row.created_at,
                updated_at=row.updated_at,
            )
        )

    cat_counts: Dict[str, int] = {}
    type_counts: Dict[str, int] = {}
    note_counts: Dict[int, int] = {}
    unlinked_count = 0
    archived_count = 0
    for e in entries:
        if e.question.status == "archived":
            archived_count += 1
        cat_counts[e.effective_category] = cat_counts.get(e.effective_category, 0) + 1
        type_counts[e.question.type] = type_counts.get(e.question.type, 0) + 1
        if not e.linked_notes:
            unlinked_count += 1
        for ln in e.linked_notes:
            note_counts[ln.id] = note_counts.get(ln.id, 0) + 1
    facets = QuestionBankFacets(
        categories=[QuestionBankFacetCount(value=k, count=v) for k, v in sorted(cat_counts.items())],
        types=[QuestionBankFacetCount(value=k, count=v) for k, v in sorted(type_counts.items())],
        notes=sorted(
            (QuestionBankNoteFacet(id=nid, title=notes[nid].title, count=c) for nid, c in note_counts.items()),
            key=lambda f: f.title.lower(),
        ),
        unlinked_count=unlinked_count,
        archived_count=archived_count,
    )

    cat_set = {c.strip() for c in categories if c and c.strip()}
    note_set = set(note_ids)
    type_set = set(types)
    diff_set = set(difficulties)
    needle = _normalize_text(search) if search and search.strip() else ""

    def keep(e: QuestionBankEntry) -> bool:
        linked = {ln.id for ln in e.linked_notes}
        if status != "all" and e.question.status != status:
            return False
        if link == "linked" and not linked:
            return False
        if link == "unlinked" and linked:
            return False
        if cat_set and e.effective_category not in cat_set:
            return False
        if note_set and not (linked & note_set):
            return False
        if type_set and e.question.type not in type_set:
            return False
        if diff_set and e.question.difficulty not in diff_set:
            return False
        if mastery != "all" and _mastery_bucket(e.mastery_score) != mastery:
            return False
        if needle:
            hay = " ".join(
                [e.question.prompt, e.question.explanation or ""]
                + [str(v) for v in (getattr(e.question, "options", None) or [])]
            )
            if needle not in _normalize_text(hay):
                return False
        return True

    ranked = [(order, e) for order, e in enumerate(entries) if keep(e)]

    def score(e: QuestionBankEntry) -> int:
        return e.mastery_score if e.mastery_score is not None else -1

    if sort == "oldest":
        pass
    elif sort == "mastery_asc":
        ranked.sort(key=lambda pair: (score(pair[1]), -pair[0]))
    elif sort == "mastery_desc":
        ranked.sort(key=lambda pair: (-score(pair[1]), -pair[0]))
    else:
        ranked.reverse()
    filtered = [e for _, e in ranked]

    return QuestionBankListResponse(
        total=len(entries),
        count=len(filtered),
        items=filtered,
        facets=facets,
    )
