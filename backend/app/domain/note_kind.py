"""Whether a note sums up one source ("wiki") or combines several ("synthesis").

The note's file says so with `type: source` / `type: synthesis` in its frontmatter, the words Nexus uses.
It is read from the file each time, so a change in Nexus shows up here and nothing is ever written back.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal, Optional

from .schema_source import parse_simple_yaml_frontmatter

NoteKind = Literal["wiki", "synthesis"]


@lru_cache(maxsize=4096)
def _kind_at(path: str, _modified: int) -> NoteKind:
    # utf-8-sig: some editors put a byte-order mark in front of the frontmatter
    fields, _ = parse_simple_yaml_frontmatter(Path(path).read_text(encoding="utf-8-sig", errors="replace"))
    return "synthesis" if str(fields.get("type") or "").strip().lower() == "synthesis" else "wiki"


def note_kind(file_path: Optional[str]) -> NoteKind:
    """A note without a readable file, or without a known type, is a wiki note."""
    if not file_path:
        return "wiki"
    path = Path(file_path).expanduser()
    try:
        return _kind_at(str(path), path.stat().st_mtime_ns)
    except OSError:
        return "wiki"
