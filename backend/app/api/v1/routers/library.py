from __future__ import annotations

import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import ValidationError
from sqlalchemy.orm import Session

from ....core.config import settings
from ....core.llm import LLMNotConfiguredError
from ....db.dependency import get_db
from ....db.models import (
    JournalEvent as DBJournalEvent,
    Note as DBNote,
    ReviewLog as DBReviewLog,
    SchemaSource as DBSchemaSource,
    Task as DBTask,
    User as DBUser,
)
from ....domain.library_layout import new_note_path, save_note_image
from ....domain.note_synthesizer import (
    build_note_bridge_prompt,
    generate_structured_note_via_llm,
    parse_pasted_note,
)
from ....domain.question_bank import append_questions_for_note, unlink_questions_for_note
from ....domain.schema_source import (
    MENTORION_NATIVE_ID_PREFIX,
    SCHEMAS_DIR,
    DocumentSchemaMapping,
    FailedSourceDocument,
    ParsedSourceDocument,
    build_mentorion_note_id,
    is_mentorion_native_note,
    is_note_editable,
    is_path_within_dir,
    list_available_schemas,
    load_schema_by_name,
    parse_simple_yaml_frontmatter,
    scan_markdown_source_with_report,
)
from ....domain.tags import list_tags, resolve_tags, sync_tag_definitions, tag_prompt_options
from ....schemas.library import (
    LibraryNoteUpdate,
    MarkReviewedRequest,
    NoteImageResponse,
    PickPathRequest,
    SchemaMappingRequest,
    SchemaSourceCreate,
    UpdateNotePathRequest,
)
from ....schemas.note_ai import (
    LibraryNoteCreate,
    NoteAiGenerateRequest,
    NoteAiParseRequest,
    NoteAiPromptRequest,
    NoteAiPromptResponse,
    NoteAiStructuredResult,
)
from ....schemas.resources import ExternalReviewRecordRequest, ExternalReviewRecordResponse, TrackedSourceItem
from ....schemas.tags import TagListResponse
from ..dependencies import get_current_user_optional
from ....domain.fsrs import MAX_INTERVAL_DAYS, grade_from_sm2
from .helpers import (
    _detach_completions_for_note,
    _review_note,
    note_mastery,
    _record_study_completion,
    _sync_study_completions_for_user,
    _utc_now_iso,
    add_days,
    tags_or_422,
)

router = APIRouter()


def _tags_frontmatter(tags: List[str]) -> List[str]:
    return ["tags:", *(f"  - {t}" for t in tags)] if tags else ["tags: []"]


def _with_listed_tags(db: Session, result: NoteAiStructuredResult) -> NoteAiStructuredResult:
    """Keeps only tags from the tag list; an LLM's invented tags are reported, not fatal."""
    tags, unknown = resolve_tags(db, result.tags)
    warnings = list(result.warnings)
    if unknown:
        warnings.append(f"Ignored tags outside the tag list: {', '.join(unknown)}")
    return result.model_copy(update={"tags": tags, "warnings": warnings})


