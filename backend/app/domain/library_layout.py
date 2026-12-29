"""Folder layout of Mentorion's own notes: `library/<slug>/index.md`, with pictures in `img/` beside it.

Notes written before 2026-12-28 are flat `library/<slug>.md` files. They keep working; this moves them:

    python -m backend.app.domain.library_layout          # show what would move
    python -m backend.app.domain.library_layout --apply
"""
from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import List, Optional, Tuple

from sqlalchemy.orm import Session

from ..db.models import Note as DBNote

NOTE_FILE = "index.md"
IMAGE_DIR = "img"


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
