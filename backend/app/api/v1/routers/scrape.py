from __future__ import annotations

from fastapi import APIRouter

from ....domain.parser import format_note_to_markdown
from ....schemas.error import ErrorResponse
from ....schemas.note import Note, NoteRequest
from ..dependencies import note_service

router = APIRouter()


@router.post(
    "/notes/scrape",
    response_model=Note,
    responses={429: {"model": ErrorResponse}},
)
async def scrape_note(request: NoteRequest) -> Note:
    return await note_service.create_note_from_url(request.url)


@router.post(
    "/notes/parse",
    response_model=Note,
    responses={429: {"model": ErrorResponse}},
)
def parse_note(request: NoteRequest) -> Note:
    return note_service.parse_note_content(request.raw_content)


@router.post(
    "/notes/generate-questions",
    response_model=Note,
    responses={429: {"model": ErrorResponse}},
)
def generate_questions(note: Note) -> Note:
    return note_service.generate_questions(note)


@router.post(
    "/notes/format",
    responses={429: {"model": ErrorResponse}},
)
def format_note(note: Note) -> dict:
    markdown_content = format_note_to_markdown(note)
    return {"markdown": markdown_content}
