"""Tag list and tag validation.

The list is owned by the synced source (Nexus: `data/ontology/tags.json`) and copied into `tag_definitions`
on every sync; Mentorion never edits it. Without a list, any tag is accepted in slug form.
Linked questions have no tags of their own: they show their owner note's tags (`question_bank.py`).
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from sqlalchemy.orm import Session

from ..db.models import Note as DBNote, TagDefinition as DBTagDefinition
from ..schemas.tags import MAX_TAGS, TagItem, TagListResponse

DEFAULT_TAGS_FILE = "data/ontology/tags.json"
_SEARCH_DEPTH = 8


def slugify_tag(raw: str) -> str:
    return re.sub(r"[^\w]+", "-", raw.strip().lower()).strip("-_")


def raw_tag_values(value: Any) -> List[str]:
    """Frontmatter value (dash list, `[a, b]` or `a, b`) -> trimmed names in order, without duplicates."""
    if isinstance(value, str):
        value = value.strip().removeprefix("[").removesuffix("]").split(",")
    if not isinstance(value, (list, tuple)):
        return []
    out: List[str] = []
    for item in value:
        name = str(item).strip().strip("\"'").lstrip("#").strip()
        if name and name not in out:
            out.append(name)
    return out


def _definitions(db: Session) -> List[DBTagDefinition]:
    return db.query(DBTagDefinition).order_by(DBTagDefinition.position.asc(), DBTagDefinition.id.asc()).all()


def _aliases(definitions: Iterable[DBTagDefinition]) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for d in definitions:
        for name in (d.id, *(d.labels or {}).values()):
            out.setdefault(slugify_tag(str(name)), d.id)
    return out


def resolve_tags(db: Session, value: Any) -> Tuple[List[str], List[str]]:
    """Returns `(tags, unknown)`. Ids and labels of the fixed list both match; at most MAX_TAGS are kept."""
    aliases = _aliases(_definitions(db))
    tags: List[str] = []
    unknown: List[str] = []
    for name in raw_tag_values(value):
        slug = slugify_tag(name)
        tag = aliases.get(slug) if aliases else slug
        if not tag:
            unknown.append(name)
        elif tag not in tags:
            tags.append(tag)
    return tags[:MAX_TAGS], unknown


def validate_tags(db: Session, value: Any) -> List[str]:
    """Strict variant for user input: raises ValueError on tags outside the list or more than MAX_TAGS."""
    if len(raw_tag_values(value)) > MAX_TAGS:
        raise ValueError(f"At most {MAX_TAGS} tags are allowed.")
    tags, unknown = resolve_tags(db, value)
    if unknown:
        raise ValueError(f"Unknown tag(s): {', '.join(unknown)}. Use a tag from the tag list.")
    return tags


def list_tags(db: Session, user_id: int) -> TagListResponse:
    """The fixed list, or the tags in use when no list is defined."""
    counts: Dict[str, int] = {}
    for (tags,) in db.query(DBNote.tags).filter(DBNote.user_id == user_id).all():
        for tag in tags or []:
            counts[tag] = counts.get(tag, 0) + 1
    definitions = _definitions(db)
    items = [
        TagItem(id=d.id, labels=d.labels or {}, description=d.description or "", note_count=counts.pop(d.id, 0))
        for d in definitions
    ]
    items += [TagItem(id=t, note_count=n) for t, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
    return TagListResponse(fixed=bool(definitions), tags=items)


# ---------------------------------------------------------------------------
# Tag list from a synced source
# ---------------------------------------------------------------------------


def find_tags_file(source_path: str, tags_file: str = DEFAULT_TAGS_FILE) -> Optional[Path]:
    """Looks for `tags_file` in the source folder or a parent (a source may be `wiki/` or one note)."""
    start = Path(os.path.expanduser(source_path)).resolve()
    for folder in [start, *start.parents][:_SEARCH_DEPTH]:
        candidate = folder / tags_file
        if candidate.is_file():
            return candidate
    return None


def sync_tag_definitions(db: Session, source_path: str, tags_file: str = DEFAULT_TAGS_FILE) -> int:
    """Copies the source's tag list into the DB (does not commit). An unreadable list changes nothing."""
    path = find_tags_file(source_path, tags_file)
    if path is None:
        return 0
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))["tags"]
        defs = {str(e["id"]).strip(): e for e in entries if str(e["id"]).strip()}
    except (OSError, ValueError, KeyError, TypeError):
        return 0
    if not defs:
        return 0
    origin = str(path)
    rows = {r.id: r for r in db.query(DBTagDefinition).all()}
    for row in rows.values():
        if row.source == origin and row.id not in defs:
            db.delete(row)
    for position, (tag_id, entry) in enumerate(defs.items()):
        row = rows.get(tag_id)
        if row is None:
            row = DBTagDefinition(id=tag_id)
            db.add(row)
        row.labels = {str(k): str(v) for k, v in (entry.get("labels") or {}).items()}
        row.description = str(entry.get("description") or "")
        row.position = position
        row.source = origin
    db.flush()
    return len(defs)


def tag_prompt_options(db: Session, user_id: int) -> Tuple[List[TagItem], bool]:
    """Tags an LLM may choose from, and whether it must stay inside that list."""
    listed = list_tags(db, user_id)
    return listed.tags, listed.fixed
