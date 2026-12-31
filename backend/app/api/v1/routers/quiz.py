from __future__ import annotations

from datetime import datetime
from typing import Any, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ....core.llm import LLMNotConfiguredError
from ....db.dependency import get_db
from ....db.models import (
    Note as DBNote,
    QuestionAttempt as DBQuestionAttempt,
    QuestionMastery as DBQuestionMastery,
    QuizMixSettings as DBQuizMixSettings,
    ReviewLog as DBReviewLog,
    Task as DBTask,
    User as DBUser,
)
from ....domain.question_bank import (
    append_blank_aliases,
    batch_update_questions,
    delete_question,
    delete_questions,
    get_question,
    load_question_bank,
    query_question_bank,
    update_question_content,
    append_first_class_question,
    append_questions_for_note,
    append_standalone_questions,
    delete_question_for_note,
    delete_unlinked_questions,
    get_questions_for_note,
    list_unlinked_questions,
    reassign_unlinked_questions,
    set_question_status,
    unlink_single_question_from_note,
    update_question_for_note,
    update_question_links,
)
from ....domain.question_export import to_csv, to_markdown
from ....domain.fsrs import GRADE_GOOD, grade_from_sm2
from ....domain.question_schedule import attempt_grade, schedule_question
from ....domain.quiz_mix import default_levels, draw_counts, level_weights, mix_counts
from ....domain.quiz_engine import (
    build_bridge_prompt,
    build_chat_quiz_prompt,
    build_grade_essay_prompt,
    build_question_explain_prompt,
    explain_question_via_llm,
    generate_questions_via_function_calling,
    grade_essay_via_function_calling,
    load_inline_schema_questions,
    load_sidecar_questions,
    parse_pasted_questions,
    serve_question,
    serve_question_dict,
    validate_questions,
)
from ....schemas.quiz import (
    QuestionType,
    BatchQuestionAttemptsRequest,
    EssayGradePromptResponse,
    EssayGradeRequest,
    EssayGradeResponse,
    FillInBlankAcceptRequest,
    ManualQuestionRequest,
    QuestionAttemptRequest,
    QuestionBankLinkFilter,
    QuestionBankListResponse,
    QuestionBankMasteryFilter,
    QuestionBankSort,
    QuestionBankStatusFilter,
    QuestionStatusUpdateRequest,
    QuestionBatchDeleteRequest,
    QuestionBatchResponse,
    QuestionBatchUpdateRequest,
    QuestionContentUpdateRequest,
    QuestionExplainPromptResponse,
    QuestionExplainRequest,
    QuestionExplainResponse,
    QuestionLinksUpdateRequest,
    QuestionPayloadBase,
    QuestionSource,
    QuizGenerateRequest,
    QuizLoadRequest,
    QuizParseRequest,
    QuizParseResponse,
    QuizPoolRequest,
    QuizChatPromptRequest,
    QuizPromptRequest,
    QuizPromptResponse,
    QuizQuestionItem,
    QuizResponse,
    UnlinkedDeleteRequest,
    UnlinkedReassignRequest,
)
from ....schemas.quiz_mix import (
    QuizMixCount,
    QuizMixDrawRequest,
    QuizMixLevel,
    QuizMixPreview,
    QuizMixSettings,
    QuizMixSettingsUpdate,
)
from ..dependencies import get_current_user_optional
from ....schemas.tags import UNTAGGED
from .helpers import INTERLEAVED_SYSTEM_DOC_ID, _utc_now_iso, note_mastery, tags_or_422

router = APIRouter()


def _mastery_dict(row: DBQuestionMastery) -> dict[str, Any]:
    return {
        "mastery_score": int(row.mastery_score or 0),
        "attempts": int(row.attempts or 0),
        "correct_count": int(row.correct_count or 0),
        "last_practiced_at": row.last_practiced_at,
        "next_review_date": row.next_review_date,
        "stability": row.stability,
        "difficulty": row.difficulty,
    }


def _grade_question(
    mastery: DBQuestionMastery,
    grade: int,
    practiced_at: str,
    *,
    stability: Optional[float],
    difficulty: Optional[float],
    last_practiced_at: Optional[str],
) -> None:
    """Runs FSRS from the given prior state and stores S, D, 0-6 mastery and `next_review_date`."""
    state = schedule_question(stability, difficulty, last_practiced_at, practiced_at, grade)
    mastery.stability = state.stability
    mastery.difficulty = state.difficulty
    mastery.mastery_score = state.mastery_score
    mastery.next_review_date = state.next_review_date
    mastery.last_practiced_at = practiced_at


