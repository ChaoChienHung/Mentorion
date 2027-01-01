"""Folder layout of Mentorion's own notes: `library/<slug>/index.md`, with pictures in `img/` beside it.

Notes written before 2026-12-28 are flat `library/<slug>.md` files. They keep working; this moves them:

    python -m backend.app.domain.library_layout          # show what would move
    python -m backend.app.domain.library_layout --apply
"""
from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import quote, unquote

from sqlalchemy.orm import Session

from ..db.models import Note as DBNote, NoteQuestion
from .schema_source import is_path_within_dir

NOTE_FILE = "index.md"
IMAGE_DIR = "img"

# Pictures a note may show. Anything else next to the note stays unreadable.
NOTE_FILE_TYPES: Dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
}

_PICTURE = re.compile(r"!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))")


def find_note_file(note_file: Optional[str], relative: str) -> Optional[Path]:
    """The picture `relative` in the note's own folder; None when missing, hidden, outside it or another type."""
    if not note_file or Path(relative).suffix.lower() not in NOTE_FILE_TYPES:
        return None
    folder = Path(note_file).expanduser().parent
    target = folder / relative
    if any(part.startswith(".") for part in Path(relative).parts) or not is_path_within_dir(str(target), folder):
        return None
    return target.resolve() if target.is_file() else None


def find_linked_note_file(db: Session, note: DBNote, relative: str) -> Optional[Path]:
    """Like `find_note_file`, then the notes that share a question with this one.

    A question linked to several notes shows its pictures under the first one, but they may live in another's folder.
    """
    target = find_note_file(note.file_path, relative)
    if target is not None:
        return target
    shared = db.query(NoteQuestion.question_id).filter(NoteQuestion.note_id == note.id)
    others = (
        db.query(DBNote.file_path)
        .join(NoteQuestion, NoteQuestion.note_id == DBNote.id)
        .filter(NoteQuestion.question_id.in_(shared), DBNote.id != note.id, DBNote.user_id == note.user_id)
        .distinct()
        .order_by(DBNote.id)
    )
    return next((found for (path,) in others if (found := find_note_file(path, relative))), None)


def note_pictures(note_id: int, note_files: List[Optional[str]], content: str) -> List[Dict[str, str]]:
    """URL and version of every picture the text shows, so a device can keep them for offline use.

    `note_files` are the notes to look in, in order: the note itself, or every note a question is linked to.

    URLs are spelled like the frontend's (`noteFileUrl` in `utils/markdown.ts`); the version changes with the file.
    """
    found: Dict[str, str] = {}
    for angled, plain in _PICTURE.findall(content or ""):
        link = (angled or plain).strip()
        if re.match(r"(?:[a-z][a-z0-9+.-]*:|[/\\#])", link, re.IGNORECASE):
            continue
        parts = [unquote(p) for p in re.sub(r"[?#].*$", "", re.sub(r"^\./", "", link)).split("/")]
        target = next((f for path in note_files if (f := find_note_file(path, "/".join(parts)))), None)
        if target is None:
            continue
        info = target.stat()
        path = "/".join(quote(p, safe="!~*'()") for p in parts)
        found[f"/api/library/notes/{note_id}/files/{path}"] = f"{info.st_mtime_ns}-{info.st_size}"
    return [{"url": url, "version": version} for url, version in found.items()]


def new_note_path(library_dir: str | Path, base_slug: str) -> Tuple[str, Path]:
    """Creates a free `<slug>/` with its `img/`, and returns the slug and the path of `index.md`."""
    root = Path(library_dir)
    slug, suffix = base_slug, 2
    while (root / slug).exists() or (root / f"{slug}.md").exists():
        slug, suffix = f"{base_slug}-{suffix}", suffix + 1
    (root / slug / IMAGE_DIR).mkdir(parents=True)
    return slug, root / slug / NOTE_FILE


def image_extension(data: bytes) -> Optional[str]:
    """The file extension for a picture the reader can show, judged by its content; None for anything else."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    head = data[:4096].decode("utf-8", errors="ignore").lstrip("\ufeff \t\r\n")
    if re.match(r"(?:<\?xml[^>]*>|<!--.*?-->|<!DOCTYPE svg[^>]*>|\s)*<svg[\s>]", head, re.DOTALL | re.IGNORECASE):
        return ".svg"
    return None


def save_note_image(note_file: str | Path, name: str, data: bytes) -> str:
    """Saves a picture in the note's `img/` without replacing any file; returns its path relative to the note."""
    extension = image_extension(data)
    if extension is None:
        raise ValueError("Not a PNG, JPEG, GIF, WebP or SVG picture.")
    stem = re.sub(r"[^\w-]+", "-", Path(name).stem).strip("-_")[:60] or "image"
    folder = Path(note_file).expanduser().resolve().parent / IMAGE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    file_name, suffix = f"{stem}{extension}", 2
    while True:
        try:
            with open(folder / file_name, "xb") as out:
                out.write(data)
            return f"{IMAGE_DIR}/{file_name}"
        except FileExistsError:
            file_name, suffix = f"{stem}-{suffix}{extension}", suffix + 1


def move_flat_notes(db: Session, library_dir: str | Path, apply: bool = False) -> List[Tuple[Path, Path]]:
    """Moves each flat note that the database knows into its own folder; the text is not changed."""
    root = Path(library_dir).expanduser().resolve()
    moves: List[Tuple[Path, Path]] = []
    for note in db.query(DBNote).filter(DBNote.file_path.isnot(None)).order_by(DBNote.id).all():
        source = Path(note.file_path).expanduser().resolve()
        if source.parent != root or source.suffix != ".md" or not source.is_file():
            continue
        target = root / source.stem / NOTE_FILE
        if target.parent.exists():
            continue
        moves.append((source, target))
        if not apply:
            continue
        (target.parent / IMAGE_DIR).mkdir(parents=True)
        source.rename(target)
        note.file_path = str(target)
        try:
            db.commit()
        except Exception:
            db.rollback()
            target.rename(source)
            raise
    return moves


if __name__ == "__main__":
    from ..core.config import settings
    from ..db.session import SessionLocal

    apply_moves = "--apply" in sys.argv[1:]
    with SessionLocal() as session:
        for old, new in move_flat_notes(session, settings.LIBRARY_DIR, apply=apply_moves):
            print(f"{'moved' if apply_moves else 'would move'}: {old.name} -> {new.parent.name}/{new.name}")