@router.get("/tags", response_model=TagListResponse)
def get_tags(
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """Tag list for pickers and filters: the synced source's fixed list, or the tags in use without one."""
    return list_tags(db, current_user.id if current_user else 1)


def _build_mapping(req: SchemaMappingRequest) -> DocumentSchemaMapping:
    if req.schema_name and req.schema_name.strip():
        return load_schema_by_name(req.schema_name.strip())
    return DocumentSchemaMapping(
        id_field=req.id_field.strip() or "id",
        title_field=req.title_field.strip() or "title",
        summary_field=req.summary_field.strip() or "summary",
        tags_field=req.tags_field.strip() or "tags",
        review_field=req.review_field.strip() or "review",
        filename_pattern=req.filename_pattern.strip() or "*.md",
    )


@router.get("/schemas")
def get_available_schemas():
    """Returns all file-driven schemas registered under `Mentorion/schemas/`."""
    return {"schemas": list_available_schemas()}


@router.post("/schema-sync/preview")
def preview_schema_sync(payload: SchemaMappingRequest):
    """Preview valid & schema-failed documents from a file or folder using the selected schema."""
    try:
        docs, failed = scan_markdown_source_with_report(
            payload.source_dir,
            mapping=_build_mapping(payload),
            only_fresh=payload.only_fresh,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return {
        "count": len(docs),
        "failed_count": len(failed),
        "documents": [
            {
                "source_doc_id": d.source_doc_id,
                "title": d.title,
                "summary": d.summary,
                "tags": d.tags or [],
                "review_status": d.review_status,
                "rel_path": d.rel_path,
            }
            for d in docs
        ],
        "failed": [{"path": f.path, "reason": f.reason} for f in failed],
    }


@router.post("/schema-sync/import")
def import_schema_sync(
    payload: SchemaMappingRequest,
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """Import valid notes into Mentorion's Library (without auto-creating tasks unless create_tasks=True)."""
    try:
        mapping = _build_mapping(payload)
        # Always scan everything: a reviewed note skipped by `only_fresh` still exists and may have moved.
        all_docs, failed = scan_markdown_source_with_report(payload.source_dir, mapping=mapping)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    docs = [d for d in all_docs if not payload.only_fresh or d.review_status == "fresh"]
    skipped_docs = [d for d in all_docs if payload.only_fresh and d.review_status != "fresh"]
    sync_tag_definitions(db, payload.source_dir, mapping.tags_file)
    unknown_tags: List[dict] = []

    def doc_tags(doc: ParsedSourceDocument) -> List[str]:
        tags, unknown = resolve_tags(db, doc.tags)
        if unknown:
            unknown_tags.append({"path": doc.rel_path, "tags": unknown})
        return tags

    user_id = current_user.id if current_user else 1
    today_str = datetime.now().strftime("%Y-%m-%d")
    now_iso = _utc_now_iso()
    library_dir = settings.LIBRARY_DIR
    created_count = 0
    updated_count = 0

    matched_source = (
        db.query(DBSchemaSource)
        .filter(DBSchemaSource.source_dir == payload.source_dir)
        .first()
    )
    if not matched_source:
        try:
            req_resolved = Path(os.path.expanduser(payload.source_dir)).resolve()
            matched_source = next(
                (
                    src
                    for src in db.query(DBSchemaSource).all()
                    if Path(os.path.expanduser(src.source_dir)).resolve() == req_resolved
                ),
                None,
            )
        except OSError:
            matched_source = None
    matched_source_id = matched_source.id if matched_source else None

    for doc in docs:
        doc_abs_path = doc.abs_path or doc.rel_path
        doc_in_library_dir = is_path_within_dir(doc_abs_path, library_dir)
        doc_id_lower = (doc.source_doc_id or "").strip().lower()

        if not doc_in_library_dir and doc_id_lower.startswith(MENTORION_NATIVE_ID_PREFIX):
            failed.append(
                FailedSourceDocument(
                    path=doc.rel_path,
                    reason=(
                        f"Reserved ID prefix '{MENTORION_NATIVE_ID_PREFIX}' is restricted "
                        f"to Mentorion-native notes (got '{doc.source_doc_id}')."
                    ),
                )
            )
            continue

        existing = (
            db.query(DBNote)
            .filter(
                DBNote.user_id == user_id,
                DBNote.source_doc_id == doc.source_doc_id,
            )
            .first()
        )
        if (
            existing
            and not doc_in_library_dir
            and is_mentorion_native_note(existing.source_doc_id, existing.file_path, library_dir)
        ):
            failed.append(
                FailedSourceDocument(
                    path=doc.rel_path,
                    reason=(
                        f"ID collision with Mentorion-native note '{existing.title}' "
                        f"(source_doc_id='{doc.source_doc_id}'); skipped to prevent overwrite."
                    ),
                )
            )
            continue

        if existing:
            existing.title = doc.title
            existing.content = doc.body
            if doc.tags is not None:
                existing.tags = doc_tags(doc)
            existing.file_path = doc_abs_path
            if matched_source_id and not doc_in_library_dir and existing.source_id is None:
                existing.source_id = matched_source_id
            updated_count += 1
        else:
            note = DBNote(
                user_id=user_id,
                source_id=matched_source_id if not doc_in_library_dir else None,
                source_doc_id=doc.source_doc_id,
                file_path=doc_abs_path,
                title=doc.title,
                content=doc.body,
                tags=doc_tags(doc),
                type="new",
                pattern="C",
                created_at=now_iso,
                first_date=today_str,
            )
            db.add(note)
            db.flush()
            if payload.create_tasks:
                task = DBTask(
                    note_id=note.id,
                    type="new",
                    scheduled_date=today_str,
                    revision_number=0,
                )
                db.add(task)
            created_count += 1

    # Reviewed notes keep their content, but follow moves and tag changes.
    for doc in skipped_docs:
        existing = (
            db.query(DBNote)
            .filter(DBNote.user_id == user_id, DBNote.source_doc_id == doc.source_doc_id)
            .first()
        )
        if existing is None or is_mentorion_native_note(existing.source_doc_id, existing.file_path, library_dir):
            continue
        existing.file_path = doc.abs_path or doc.rel_path
        if doc.tags is not None:
            existing.tags = doc_tags(doc)
    db.flush()

    terminated_missing_tasks = 0
    root_dir = Path(payload.source_dir).expanduser().resolve()
    if root_dir.is_dir():
        candidate_notes = (
            db.query(DBNote)
            .filter(DBNote.user_id == user_id, DBNote.file_path.isnot(None))
            .all()
        )
        for cn in candidate_notes:
            if not cn.file_path:
                continue
            try:
                resolved_fp = Path(cn.file_path).expanduser().resolve()
                in_synced_root = resolved_fp.is_relative_to(root_dir)
            except (ValueError, OSError):
                in_synced_root = False
            if in_synced_root and not resolved_fp.is_file():
                deleted_cnt = (
                    db.query(DBTask)
                    .filter(
                        DBTask.note_id == cn.id,
                        DBTask.is_completed == 0,
                        DBTask.type != "practice",
                    )
                    .delete(synchronize_session=False)
                )
                if deleted_cnt:
                    terminated_missing_tasks += deleted_cnt
                cn.next_review_date = None

    db.commit()
    return {
        "ok": True,
        "created": created_count,
        "updated": updated_count,
        "terminated_missing_tasks": terminated_missing_tasks,
        "unknown_tags": unknown_tags,
        "total": len(docs),
        "failed_count": len(failed),
        "failed": [{"path": f.path, "reason": f.reason} for f in failed],
    }


@router.post("/library/notes", status_code=201)
def create_library_note(
    payload: LibraryNoteCreate,
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """
    Creates a standalone note at `library/<slug>/index.md`, with an `img/` folder for its pictures,
    and indexes it in SQLite (without creating a review task yet). Optionally saves
    structured quiz questions into the centralized question bank.
    """
    user_id = current_user.id if current_user else 1
    today_str = datetime.now().strftime("%Y-%m-%d")
    now_iso = _utc_now_iso()
    clean_title = payload.title.strip()
    if not clean_title:
        raise HTTPException(status_code=400, detail="Note title cannot be empty.")
    clean_tags = tags_or_422(db, payload.tags)

    base_slug = re.sub(r"[^\w\u4e00-\u9fff-]+", "-", clean_title.lower()).strip("-") or "untitled"
    slug, md_path = new_note_path(settings.LIBRARY_DIR, base_slug)

    doc_id = build_mentorion_note_id(slug)
    fm_lines = [
        "---",
        f"id: {doc_id}",
        f'title: "{clean_title.replace(chr(34), chr(39))}"',
        *_tags_frontmatter(clean_tags),
        f"created: {today_str}",
        f"updated: {today_str}",
        "---",
        "",
        payload.content or "",
    ]
    md_path.write_text("\n".join(fm_lines).rstrip() + "\n", encoding="utf-8")

    note = DBNote(
        user_id=user_id,
        source_doc_id=doc_id,
        file_path=str(md_path.resolve()),
        title=clean_title,
        content=payload.content,
        tags=clean_tags,
        type="new",
        pattern="C",
        created_at=now_iso,
        first_date=today_str,
    )
    db.add(note)
    db.commit()
    db.refresh(note)

    questions_added = 0
    questions_skipped = 0
    if payload.questions:
        added_qs, skipped_qs = append_questions_for_note(db, note, payload.questions)
        questions_added = len(added_qs)
        questions_skipped = skipped_qs

    return {
        "id": note.id,
        "title": note.title,
        "tags": note.tags,
        "file_path": note.file_path,
        "source_doc_id": note.source_doc_id,
        "is_editable": True,
        "questions_added": questions_added,
        "questions_skipped": questions_skipped,
    }


@router.post("/library/notes/ai-prompt", response_model=NoteAiPromptResponse)
def build_library_note_ai_prompt(
    payload: NoteAiPromptRequest,
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """Prompt Bridge: builds a copyable note-structuring prompt (+ optional quiz questions) for any external LLM."""
    user_id = current_user.id if current_user else 1
    available_tags, fixed_tags = tag_prompt_options(db, user_id)
    return NoteAiPromptResponse(
        prompt=build_note_bridge_prompt(
            source_material=payload.source_material,
            title_hint=payload.title_hint,
            tags_hint=payload.tags_hint,
            available_tags=available_tags,
            fixed_tags=fixed_tags,
            include_questions=payload.include_questions,
            question_count=payload.question_count,
            question_types=payload.question_types,
            difficulty=payload.difficulty,
            difficulties=payload.difficulties,
            language=payload.language,
            question_language=payload.question_language,
            rules_lang=payload.prompt_language,
            custom_instructions=payload.custom_instructions,
            fact_check=payload.fact_check,
        )
    )


@router.post("/library/notes/ai-parse", response_model=NoteAiStructuredResult)
def parse_library_note_ai_reply(payload: NoteAiParseRequest, db: Session = Depends(get_db)):
    """Prompt Bridge: validates and parses a pasted external LLM reply into a structured note (+ optional questions)."""
    result, issues = parse_pasted_note(
        payload.text,
        fallback_title=payload.fallback_title,
        fallback_tags=payload.fallback_tags,
    )
    if issues or result is None:
        raise HTTPException(
            status_code=422,
            detail={"message": "Reply validation failed.", "issues": issues},
        )
    return _with_listed_tags(db, result)


@router.post("/library/notes/ai-generate", response_model=NoteAiStructuredResult)
def generate_library_note_ai(
    payload: NoteAiGenerateRequest,
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """Uses the active LLM provider's tool calling to structure raw material into a note (+ optional questions)."""
    if not payload.source_material.strip():
        raise HTTPException(status_code=400, detail="Source material cannot be empty.")
    user_id = current_user.id if current_user else 1
    available_tags, fixed_tags = tag_prompt_options(db, user_id)
    try:
        result = generate_structured_note_via_llm(
            source_material=payload.source_material,
            title_hint=payload.title_hint,
            tags_hint=payload.tags_hint,
            available_tags=available_tags,
            fixed_tags=fixed_tags,
            include_questions=payload.include_questions,
            question_count=payload.question_count,
            question_types=payload.question_types,
            difficulty=payload.difficulty,
            difficulties=payload.difficulties,
            language=payload.language,
            question_language=payload.question_language,
            custom_instructions=payload.custom_instructions,
            fact_check=payload.fact_check,
        )
    except (LLMNotConfiguredError, RuntimeError) as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ValidationError as exc:
        raise HTTPException(status_code=502, detail=f"LLM returned invalid structured note: {exc}")
    return _with_listed_tags(db, result)


@router.post("/schema-sync/mark-reviewed")
def mark_source_doc_reviewed(
    payload: MarkReviewedRequest,
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """Record a review event in Mentorion when a linked note is marked reviewed in Nexus."""
    user_id = current_user.id if current_user else 1
    note = (
        db.query(DBNote)
        .filter(
            DBNote.user_id == user_id,
            DBNote.source_doc_id == payload.source_doc_id,
        )
        .first()
    )
    if not note or is_mentorion_native_note(note.source_doc_id, note.file_path, settings.LIBRARY_DIR):
        return {"ok": True, "synced": False, "reason": "note_not_registered"}

    now_iso = _utc_now_iso()
    today_str = datetime.now().strftime("%Y-%m-%d")

    grade = payload.rating if payload.rating is not None else grade_from_sm2(payload.grade)
    pending_task = (
        db.query(DBTask)
        .filter(
            DBTask.note_id == note.id,
            DBTask.is_completed == 0,
            DBTask.is_archived == 0,
            DBTask.type != "practice",
        )
        .order_by(DBTask.scheduled_date.asc())
        .first()
    )
    interval = _review_note(note, grade, today_str)
    note.last_reviewed_at = now_iso
    if pending_task:
        pending_task.is_completed = 1
        pending_task.completed_at = now_iso
        pending_task.user_rating = grade
        _record_study_completion(db, user_id, pending_task, note)
        # Nothing graduates: the next revision follows the new interval.
        note.next_review_date = add_days(today_str, interval)
        db.add(
            DBTask(
                note_id=note.id,
                type="revision",
                scheduled_date=note.next_review_date,
                revision_number=int(pending_task.revision_number or 0) + 1,
                is_completed=0,
                is_archived=0,
            )
        )

    log = DBReviewLog(
        note_id=note.id,
        time=now_iso,
        grade=grade,
        feedback=payload.feedback,
    )
    db.add(log)
    db.add(
        DBJournalEvent(
            user_id=user_id,
            type="review_done",
            title=f"Reviewed: {note.title}",
            remarks=payload.feedback,
            event_date=today_str,
            note_id=note.id,
            created_at=now_iso,
        )
    )
    db.commit()
    return {
        "ok": True,
        "synced": True,
        "note_id": note.id,
        "interval_days": note.interval_days,
        "repetitions": note.repetitions,
    }


@router.get("/schema-sources")
def list_schema_sources(db: Session = Depends(get_db)):
    rows = db.query(DBSchemaSource).order_by(DBSchemaSource.id.asc()).all()
    return {
        "sources": [
            {
                "id": r.id,
                "name": r.name,
                "source_dir": r.source_dir,
                "schema_name": r.schema_name,
                "default_pattern": r.default_pattern,
                "only_fresh": r.only_fresh,
                "enabled": r.enabled,
                "created_at": r.created_at,
            }
            for r in rows
        ]
    }


@router.post("/schema-sources", status_code=201)
def create_schema_source(payload: SchemaSourceCreate, db: Session = Depends(get_db)):
    existing = db.query(DBSchemaSource).filter(DBSchemaSource.source_dir == payload.source_dir).first()
    if existing:
        existing.name = payload.name
        existing.schema_name = payload.schema_name
        existing.default_pattern = payload.default_pattern
        existing.only_fresh = payload.only_fresh
        db.commit()
        db.refresh(existing)
        return {"id": existing.id, "updated": True}

    row = DBSchemaSource(
        name=payload.name,
        source_dir=payload.source_dir,
        schema_name=payload.schema_name,
        default_pattern=payload.default_pattern,
        only_fresh=payload.only_fresh,
        enabled=True,
        created_at=_utc_now_iso(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "updated": False}


@router.delete("/schema-sources/{source_id}")
def delete_schema_source(source_id: int, db: Session = Depends(get_db)):
    row = db.query(DBSchemaSource).filter(DBSchemaSource.id == source_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Schema source not found")
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.get("/integrity/check")
def check_path_integrity(db: Session = Depends(get_db)):
    """Checks whether SQLite note file_paths and schema_sources paths/schemas still exist on disk."""
    missing_notes = []
    for note in db.query(DBNote).all():
        if note.file_path:
            p = Path(os.path.expanduser(note.file_path))
            if not p.is_file():
                missing_notes.append(
                    {
                        "note_id": note.id,
                        "title": note.title,
                        "source_doc_id": note.source_doc_id,
                        "file_path": note.file_path,
                    }
                )

    missing_sources = []
    for src in db.query(DBSchemaSource).all():
        src_path = Path(os.path.expanduser(src.source_dir))
        schema_path = SCHEMAS_DIR / f"{src.schema_name}.json"
        reasons = []
        if not src_path.exists():
            reasons.append(f"Source path missing: {src.source_dir}")
        if not schema_path.is_file():
            reasons.append(f"Schema file missing: schemas/{src.schema_name}.json")
        if reasons:
            missing_sources.append(
                {
                    "source_id": src.id,
                    "name": src.name,
                    "source_dir": src.source_dir,
                    "schema_name": src.schema_name,
                    "reason": "; ".join(reasons),
                }
            )

    return {
        "ok": len(missing_notes) == 0 and len(missing_sources) == 0,
        "missing_notes": missing_notes,
        "missing_sources": missing_sources,
    }


# Pictures a note may show. Anything else next to the note stays unreadable.
_NOTE_FILE_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
}


@router.get("/library/notes/{note_id}/files/{file_path:path}", response_class=FileResponse)
def get_library_note_file(note_id: int, file_path: str, db: Session = Depends(get_db)):
    """Serves a picture, SVG or HTML figure stored in the same folder as the note (read-only)."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    media_type = _NOTE_FILE_TYPES.get(Path(file_path).suffix.lower())
    if not note or not note.file_path or not media_type:
        raise HTTPException(status_code=404, detail="File not found")
    folder = Path(os.path.expanduser(note.file_path)).parent
    target = folder / file_path
    if any(part.startswith(".") for part in Path(file_path).parts) or not is_path_within_dir(str(target), folder) or not target.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(
        target.resolve(),
        media_type=media_type,
        # Opened directly in a tab, an SVG or HTML file could run scripts as Mentorion; `sandbox` stops that.
        headers={
            "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-cache",
        },
    )


MAX_NOTE_IMAGE_BYTES = 20 * 1024 * 1024


@router.post("/library/notes/{note_id}/images", status_code=201, response_model=NoteImageResponse)
async def add_library_note_image(
    note_id: int,
    request: Request,
    name: str = "image",
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """Saves the request body, one picture, into the `img/` folder of a Mentorion-native note."""
    note = (
        db.query(DBNote)
        .filter(DBNote.id == note_id, DBNote.user_id == (current_user.id if current_user else 1))
        .first()
    )
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    if not note.file_path or not is_note_editable(
        note.source_id, note.source_doc_id, note.file_path, settings.LIBRARY_DIR
    ):
        raise HTTPException(status_code=403, detail="Pictures can only be added to Mentorion's own notes.")
    # A web page elsewhere cannot send this type without the browser asking Mentorion first.
    if not request.headers.get("content-type", "").startswith("image/"):
        raise HTTPException(status_code=415, detail="Send the picture with an image/* content type.")
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_NOTE_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="Pictures can be up to 20 MB.")
    try:
        return NoteImageResponse(path=save_note_image(note.file_path, name, bytes(data)))
    except ValueError as e:
        raise HTTPException(status_code=415, detail=str(e)) from e


@router.patch("/library/notes/{note_id}")
def update_library_note(
    note_id: int,
    payload: LibraryNoteUpdate,
    db: Session = Depends(get_db),
    current_user: Optional[DBUser] = Depends(get_current_user_optional),
):
    """
    Updates a Mentorion-native note's title, tags, and/or content in SQLite
    and its paired file inside `LIBRARY_DIR`, while keeping external vaults read-only.
    """
    user_id = current_user.id if current_user else 1
    note = (
        db.query(DBNote)
        .filter(DBNote.id == note_id, DBNote.user_id == user_id)
        .first()
    )
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    if not is_note_editable(
        note.source_id,
        note.source_doc_id,
        note.file_path,
        settings.LIBRARY_DIR,
    ):
        raise HTTPException(
            status_code=403,
            detail="External vault notes are read-only in Mentorion. Edit the source file in your external vault and re-sync.",
        )

    if payload.title is not None:
        clean_title = payload.title.strip()
        if not clean_title:
            raise HTTPException(status_code=400, detail="Note title cannot be empty.")
        note.title = clean_title
    if payload.tags is not None:
        note.tags = tags_or_422(db, payload.tags)
    if payload.content is not None:
        note.content = payload.content

    if note.file_path and is_path_within_dir(note.file_path, settings.LIBRARY_DIR):
        md_path = Path(os.path.expanduser(note.file_path)).resolve()
        existing_fm: dict = {}
        if md_path.is_file():
            existing_fm, _ = parse_simple_yaml_frontmatter(md_path.read_text(encoding="utf-8"))
        today_str = datetime.now().strftime("%Y-%m-%d")
        fm_id = str(existing_fm.get("id") or note.source_doc_id or build_mentorion_note_id(note.title)).strip()
        fm_created = str(existing_fm.get("created") or note.first_date or today_str).strip()
        fm_lines = [
            "---",
            f"id: {fm_id}",
            f'title: "{note.title.replace(chr(34), chr(39))}"',
            *_tags_frontmatter(note.tags or []),
            f"created: {fm_created}",
            f"updated: {today_str}",
            "---",
            "",
            note.content or "",
        ]
        md_path.parent.mkdir(parents=True, exist_ok=True)
        md_path.write_text("\n".join(fm_lines).rstrip() + "\n", encoding="utf-8")

    db.commit()
    db.refresh(note)
    return {
        "id": note.id,
        "title": note.title,
        "tags": note.tags,
        "content": note.content,
        "file_path": note.file_path,
        "source_doc_id": note.source_doc_id,
        "is_editable": True,
    }


@router.patch("/library/notes/{note_id}/path")
def update_library_note_path(
    note_id: int,
    payload: UpdateNotePathRequest,
    db: Session = Depends(get_db),
):
    """Updates the file_path of a moved note and refreshes its content if the new path exists."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    new_path = Path(os.path.expanduser(payload.file_path)).resolve()
    if not new_path.is_file():
        raise HTTPException(status_code=400, detail=f"File not found: {payload.file_path}")

    _, body = parse_simple_yaml_frontmatter(new_path.read_text(encoding="utf-8"))
    note.file_path = str(new_path)
    note.content = body
    db.commit()
    return {"ok": True, "note_id": note.id, "file_path": note.file_path}


@router.delete("/library/notes/{note_id}")
def delete_library_note(note_id: int, db: Session = Depends(get_db)):
    """Deletes a stale note (and all linked Revision/Practice tasks) from Mentorion SQLite while preserving study completions and unlinking its questions."""
    note = db.query(DBNote).filter(DBNote.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    _sync_study_completions_for_user(db, note.user_id)
    _detach_completions_for_note(db, note.id)
    unlinked_questions = unlink_questions_for_note(db, note)
    db.query(DBTask).filter(DBTask.note_id == note.id).delete(synchronize_session=False)
    db.delete(note)
    db.commit()
    return {"ok": True, "unlinked_questions": unlinked_questions}


@router.post("/fs/pick")
def pick_local_global_path(payload: PickPathRequest):
    """Opens a native macOS Finder picker to return an exact global file or folder path."""
    if sys.platform != "darwin":
        raise HTTPException(
            status_code=501,
            detail="Native path picker is currently supported on macOS only; please enter the global path manually.",
        )

    script = (
        'POSIX path of (choose folder with prompt "Select Notes Folder")'
        if payload.mode == "folder"
        else 'POSIX path of (choose file with prompt "Select Markdown Note")'
    )
    proc = subprocess.run(
        ["osascript", "-e", script],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        return {"cancelled": True, "path": None}
    selected = proc.stdout.strip().rstrip("/")
    return {"cancelled": False, "path": selected}


@router.get("/review/tracked-sources", response_model=List[TrackedSourceItem])
def list_tracked_sources(
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """List notes already tracked in Mentorion along with whether they have an active pending review task."""
    notes = db.query(DBNote).filter(DBNote.user_id == current_user.id).all()
    pending_note_ids = {
        row[0]
        for row in db.query(DBTask.note_id)
        .filter(DBTask.is_completed == 0, DBTask.is_archived == 0)
        .distinct()
        .all()
    }
    return [
        TrackedSourceItem(
            note_id=n.id,
            source_doc_id=n.source_doc_id,
            file_path=n.file_path,
            has_pending_task=n.id in pending_note_ids,
            next_review_date=n.next_review_date,
        )
        for n in notes
        if (n.source_doc_id or n.file_path)
        and not is_mentorion_native_note(n.source_doc_id, n.file_path, settings.LIBRARY_DIR)
    ]


@router.post("/review/record-by-source", response_model=ExternalReviewRecordResponse)
def record_review_by_source(
    payload: ExternalReviewRecordRequest,
    db: Session = Depends(get_db),
    current_user: DBUser = Depends(get_current_user_optional),
):
    """
    Update an EXISTING Mentorion scheduled review by `source_doc_id` or `file_path`.
    Never creates new notes or tasks from external callers: if the note has no active
    scheduled task in Mentorion, treats the action as Practice only.
    """
    today_str = datetime.now().strftime("%Y-%m-%d")
    now_iso = datetime.now().isoformat()

    note = (
        db.query(DBNote)
        .filter(DBNote.source_doc_id == payload.source_doc_id, DBNote.user_id == current_user.id)
        .first()
    )
    if note and is_mentorion_native_note(note.source_doc_id, note.file_path, settings.LIBRARY_DIR):
        note = None
    if not note and payload.file_path:
        norm_suffix = payload.file_path.replace("\\", "/").lstrip("/")
        candidates = db.query(DBNote).filter(DBNote.user_id == current_user.id, DBNote.file_path.isnot(None)).all()
        note = next(
            (
                n
                for n in candidates
                if (n.file_path or "").replace("\\", "/").endswith(norm_suffix)
                and not is_mentorion_native_note(n.source_doc_id, n.file_path, settings.LIBRARY_DIR)
            ),
            None,
        )

    pending_task = (
        db.query(DBTask)
        .filter(DBTask.note_id == note.id, DBTask.is_completed == 0, DBTask.is_archived == 0)
        .order_by(DBTask.scheduled_date.asc(), DBTask.id.asc())
        .first()
        if note
        else None
    )

    if not note or not pending_task:
        return ExternalReviewRecordResponse(
            ok=True,
            scheduled=False,
            note_id=note.id if note else None,
            source_doc_id=payload.source_doc_id,
            mode="practice",
            rating=payload.rating,
            last_reviewed_at=now_iso,
        )

    grade = payload.grade if payload.grade is not None else grade_from_sm2(payload.rating)
    pending_task.is_completed = 1
    pending_task.completed_at = now_iso
    pending_task.user_rating = grade
    _record_study_completion(db, current_user.id, pending_task, note)

    actual_date_str = (payload.actual_date or "").strip() or today_str
    anchor_date = actual_date_str if payload.anchor_option == "A" else pending_task.scheduled_date

    if payload.mode == "custom_date":
        if not payload.next_review_date:
            raise HTTPException(status_code=400, detail="next_review_date (YYYY-MM-DD) is required for custom_date mode.")
        try:
            target_dt = datetime.strptime(payload.next_review_date.strip(), "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="next_review_date must be YYYY-MM-DD.")
        try:
            anchor_dt = datetime.strptime(anchor_date, "%Y-%m-%d")
        except ValueError:
            anchor_dt = datetime.strptime(today_str, "%Y-%m-%d")
        _review_note(note, grade, actual_date_str)
        interval_days = max(1, min(MAX_INTERVAL_DAYS, (target_dt - anchor_dt).days))
        note.interval_days = interval_days
        next_review_date = add_days(anchor_date, interval_days)
    else:
        interval_days = _review_note(note, grade, actual_date_str)
        next_review_date = add_days(anchor_date, interval_days)

    note.last_reviewed_at = now_iso
    note.next_review_date = next_review_date

    existing_next = (
        db.query(DBTask)
        .filter(
            DBTask.note_id == note.id,
            DBTask.id != pending_task.id,
            DBTask.is_completed == 0,
            DBTask.is_archived == 0,
            DBTask.type != "practice",
        )
        .first()
    )
    if not existing_next:
        db.add(
            DBTask(
                note_id=note.id,
                type="revision",
                scheduled_date=next_review_date,
                revision_number=int(pending_task.revision_number or 0) + 1,
                is_completed=0,
            )
        )

    db.add(
        DBReviewLog(
            note_id=note.id,
            time=now_iso,
            grade=grade,
            feedback=f"Recorded via external source ({payload.mode})",
        )
    )
    db.add(
        DBJournalEvent(
            user_id=current_user.id,
            type="review_done",
            title=note.title,
            remarks=f"{payload.mode.upper()} · grade={grade} · next={next_review_date}",
            event_date=actual_date_str,
            note_id=note.id,
            created_at=now_iso,
        )
    )
    db.commit()

    return ExternalReviewRecordResponse(
        ok=True,
        scheduled=True,
        note_id=note.id,
        source_doc_id=payload.source_doc_id,
        mode=payload.mode,
        rating=payload.rating,
        grade=grade,
        last_reviewed_at=now_iso,
        next_review_date=next_review_date,
        interval_days=interval_days,
        ease_factor=note.ease_factor,
        repetitions=note.repetitions,
        stability=note.stability,
        difficulty=note.difficulty,
        mastery_level=note_mastery(note),
    )