@router.post("/quiz/pool")
def load_multi_note_quiz_pool(
    payload: QuizPoolRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Loads combined question pool across selected notes and/or unlinked standalone questions."""
    all_user_notes = (
        db.query(DBNote)
        .filter(
            DBNote.user_id == current_user.id,
            or_(DBNote.source_doc_id.is_(None), DBNote.source_doc_id != INTERLEAVED_SYSTEM_DOC_ID),
        )
        .order_by(DBNote.id.asc())
        .all()
    )
    notes_by_id = {n.id: n for n in all_user_notes}

    if payload.question_ids:
        selected_notes = []
    elif payload.note_ids:
        requested = set(payload.note_ids)
        selected_notes = [n for n in all_user_notes if n.id in requested]
    elif payload.include_unlinked:
        selected_notes = []
    else:
        selected_notes = all_user_notes
    # Archived notes (封存) contribute no questions; their questions still come in through an active note.
    selected_notes = [n for n in selected_notes if (n.status or "active") != "archived"]

    active_rev_note_ids: set[int] = set()
    if selected_notes:
        note_id_list = [n.id for n in selected_notes]
        active_rev_note_ids = {
            row[0]
            for row in db.query(DBTask.note_id)
            .filter(
                DBTask.note_id.in_(note_id_list),
                DBTask.is_completed == 0,
                DBTask.is_archived == 0,
                DBTask.type != "practice",
            )
            .all()
        }

    items: list[dict[str, Any]] = []
    seen_qids: set[str] = set()

    for note in selected_notes:
        has_rev = note.id in active_rev_note_ids
        eff_pattern = note.pattern if (has_rev and note.pattern in ("A", "B", "C")) else "C"
        for q in get_questions_for_note(db, note):
            if q.id and q.id in seen_qids:
                continue
            if q.id:
                seen_qids.add(q.id)
            q_dict = serve_question_dict(q.model_dump(mode="json"))
            linked_ids = [nid for nid in (q.note_ids or ([note.id])) if nid in notes_by_id]
            linked_titles = [notes_by_id[nid].title for nid in linked_ids]
            q_dict["note_ids"] = linked_ids
            q_dict["linked_note_titles"] = linked_titles
            q_dict["owner_note_id"] = note.id
            q_dict["owner_note_title"] = note.title
            q_dict["owner_note_pattern"] = eff_pattern
            q_dict["owner_has_revision"] = has_rev
            items.append(q_dict)

    if payload.question_ids:
        for qid in dict.fromkeys(payload.question_ids):
            q = get_question(db, qid)
            if q is None or qid in seen_qids:
                continue
            seen_qids.add(qid)
            linked_ids = [nid for nid in q.note_ids if nid in notes_by_id]
            owner = notes_by_id.get(linked_ids[0]) if linked_ids else None
            q_dict = serve_question_dict(q.model_dump(mode="json"))
            q_dict["note_ids"] = linked_ids
            q_dict["linked_note_titles"] = [notes_by_id[nid].title for nid in linked_ids]
            q_dict["owner_note_id"] = owner.id if owner else None
            q_dict["owner_note_title"] = owner.title if owner else q.former_note_title
            q_dict["owner_note_pattern"] = "C"
            q_dict["owner_has_revision"] = False
            items.append(q_dict)

    if payload.include_unlinked and not payload.question_ids:
        for q in list_unlinked_questions(db):
            if q.id and q.id in seen_qids:
                continue
            if q.id:
                seen_qids.add(q.id)
            q_dict = serve_question_dict(q.model_dump(mode="json"))
            q_dict["note_ids"] = []
            q_dict["linked_note_titles"] = []
            q_dict["owner_note_id"] = None
            q_dict["owner_note_title"] = q.former_note_title
            q_dict["owner_note_pattern"] = "C"
            q_dict["owner_has_revision"] = False
            items.append(q_dict)

    # Archived questions (封存) never enter a quiz pool.
    items = [it for it in items if it.get("status") != "archived"]

    wanted_tags = {t.strip() for t in payload.tags if t.strip()}
    if wanted_tags:
        items = [it for it in items if not wanted_tags.isdisjoint(it.get("tags") or [UNTAGGED])]

    mastery_rows = (
        db.query(DBQuestionMastery)
        .filter(DBQuestionMastery.user_id == current_user.id)
        .all()
    )
    mastery_dict = {
        row.question_id: _mastery_dict(row)
        for row in mastery_rows
    }
    return {"questions": items, "mastery": mastery_dict, "total": len(items)}


def _load_quiz_mix(db: Session, user_id: int) -> QuizMixSettings:
    row = db.query(DBQuizMixSettings).filter(DBQuizMixSettings.user_id == user_id).first()
    defaults = default_levels()
    return QuizMixSettings(
        enabled=bool(row and row.enabled),
        levels=[QuizMixLevel.model_validate(lv) for lv in row.levels] if row and row.levels else defaults,
        default_levels=defaults,
    )


def _resolve_question_types(
    db: Session,
    user_id: int,
    note: Optional[DBNote],
    payload: QuizLoadRequest | QuizGenerateRequest | QuizPromptRequest,
) -> tuple[list[QuestionType], Optional[dict[QuestionType, int]]]:
    """Types to ask for, plus counts per type when the adaptive mix applies (shared by every generation track)."""
    if payload.adaptive_mix and note is not None:
        mix = _load_quiz_mix(db, user_id)
        if mix.enabled:
            counts = mix_counts(note_mastery(note), payload.count, mix.levels)
            return list(counts), counts
    return payload.question_types, None


@router.get("/quiz/adaptive-mix", response_model=QuizMixSettings)
def get_quiz_mix(db: Session = Depends(get_db), current_user: DBUser = Depends(get_current_user_optional)):
    return _load_quiz_mix(db, current_user.id)


@router.put("/quiz/adaptive-mix", response_model=QuizMixSettings)
def update_quiz_mix(
    payload: QuizMixSettingsUpdate,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    row = db.query(DBQuizMixSettings).filter(DBQuizMixSettings.user_id == current_user.id).first()
    if not row:
        row = DBQuizMixSettings(user_id=current_user.id)
        db.add(row)
    if payload.enabled is not None:
        row.enabled = payload.enabled
    if payload.levels is not None:
        # Saving the defaults stores NULL, so later changes to the defaults still reach this user.
        row.levels = None if payload.levels == default_levels() else [lv.model_dump() for lv in payload.levels]
    row.updated_at = _utc_now_iso()
    db.commit()
    return _load_quiz_mix(db, current_user.id)


@router.get("/quiz/adaptive-mix/preview", response_model=QuizMixPreview)
def preview_quiz_mix(
    note_id: int,
    count: int = Query(default=3, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """The exact counts generation would use for this note, so the UI never recomputes them."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    mix = _load_quiz_mix(db, current_user.id)
    level = note_mastery(note)
    counts = mix_counts(level, count, mix.levels)
    return QuizMixPreview(
        enabled=mix.enabled,
        mastery_level=level,
        items=[QuizMixCount(type=qt, count=n) for qt, n in counts.items()],
    )


@router.post("/quiz/adaptive-mix/draw", response_model=QuizMixPreview)
def draw_quiz_mix(
    payload: QuizMixDrawRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """How many existing questions of each type to put in a note's quiz session."""
    note = db.query(DBNote).filter(DBNote.id == payload.note_id).first()
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    mix = _load_quiz_mix(db, current_user.id)
    level = note_mastery(note)
    counts = draw_counts(level_weights(level, mix.levels), payload.count, payload.available)
    return QuizMixPreview(
        enabled=mix.enabled,
        mastery_level=level,
        items=[QuizMixCount(type=qt, count=n) for qt, n in counts.items()],
    )


@router.post("/quiz/load", response_model=QuizResponse)
def load_quiz_questions(
    payload: QuizLoadRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """
    Loads quiz questions across Mentorion's centralized question bank (SQLite `questions`
    linked to notes through `note_questions`), optional read-only sidecars,
    inline schema questions, and LLM Function Calling (`submit_quiz_questions`) with dedup.
    """
    questions: list[QuizQuestionItem] = []
    sources_used: list[QuestionSource] = []

    title = payload.title or ""
    content = payload.content or ""
    source_doc_id = payload.source_doc_id
    db_note: Optional[DBNote] = None

    if payload.note_id is not None:
        db_note = db.query(DBNote).filter(DBNote.id == payload.note_id).first()
        if db_note:
            title = title or db_note.title
            content = content or db_note.content
            source_doc_id = source_doc_id or db_note.source_doc_id

            bank_qs = [q for q in get_questions_for_note(db, db_note) if q.status != "archived"]
            if bank_qs:
                questions.extend(bank_qs)
                sources_used.append("bank")

    if payload.source_dir and source_doc_id:
        try:
            sidecar_qs = load_sidecar_questions(payload.source_dir, source_doc_id)
            if sidecar_qs:
                if db_note:
                    added, _ = append_questions_for_note(db, db_note, sidecar_qs)
                    questions.extend(added)
                else:
                    questions.extend(sidecar_qs)
                sources_used.append("sidecar")
        except Exception:
            pass

    if payload.inline_questions:
        inline_qs = load_inline_schema_questions(payload.inline_questions)
        if inline_qs:
            if db_note:
                added, _ = append_questions_for_note(db, db_note, inline_qs)
                questions.extend(added)
            else:
                questions.extend(inline_qs)
            sources_used.append("inline_schema")

    if not questions and payload.generate_if_empty:
        if not content.strip():
            raise HTTPException(status_code=400, detail="Note content is required for LLM quiz generation.")
        question_types, type_counts = _resolve_question_types(db, current_user.id, db_note, payload)
        try:
            llm_qs = generate_questions_via_function_calling(
                title=title or "Study Note",
                content=content,
                count=payload.count,
                question_types=question_types,
                type_counts=type_counts,
                existing_prompts=[q.prompt for q in questions],
            )
            if db_note:
                added, _ = append_questions_for_note(db, db_note, llm_qs)
                questions.extend(added)
            else:
                questions.extend(llm_qs)
            sources_used.append("llm")
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc))

    return QuizResponse(questions=[serve_question(q) for q in questions], sources_used=sources_used)


@router.post("/quiz/generate", response_model=QuizResponse)
def generate_quiz_questions(
    payload: QuizGenerateRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Invokes Gemini Function Calling (`submit_quiz_questions`) with dedup & persists to centralized question bank."""
    if not payload.content.strip():
        raise HTTPException(status_code=400, detail="Note content cannot be empty.")
    own_tags = tags_or_422(db, payload.tags or [])

    db_note: Optional[DBNote] = None
    existing_prompts: list[str] = []
    if payload.note_id is not None:
        db_note = db.query(DBNote).filter(DBNote.id == payload.note_id).first()
    elif payload.source_doc_id:
        db_note = db.query(DBNote).filter(DBNote.source_doc_id == payload.source_doc_id).first()
    if db_note and payload.avoid_duplicates:
        existing_prompts = [q.prompt for q in get_questions_for_note(db, db_note)]

    question_types, type_counts = _resolve_question_types(db, current_user.id, db_note, payload)
    try:
        llm_qs = generate_questions_via_function_calling(
            title=payload.title,
            content=payload.content,
            count=payload.count,
            question_types=question_types,
            type_counts=type_counts,
            existing_prompts=existing_prompts,
            related_concepts=[c.model_dump() for c in payload.related_concepts],
            language=payload.language,
            difficulty=payload.difficulty,
            difficulties=payload.difficulties,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    if db_note:
        added, _ = append_questions_for_note(db, db_note, llm_qs)
        all_for_note = get_questions_for_note(db, db_note)
        return QuizResponse(questions=[serve_question(q) for q in (added or all_for_note)], sources_used=["llm"])

    if payload.save_standalone:
        added, _ = append_standalone_questions(db, llm_qs, tags=own_tags)
        return QuizResponse(questions=[serve_question(q) for q in added], sources_used=["llm"])

    return QuizResponse(questions=[serve_question(q) for q in llm_qs], sources_used=["llm"])


@router.post("/quiz/prompt", response_model=QuizPromptResponse)
def build_quiz_prompt(
    payload: QuizPromptRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Prompt Bridge: builds a copyable question-generation prompt (same rules as /quiz/generate) for any external LLM."""
    if not payload.content.strip():
        raise HTTPException(status_code=400, detail="Note content cannot be empty.")
    db_note: Optional[DBNote] = None
    existing_prompts: list[str] = []
    if payload.note_id is not None:
        db_note = db.query(DBNote).filter(DBNote.id == payload.note_id).first()
    if db_note and payload.avoid_duplicates:
        existing_prompts = [q.prompt for q in get_questions_for_note(db, db_note)]
    question_types, type_counts = _resolve_question_types(db, current_user.id, db_note, payload)
    return QuizPromptResponse(
        prompt=build_bridge_prompt(
            title=payload.title,
            content=payload.content,
            count=payload.count,
            question_types=question_types,
            type_counts=type_counts,
            existing_prompts=existing_prompts,
            language=payload.language,
            difficulty=payload.difficulty,
            difficulties=payload.difficulties,
            rules_lang=payload.prompt_language,
            related_concepts=payload.related_concepts,
        )
    )


def _resolve_note_context(
    note_id: Optional[int],
    title: str,
    content: str,
    db: Session,
) -> tuple[str, str]:
    clean_title = title.strip()
    if note_id is not None and (not content.strip() or not clean_title):
        db_note = db.query(DBNote).filter(DBNote.id == note_id).first()
        if db_note:
            if not clean_title:
                clean_title = db_note.title
            if not content.strip():
                content = db_note.content or ""
    return clean_title or "Study Note", content


@router.post("/quiz/chat-prompt", response_model=QuizPromptResponse)
def build_quiz_chat_prompt(
    payload: QuizChatPromptRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Prompt Bridge: a copyable prompt that makes an external AI chat quiz the user on this note."""
    note = db.query(DBNote).filter(DBNote.id == payload.note_id, DBNote.user_id == current_user.id).first()
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    if not (note.content or "").strip():
        raise HTTPException(status_code=400, detail="This note has no content to quiz on.")
    return QuizPromptResponse(
        prompt=build_chat_quiz_prompt(
            title=note.title,
            content=note.content,
            count=payload.count,
            question_types=payload.question_types,
            difficulties=payload.difficulties,
            language=payload.language,
        )
    )


@router.post("/quiz/explain-prompt", response_model=QuestionExplainPromptResponse)
def build_quiz_question_explain_prompt(
    payload: QuestionExplainRequest,
    db: Session = Depends(get_db),
):
    """Prompt Bridge: builds a copyable explanation prompt for an answered quiz question."""
    title, content = _resolve_note_context(payload.note_id, payload.title, payload.content, db)
    return QuestionExplainPromptResponse(
        prompt=build_question_explain_prompt(
            title=title,
            content=content,
            question_type=payload.question_type,
            prompt=payload.prompt,
            options=payload.options,
            correct_answer=payload.correct_answer,
            user_answer=payload.user_answer,
            is_correct=payload.is_correct,
            existing_explanation=payload.existing_explanation,
            followup_question=payload.followup_question,
            language=payload.language,
        )
    )


@router.post("/quiz/explain", response_model=QuestionExplainResponse)
def explain_quiz_question(
    payload: QuestionExplainRequest,
    db: Session = Depends(get_db),
):
    """Uses the active LLM provider (`BaseLLMProvider`) to generate a detailed explanation for a quiz question."""
    title, content = _resolve_note_context(payload.note_id, payload.title, payload.content, db)
    try:
        explanation = explain_question_via_llm(
            title=title,
            content=content,
            question_type=payload.question_type,
            prompt=payload.prompt,
            options=payload.options,
            correct_answer=payload.correct_answer,
            user_answer=payload.user_answer,
            is_correct=payload.is_correct,
            existing_explanation=payload.existing_explanation,
            followup_question=payload.followup_question,
            language=payload.language,
        )
    except (LLMNotConfiguredError, RuntimeError) as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    return QuestionExplainResponse(explanation=explanation)


@router.post("/quiz/parse", response_model=QuizParseResponse)
def parse_quiz_reply(
    payload: QuizParseRequest,
    db: Session = Depends(get_db),
):
    """Prompt Bridge: validates a pasted LLM reply. Any invalid question rejects the whole reply (422 with
    per-question `issues`). `save=true` appends the questions to the note's centralized question bank."""
    questions, issues = parse_pasted_questions(payload.text)
    if issues:
        raise HTTPException(status_code=422, detail={"message": "Reply validation failed.", "issues": issues})
    if not payload.save:
        return QuizParseResponse(questions=questions)
    if payload.note_id is None:
        if payload.standalone:
            added, skipped = append_standalone_questions(db, questions, tags=tags_or_422(db, payload.tags or []))
            return QuizParseResponse(questions=added, added=len(added), skipped=skipped)
        raise HTTPException(status_code=400, detail="note_id is required to save questions.")
    note = db.query(DBNote).filter(DBNote.id == payload.note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    added, skipped = append_questions_for_note(db, note, questions)
    return QuizParseResponse(questions=added, added=len(added), skipped=skipped)


@router.post("/quiz/grade-essay-prompt", response_model=EssayGradePromptResponse)
def build_quiz_grade_essay_prompt(
    payload: EssayGradeRequest,
    db: Session = Depends(get_db),
):
    """Prompt Bridge: builds a copyable grading prompt for free-text quiz answers."""
    title, content = _resolve_note_context(payload.note_id, payload.title, payload.content, db)
    return EssayGradePromptResponse(
        prompt=build_grade_essay_prompt(
            title=title,
            content=content,
            prompt=payload.prompt,
            user_answer=payload.user_answer,
            reference_points=payload.reference_points,
            reference_answer=payload.reference_answer,
            language=payload.language,
        )
    )


@router.post("/quiz/grade-essay", response_model=EssayGradeResponse)
def grade_essay_question(
    payload: EssayGradeRequest,
    db: Session = Depends(get_db),
):
    """Grades a free-text answer via LLM Function Calling (0-5 quality) and logs it as a four-level grade."""
    title, content = _resolve_note_context(payload.note_id, payload.title, payload.content, db)
    try:
        grade_res = grade_essay_via_function_calling(
            title=title,
            content=content,
            prompt=payload.prompt,
            user_answer=payload.user_answer,
            reference_points=payload.reference_points,
            reference_answer=payload.reference_answer,
            language=payload.language,
        )
    except (RuntimeError, LLMNotConfiguredError) as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    grade_res.review_grade = grade_from_sm2(grade_res.score)

    if payload.note_id is not None:
        note = db.query(DBNote).filter(DBNote.id == payload.note_id).first()
        if note:
            now_iso = _utc_now_iso()
            note.last_reviewed_at = now_iso
            db.add(
                DBReviewLog(
                    note_id=note.id,
                    time=now_iso,
                    grade=grade_res.review_grade,
                    feedback=grade_res.summary_feedback,
                )
            )
            db.commit()

    return grade_res


def _build_raw_question_item(payload: QuestionPayloadBase, source: QuestionSource) -> dict:
    raw_item: dict = {
        "type": payload.type,
        "prompt": payload.prompt.strip(),
        "source": source,
    }
    if payload.options is not None:
        raw_item["options"] = [o.strip() for o in payload.options if o.strip()]
    if payload.answer is not None:
        raw_item["answer"] = payload.answer
    if payload.answers is not None:
        raw_item["answers"] = [a.strip() for a in payload.answers if a.strip()]
    if payload.blanks is not None:
        raw_item["blanks"] = [b.strip() for b in payload.blanks if b.strip()]
    if payload.rubric is not None:
        raw_item["rubric"] = [r.strip() for r in payload.rubric if r.strip()]
    if payload.reference_points is not None:
        raw_item["reference_points"] = [r.strip() for r in payload.reference_points if r.strip()]
    if payload.explanation and payload.explanation.strip():
        raw_item["explanation"] = payload.explanation.strip()
    if payload.difficulty is not None:
        raw_item["difficulty"] = payload.difficulty
    if payload.bloom_level in ("recall", "understand", "apply", "analyze"):
        raw_item["bloom_level"] = payload.bloom_level
    if payload.variables:
        raw_item["variables"] = {k: v.model_dump(exclude_none=True) for k, v in payload.variables.items()}
    return raw_item


@router.post("/questions/manual", status_code=201)
def create_manual_question(
    payload: ManualQuestionRequest,
    db: Session = Depends(get_db),
):
    """Validates a user-authored question (standalone or linked to 1..N notes) and saves it to the SQLite question bank."""
    requested_ids: list[int] = []
    for nid in payload.note_ids:
        if nid not in requested_ids:
            requested_ids.append(nid)
    if not requested_ids and payload.note_id is not None:
        requested_ids = [payload.note_id]

    target_notes: list[DBNote] = []
    if requested_ids:
        found = db.query(DBNote).filter(DBNote.id.in_(requested_ids)).all()
        by_id = {n.id: n for n in found}
        missing = [nid for nid in requested_ids if nid not in by_id]
        if missing:
            raise HTTPException(status_code=404, detail="Note not found")
        target_notes = [by_id[nid] for nid in requested_ids]

    own_tags = tags_or_422(db, payload.tags or [])
    raw_item = _build_raw_question_item(payload, "manual")

    try:
        validated = validate_questions([raw_item], "manual")
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Invalid question payload: {exc}")

    added, is_dup = append_first_class_question(
        db, target_notes, validated[0], tags=own_tags
    )
    if is_dup or added is None:
        raise HTTPException(status_code=409, detail="A very similar question already exists.")

    primary = target_notes[0] if target_notes else None
    return {
        "ok": True,
        "question": added.model_dump(),
        "total_for_note": len(primary.question_ids or []) if primary else 0,
    }


@router.put("/questions/{question_id}/links")
def update_question_links_endpoint(
    question_id: str,
    payload: QuestionLinksUpdateRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Updates the 0..N notes linked to a question and the tags it keeps when no note is left."""
    requested_ids: list[int] = []
    for nid in payload.note_ids:
        if nid not in requested_ids:
            requested_ids.append(nid)

    target_notes: list[DBNote] = []
    if requested_ids:
        found = (
            db.query(DBNote)
            .filter(DBNote.id.in_(requested_ids), DBNote.user_id == current_user.id)
            .all()
        )
        by_id = {n.id: n for n in found}
        missing = [nid for nid in requested_ids if nid not in by_id]
        if missing:
            raise HTTPException(status_code=404, detail="Target note not found")
        target_notes = [by_id[nid] for nid in requested_ids]

    updated = update_question_links(db, question_id, target_notes, tags=None if payload.tags is None else tags_or_422(db, payload.tags))
    if updated is None:
        raise HTTPException(status_code=404, detail="Question not found")

    return {
        "ok": True,
        "question": updated.model_dump(mode="json"),
    }


@router.get("/notes/{note_id}/questions")
def list_note_questions(
    note_id: int,
    db: Session = Depends(get_db),
):
    """Lists all centralized question bank items owned by a specific note."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    questions = get_questions_for_note(db, note)
    return {
        "note_id": note.id,
        "questions": [q.model_dump() for q in questions],
    }


@router.get("/notes/{note_id}/questions/export")
def export_note_questions(
    note_id: int,
    format: str = Query("csv", pattern="^(csv|md)$"),
    answers: bool = True,
    db: Session = Depends(get_db),
):
    """Exports a note's questions as CSV (spreadsheet / Anki import) or a Markdown exam."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    questions = get_questions_for_note(db, note)
    title = note.title or f"note-{note.id}"
    if format == "csv":
        body, media, ext = to_csv(questions), "text/csv; charset=utf-8", "csv"
    else:
        body, media, ext = to_markdown(questions, title, with_answers=answers), "text/markdown; charset=utf-8", "md"
    filename = quote(f"{title}-questions.{ext}")
    return Response(
        content=body,
        media_type=media,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}"},
    )


@router.put("/notes/{note_id}/questions/{question_id}")
def update_note_question(
    note_id: int,
    question_id: str,
    payload: QuestionPayloadBase,
    db: Session = Depends(get_db),
):
    """Updates an existing question owned by `note_id` in the SQLite question bank."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    existing = next((q for q in get_questions_for_note(db, note) if q.id == question_id), None)
    if not existing:
        raise HTTPException(status_code=404, detail="Question not found for this note")

    raw_item = _build_raw_question_item(payload, existing.source)
    try:
        validated = validate_questions([raw_item], existing.source)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Invalid question payload: {exc}")

    updated = update_question_for_note(db, note, question_id, validated[0])
    if not updated:
        raise HTTPException(status_code=404, detail="Question not found for this note")

    return {"ok": True, "question": updated.model_dump()}


@router.delete("/notes/{note_id}/questions/{question_id}")
def delete_note_question(
    note_id: int,
    question_id: str,
    db: Session = Depends(get_db),
):
    """Deletes a question owned by `note_id` from the SQLite question bank and cleans mastery state."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    if not delete_question_for_note(db, note, question_id):
        raise HTTPException(status_code=404, detail="Question not found for this note")

    db.query(DBQuestionMastery).filter(
        DBQuestionMastery.note_id == note.id,
        DBQuestionMastery.question_id == question_id,
    ).delete(synchronize_session=False)
    db.commit()

    return {
        "ok": True,
        "deleted_id": question_id,
        "total_for_note": len(note.question_ids or []),
    }


@router.post("/notes/{note_id}/questions/{question_id}/unlink")
def unlink_note_question(
    note_id: int,
    question_id: str,
    db: Session = Depends(get_db),
):
    """Detaches a question from `note_id` into the unlinked pool without deleting it or its mastery."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    if not unlink_single_question_from_note(db, note, question_id):
        raise HTTPException(status_code=404, detail="Question not found for this note")

    return {
        "ok": True,
        "unlinked_id": question_id,
        "total_for_note": len(note.question_ids or []),
    }


@router.get("/questions/unlinked")
def list_unlinked_questions_endpoint(
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Lists all unlinked questions (owner_note_id is None), self-healing dangling orphans."""
    items = list_unlinked_questions(db)
    qids = [q.id for q in items if q.id]
    mastery_by_qid: dict[str, int] = {}
    if qids:
        rows = (
            db.query(DBQuestionMastery.question_id, DBQuestionMastery.mastery_score)
            .filter(
                DBQuestionMastery.user_id == current_user.id,
                DBQuestionMastery.question_id.in_(qids),
            )
            .all()
        )
        for qid, score in rows:
            mastery_by_qid[qid] = int(score or 0)

    serialized = []
    for q in items:
        d = q.model_dump()
        if q.id and q.id in mastery_by_qid:
            d["mastery_score"] = mastery_by_qid[q.id]
        serialized.append(d)

    return {
        "count": len(serialized),
        "questions": serialized,
    }


@router.post("/questions/unlinked/reassign")
def reassign_unlinked_questions_endpoint(
    payload: UnlinkedReassignRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Assigns selected unlinked questions to an existing target note and migrates mastery/attempt note_id."""
    target_note = (
        db.query(DBNote)
        .filter(DBNote.id == payload.target_note_id, DBNote.user_id == current_user.id)
        .first()
    )
    if not target_note:
        raise HTTPException(status_code=404, detail="Target note not found")

    reassigned, skipped = reassign_unlinked_questions(db, target_note, payload.question_ids)
    return {
        "ok": True,
        "reassigned_count": len(reassigned),
        "skipped_count": skipped,
        "target_note_id": target_note.id,
        "total_for_note": len(target_note.question_ids or []),
    }


@router.post("/questions/unlinked/delete")
def delete_unlinked_questions_endpoint(
    payload: UnlinkedDeleteRequest,
    db: Session = Depends(get_db),
):
    """Permanently deletes selected unlinked questions from the SQLite question bank and clears mastery state."""
    deleted = delete_unlinked_questions(db, payload.question_ids)
    return {
        "ok": True,
        "deleted_count": deleted,
    }


def _apply_question_attempt(
    db: Session,
    user_id: int,
    payload: QuestionAttemptRequest,
    now_iso: str,
) -> DBQuestionMastery:
    """Grades the attempt (four-level rating, else right = 3 / wrong = 1) with FSRS and reschedules the question."""
    mastery = (
        db.query(DBQuestionMastery)
        .filter(
            DBQuestionMastery.user_id == user_id,
            DBQuestionMastery.question_id == payload.question_id,
        )
        .first()
    )
    if not mastery:
        mastery = DBQuestionMastery(
            user_id=user_id,
            note_id=payload.note_id,
            question_id=payload.question_id,
            difficulty_stars=payload.difficulty_stars,
            mastery_score=0,
            attempts=0,
            correct_count=0,
            last_practiced_at=None,
            next_review_date=None,
        )
        db.add(mastery)
    else:
        if payload.note_id is not None and mastery.note_id is None:
            mastery.note_id = payload.note_id
        if payload.difficulty_stars is not None:
            mastery.difficulty_stars = payload.difficulty_stars

    prev_stability, prev_difficulty, prev_practiced_at = (
        mastery.stability,
        mastery.difficulty,
        mastery.last_practiced_at,
    )
    grade = attempt_grade(payload.is_correct, payload.mastery_rating)
    if grade is not None:
        _grade_question(
            mastery,
            grade,
            now_iso,
            stability=prev_stability,
            difficulty=prev_difficulty,
            last_practiced_at=prev_practiced_at,
        )

    if not payload.update_only:
        mastery.attempts = int(mastery.attempts or 0) + 1
        if grade is not None and grade >= GRADE_GOOD:
            mastery.correct_count = int(mastery.correct_count or 0) + 1
        db.add(
            DBQuestionAttempt(
                user_id=user_id,
                note_id=payload.note_id,
                question_id=payload.question_id,
                difficulty_stars=payload.difficulty_stars,
                is_correct=payload.is_correct,
                mastery_rating=payload.mastery_rating,
                mode=payload.mode,
                created_at=now_iso,
                prev_stability=prev_stability,
                prev_difficulty=prev_difficulty,
                prev_practiced_at=prev_practiced_at,
            )
        )
    return mastery


def _replay_attempts(mastery: DBQuestionMastery, attempts: list[DBQuestionAttempt]) -> None:
    """Re-grades `attempts` (time order) from the state before the first one and stores the result."""
    first = attempts[0]
    state = (first.prev_stability, first.prev_difficulty, first.prev_practiced_at)
    for attempt in attempts:
        attempt.prev_stability, attempt.prev_difficulty, attempt.prev_practiced_at = state
        grade = attempt_grade(attempt.is_correct, attempt.mastery_rating)
        if grade is not None:
            _grade_question(
                mastery,
                grade,
                attempt.created_at,
                stability=state[0],
                difficulty=state[1],
                last_practiced_at=state[2],
            )
            state = (mastery.stability, mastery.difficulty, mastery.last_practiced_at)


def _attempts_from(db: Session, user_id: int, question_id: str, start: str) -> list[DBQuestionAttempt]:
    return (
        db.query(DBQuestionAttempt)
        .filter(
            DBQuestionAttempt.user_id == user_id,
            DBQuestionAttempt.question_id == question_id,
            DBQuestionAttempt.created_at >= start,
        )
        .order_by(DBQuestionAttempt.created_at.asc(), DBQuestionAttempt.id.asc())
        .all()
    )


def apply_offline_attempt(db: Session, user_id: int, payload: QuestionAttemptRequest, at: str) -> None:
    """Records an attempt made at `at`, possibly before attempts already stored: those are re-graded after it.

    Does not commit. A question deleted meanwhile keeps the attempt (statistics) but gets no mastery row.
    """
    if payload.note_id is not None and db.get(DBNote, payload.note_id) is None:
        payload = payload.model_copy(update={"note_id": None})
    # `temp_...` ids belong to questions that were never saved in the bank.
    if not payload.question_id.startswith("temp_") and get_question(db, payload.question_id) is None:
        db.add(
            DBQuestionAttempt(
                user_id=user_id,
                created_at=at,
                **payload.model_dump(exclude={"update_only"}),
            )
        )
        db.flush()
        return
    later = _attempts_from(db, user_id, payload.question_id, at)
    before = (later[0].prev_stability, later[0].prev_difficulty, later[0].prev_practiced_at) if later else None
    _apply_question_attempt(db, user_id, payload, at)
    db.flush()
    if before is None:
        return
    mastery = db.query(DBQuestionMastery).filter_by(user_id=user_id, question_id=payload.question_id).one()
    known = {a.id for a in later}
    added = [a for a in _attempts_from(db, user_id, payload.question_id, at) if a.id not in known]
    for attempt in added:
        attempt.prev_stability, attempt.prev_difficulty, attempt.prev_practiced_at = before
    _replay_attempts(mastery, added + later)
    db.flush()


def apply_offline_blanks(db: Session, user_id: int, question_id: str, user_blanks: list[str], at: str) -> bool:
    """「算我答對」 pressed at `at`: the wrong attempt before it becomes right. Does not commit; False = question gone."""
    question, _ = append_blank_aliases(db, question_id, user_blanks, commit=False)
    if question is None:
        return False
    attempt = (
        db.query(DBQuestionAttempt)
        .filter(
            DBQuestionAttempt.user_id == user_id,
            DBQuestionAttempt.question_id == question_id,
            DBQuestionAttempt.created_at <= at,
        )
        .order_by(DBQuestionAttempt.created_at.desc(), DBQuestionAttempt.id.desc())
        .first()
    )
    if attempt is None:
        payload = QuestionAttemptRequest(
            question_id=question_id,
            note_id=question.owner_note_id,
            difficulty_stars=question.difficulty,
            is_correct=True,
        )
        apply_offline_attempt(db, user_id, payload, at)
        return True
    mastery = db.query(DBQuestionMastery).filter_by(user_id=user_id, question_id=question_id).first()
    if mastery is not None and attempt.is_correct is False:
        attempt.is_correct = True
        attempt.mastery_rating = None
        mastery.correct_count = int(mastery.correct_count or 0) + 1
        db.flush()
        following = _attempts_from(db, user_id, question_id, attempt.created_at)
        _replay_attempts(mastery, [attempt, *(a for a in following if a.id != attempt.id)])
    db.flush()
    return True


@router.post("/questions/attempt")
def record_question_attempt(
    payload: QuestionAttemptRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Records a per-question attempt and reschedules the question with FSRS (`next_review_date`, 0-6 mastery)."""
    now_iso = datetime.now().isoformat()
    mastery = _apply_question_attempt(db, current_user.id, payload, now_iso)
    db.commit()
    db.refresh(mastery)
    return {
        "ok": True,
        "question_id": payload.question_id,
        "mastery_score": mastery.mastery_score,
        "attempts": mastery.attempts,
        "correct_count": mastery.correct_count,
        "last_practiced_at": mastery.last_practiced_at,
        "next_review_date": mastery.next_review_date,
    }


@router.post("/questions/attempts/batch")
def record_question_attempts_batch(
    payload: BatchQuestionAttemptsRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Batch-commits a quiz session's attempts atomically on user submission."""
    now_iso = datetime.now().isoformat()
    updated_mastery: dict[str, DBQuestionMastery] = {}
    for item in payload.items:
        m = _apply_question_attempt(db, current_user.id, item, now_iso)
        updated_mastery[item.question_id] = m
    db.commit()
    for m in updated_mastery.values():
        db.refresh(m)
    return {
        "ok": True,
        "recorded": len(payload.items),
        "mastery": {
            qid: _mastery_dict(m)
            for qid, m in updated_mastery.items()
        },
    }


@router.post("/questions/{question_id}/blanks/accept")
def accept_fill_in_blank_aliases(
    question_id: str,
    payload: FillInBlankAcceptRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """
    Marks a revealed fill_in_blank answer as correct, adjusts the latest attempt & mastery,
    and saves non-matching user answers as `|`-separated aliases on `q.blanks`.
    """
    updated_q, added_aliases = append_blank_aliases(db, question_id, payload.user_blanks)
    if updated_q is None:
        raise HTTPException(status_code=404, detail="Fill-in-blank question not found")

    now_iso = datetime.now().isoformat()
    mastery = (
        db.query(DBQuestionMastery)
        .filter(
            DBQuestionMastery.user_id == current_user.id,
            DBQuestionMastery.question_id == question_id,
        )
        .first()
    )
    latest_attempt = (
        db.query(DBQuestionAttempt)
        .filter(
            DBQuestionAttempt.user_id == current_user.id,
            DBQuestionAttempt.question_id == question_id,
        )
        .order_by(DBQuestionAttempt.id.desc())
        .first()
    )

    if mastery is None:
        mastery = DBQuestionMastery(
            user_id=current_user.id,
            note_id=updated_q.owner_note_id,
            question_id=question_id,
            difficulty_stars=updated_q.difficulty,
            mastery_score=0,
            attempts=1,
            correct_count=1,
            last_practiced_at=None,
            next_review_date=None,
        )
        db.add(mastery)
        db.add(
            DBQuestionAttempt(
                user_id=current_user.id,
                note_id=updated_q.owner_note_id,
                question_id=question_id,
                difficulty_stars=updated_q.difficulty,
                is_correct=True,
                mastery_rating=None,
                mode="quiz",
                created_at=now_iso,
            )
        )
        _grade_question(mastery, GRADE_GOOD, now_iso, stability=None, difficulty=None, last_practiced_at=None)
    else:
        # Re-grade the latest attempt as 記得 (3) from the state it started from, so the wrong grade is undone.
        # An attempt already counted as right is left alone.
        prev = None
        if latest_attempt is not None and latest_attempt.is_correct is False:
            latest_attempt.is_correct = True
            mastery.correct_count = int(mastery.correct_count or 0) + 1
            prev = (latest_attempt.prev_stability, latest_attempt.prev_difficulty, latest_attempt.prev_practiced_at)
        elif latest_attempt is None:
            mastery.attempts = int(mastery.attempts or 0) + 1
            mastery.correct_count = int(mastery.correct_count or 0) + 1
            prev = (mastery.stability, mastery.difficulty, mastery.last_practiced_at)
        if prev is not None:
            _grade_question(
                mastery, GRADE_GOOD, now_iso, stability=prev[0], difficulty=prev[1], last_practiced_at=prev[2]
            )

    db.commit()
    db.refresh(mastery)
    return {
        "ok": True,
        "question": updated_q.model_dump(mode="json"),
        "added_aliases": added_aliases,
        "mastery": _mastery_dict(mastery),
    }


@router.get("/questions/mastery")
def get_question_mastery(
    note_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Returns per-question mastery records for the current user (optionally filtered by note_id)."""
    query = db.query(DBQuestionMastery).filter(DBQuestionMastery.user_id == current_user.id)
    if note_id is not None:
        query = query.filter(DBQuestionMastery.note_id == note_id)
    rows = query.all()
    return {
        "mastery": {
            row.question_id: _mastery_dict(row)
            for row in rows
        }
    }


# ---------------------------------------------------------------------------
# Question Bank: note-independent management (list / edit / delete / batch)
# Static paths are registered before `/questions/{question_id}`.
# ---------------------------------------------------------------------------


@router.get("/questions", response_model=QuestionBankListResponse)
def list_question_bank(
    tag: list[str] = Query(default_factory=list),
    note_id: list[int] = Query(default_factory=list),
    link: QuestionBankLinkFilter = "all",
    type: list[str] = Query(default_factory=list),
    difficulty: list[int] = Query(default_factory=list),
    mastery: QuestionBankMasteryFilter = "all",
    status: QuestionBankStatusFilter = "all",
    q: Optional[str] = None,
    sort: QuestionBankSort = "newest",
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Lists the whole question bank with filters (tag, note, link state, type, difficulty, mastery, status, text)."""
    return query_question_bank(
        db,
        current_user.id,
        tags=tag,
        note_ids=note_id,
        link=link,
        types=type,
        difficulties=difficulty,
        mastery=mastery,
        status=status,
        search=q,
        sort=sort,
    )


@router.get("/questions/export")
def export_question_bank(
    format: str = Query("json", pattern="^(json|csv|md)$"),
    answers: bool = True,
    db: Session = Depends(get_db),
):
    """Exports the whole question bank (JSON for Vault backup, CSV for spreadsheets/Anki, Markdown exam)."""
    questions = load_question_bank(db)
    if format == "json":
        import json as _json

        body = _json.dumps(
            {"version": 2, "questions": [q.model_dump(mode="json") for q in questions]},
            ensure_ascii=False,
            indent=2,
        )
        media, ext = "application/json; charset=utf-8", "json"
    elif format == "csv":
        body, media, ext = to_csv(questions), "text/csv; charset=utf-8", "csv"
    else:
        body, media, ext = to_markdown(questions, "Question Bank", with_answers=answers), "text/markdown; charset=utf-8", "md"
    filename = quote(f"mentorion-questions.{ext}")
    return Response(
        content=body,
        media_type=media,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}"},
    )


@router.post("/questions/batch/update", response_model=QuestionBatchResponse)
def batch_update_question_bank(
    payload: QuestionBatchUpdateRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """Moves many questions at once: set tags (unlinked questions only) and/or set/add/remove linked notes."""
    target_notes: Optional[list[DBNote]] = None
    if payload.note_ids is not None:
        requested = list(dict.fromkeys(payload.note_ids))
        found = (
            db.query(DBNote)
            .filter(DBNote.id.in_(requested), DBNote.user_id == current_user.id)
            .all()
            if requested
            else []
        )
        by_id = {n.id: n for n in found}
        if any(nid not in by_id for nid in requested):
            raise HTTPException(status_code=404, detail="Target note not found")
        target_notes = [by_id[nid] for nid in requested]
        if payload.link_mode != "set" and not target_notes:
            raise HTTPException(status_code=422, detail="note_ids is required for add/remove")

    tags = None if payload.tags is None else tags_or_422(db, payload.tags)
    updated = batch_update_questions(
        db,
        payload.question_ids,
        tags=tags,
        target_notes=target_notes,
        link_mode=payload.link_mode,
    )
    skipped = sum(1 for q in updated if q.note_ids) if tags is not None else 0
    return QuestionBatchResponse(updated_count=len(updated), tags_skipped_count=skipped)


@router.post("/questions/batch/status", response_model=QuestionBatchResponse)
def batch_update_question_status(
    payload: QuestionStatusUpdateRequest,
    db: Session = Depends(get_db),
):
    """複習中 / 封存 for one or many questions. Archived questions leave every quiz pool; mastery is kept."""
    return QuestionBatchResponse(updated_count=set_question_status(db, payload.question_ids, payload.status))


@router.post("/questions/batch/delete", response_model=QuestionBatchResponse)
def batch_delete_question_bank(
    payload: QuestionBatchDeleteRequest,
    db: Session = Depends(get_db),
):
    """Permanently deletes many questions (linked or not) with their links and mastery state."""
    return QuestionBatchResponse(deleted_count=delete_questions(db, payload.question_ids))


@router.get("/questions/{question_id}")
def get_bank_question(question_id: str, db: Session = Depends(get_db)):
    """Returns one question from the bank."""
    q = get_question(db, question_id)
    if q is None:
        raise HTTPException(status_code=404, detail="Question not found")
    return {"question": q.model_dump(mode="json")}


@router.put("/questions/{question_id}")
def update_bank_question(
    question_id: str,
    payload: QuestionContentUpdateRequest,
    db: Session = Depends(get_db),
):
    """Edits a question's content (prompt, options, answer, explanation, ...) whether linked or not."""
    existing = get_question(db, question_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Question not found")
    raw_item = _build_raw_question_item(payload, existing.source)
    try:
        validated = validate_questions([raw_item], existing.source)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Invalid question payload: {exc}")
    updated = update_question_content(db, question_id, validated[0], tags=None if payload.tags is None else tags_or_422(db, payload.tags))
    if updated is None:
        raise HTTPException(status_code=404, detail="Question not found")
    return {"ok": True, "question": updated.model_dump(mode="json")}


@router.delete("/questions/{question_id}")
def delete_bank_question(question_id: str, db: Session = Depends(get_db)):
    """Permanently deletes one question (linked or not) with its links and mastery state."""
    if not delete_question(db, question_id):
        raise HTTPException(status_code=404, detail="Question not found")
    return {"ok": True, "deleted_id": question_id}
