"""Folder layout of Mentorion's own notes: `library/<slug>/index.md`, with pictures in `img/` beside it.

Notes written before 2026-12-28 are flat `library/<slug>.md` files. They keep working; this moves them:

    python -m backend.app.domain.library_layout          # show what would move
    python -m backend.app.domain.library_layout --apply
"""
from __future__ import annotations

import sys
from pathlib import Path
from typing import List, Tuple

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
