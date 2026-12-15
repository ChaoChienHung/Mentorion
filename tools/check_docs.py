#!/usr/bin/env python3
"""Check a repository's agent-facing documentation. Python 3.8+ stdlib only.

Portable: Ludwigia keeps the canonical copy at `tools/check_docs.py`; other repos
copy it unchanged into their own `tools/`. Run from anywhere:

    python3 tools/check_docs.py            # check the repo this file lives in
    python3 tools/check_docs.py --root DIR # check another checkout
    python3 tools/check_docs.py --self-test

Checks (each reports `path:line: message`; exit code 1 on any error):

1. links        Relative Markdown links and images in tracked `.md` files point at
                files or folders that exist (URLs, mailto:, and pure `#anchor`
                links are skipped; fenced and inline code is ignored).
2. placeholders Root docs and `docs/` contain no leftover template text: the
                "(Template note — remove before saving" marker, `{{slot}}`, or a
                bracketed `[lowercase placeholder]` that is not a link, checkbox,
                footnote, or callout.
3. size         Root `AGENTS.md` <= 12 KiB and `HANDOFF.md` <= 6 KiB (UTF-8 bytes) by
                default. A repo whose own rules set other limits declares them in
                an optional `tools/check_docs.json`, e.g.
                {"size_limits": {"HANDOFF.md": {"max_tokens": 100000}}}
                (`max_bytes` or `max_tokens`; tokens are estimated as one per CJK
                character plus one per four other characters).
4. todo         In `TODO.md` / `REVIEW.md`, a checked `[x]` item has no unchecked
                `[ ]` sub-item: a broad direction may hold optional sub-items, and it
                is only done when they are.

Files under `--skip` prefixes (default: template sources, whose links and
placeholders are meant for the repo that copies them) are not checked; `node_modules/` and dot-folders are never scanned.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import unquote

SIZE_LIMITS = {"AGENTS.md": {"max_bytes": 12 * 1024}, "HANDOFF.md": {"max_bytes": 6 * 1024}}
CONFIG = Path("tools") / "check_docs.json"
CJK = re.compile(r"[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af\u3040-\u30ff]")
ROOT_DOCS = ("AGENTS.md", "HANDOFF.md", "README.md", "TODO.md", "REVIEW.md")
TODO_FILES = ("TODO.md", "REVIEW.md")
# Template sources keep their placeholders on purpose.
DEFAULT_SKIP = ("data/Toolkit/resources/", "templates/", "docs/templates/")
NEVER_SCAN = ("node_modules", "_floral_dist", "dist", "build", "venv", "__pycache__")

FENCE = re.compile(r"^\s*(```|~~~)")
# A code span closes on a backtick run of the same length (CommonMark).
INLINE_CODE = re.compile(r"(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)")
LINK = re.compile(r"!?\[(?:[^\[\]]|\[[^\]]*\])*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
TEMPLATE_NOTE = re.compile(r"\(Template note\b", re.IGNORECASE)
SLOT = re.compile(r"\{\{[^{}\n]{1,80}\}\}")
# [lowercase placeholder]: words only (no digits, math, or identifiers like
# [doc.slug]), not followed by "(", "[" or ":" (links / reference links).
BRACKET = re.compile(r"(?<![\]\\!])\[([a-z][a-zA-Z ,'/-]{2,80})\](?![(\[:])")
CHECKBOX = re.compile(r"^(\s*)[-*+]\s+\[([ xX])\]\s")


def tracked_markdown(root):
    """Tracked .md files (git), or a filesystem walk outside a git checkout."""
    try:
        out = subprocess.run(
            ["git", "-C", str(root), "ls-files", "-z", "--cached", "--others",
             "--exclude-standard", "*.md"],
            capture_output=True, text=True, check=True,
        ).stdout
        files = [root / p for p in out.split("\0") if p]
    except (OSError, subprocess.CalledProcessError):
        files = list(root.rglob("*.md"))
    keep = []
    for path in files:
        parts = path.relative_to(root).parts
        if any(p.startswith(".") or p in NEVER_SCAN for p in parts[:-1]):
            continue
        if path.is_file():
            keep.append(path)
    return sorted(keep)


def prose_lines(text):
    """Yield (line_no, line) outside fenced code, with inline code blanked."""
    in_fence = None
    for no, line in enumerate(text.splitlines(), 1):
        m = FENCE.match(line)
        if m:
            if in_fence is None:
                in_fence = m.group(1)
            elif m.group(1) == in_fence:
                in_fence = None
            continue
        if in_fence is None:
            yield no, INLINE_CODE.sub(lambda c: " " * len(c.group(0)), line)


def check_links(root, path, text):
    errors = []
    for no, line in prose_lines(text):
        for m in LINK.finditer(line):
            target = m.group(1)
            if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", target) or target.startswith(("#", "//")):
                continue
            target = unquote(target.split("#", 1)[0].split("?", 1)[0])
            if not target:
                continue
            base = root if target.startswith("/") else path.parent
            if not (base / target.lstrip("/")).exists():
                errors.append((path, no, f"broken link: {m.group(1)}"))
    return errors


def check_placeholders(path, text):
    errors = []
    for no, line in prose_lines(text):
        if TEMPLATE_NOTE.search(line):
            errors.append((path, no, "template note left in place"))
        for m in SLOT.finditer(line):
            errors.append((path, no, f"template slot left in place: {m.group(0)}"))
        for m in BRACKET.finditer(line):
            inner = m.group(1).strip()
            if inner in ("x", "") or inner.startswith(("^", "!")):
                continue
            errors.append((path, no, f"placeholder left in place: [{inner}]"))
    return errors


def check_todo_nesting(path, text):
    """A checked item must not have an unchecked descendant."""
    errors = []
    stack = []  # (indent, checked, line_no)
    for no, line in prose_lines(text):
        m = CHECKBOX.match(line)
        if not m:
            if line.strip() and not line.startswith((" ", "\t")):
                stack = []  # a heading or top-level paragraph ends the list
            continue
        indent = len(m.group(1).expandtabs(4))
        checked = m.group(2) in "xX"
        while stack and stack[-1][0] >= indent:
            stack.pop()
        if not checked:
            for _, parent_checked, parent_no in stack:
                if parent_checked:
                    errors.append((path, parent_no,
                                   f"checked item has unchecked sub-item on line {no}"))
                    break
        stack.append((indent, checked, no))
    seen, unique = set(), []
    for err in errors:
        if err[:2] not in seen:
            seen.add(err[:2])
            unique.append(err)
    return unique


def size_limits(root):
    limits = dict(SIZE_LIMITS)
    config = root / CONFIG
    if config.is_file():
        limits.update(json.loads(config.read_text(encoding="utf-8")).get("size_limits", {}))
    return limits


def estimate_tokens(text):
    cjk = len(CJK.findall(text))
    return cjk + (len(text) - cjk + 3) // 4


def check_sizes(root):
    errors = []
    for name, limit in size_limits(root).items():
        path = root / name
        if not path.is_file():
            continue
        data = path.read_bytes()
        if "max_bytes" in limit and len(data) > limit["max_bytes"]:
            errors.append((path, 1, f"{len(data)} bytes exceeds the "
                           f"{limit['max_bytes'] / 1024:g} KiB limit"))
        if "max_tokens" in limit:
            tokens = estimate_tokens(data.decode("utf-8", errors="replace"))
            if tokens > limit["max_tokens"]:
                errors.append((path, 1, f"about {tokens} tokens exceeds the "
                               f"{limit['max_tokens']}-token limit"))
    return errors


def run(root, skip=DEFAULT_SKIP):
    root = Path(root).resolve()
    errors = check_sizes(root)
    for path in tracked_markdown(root):
        rel = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8", errors="replace")
        if rel.startswith(tuple(skip)):
            continue  # template sources: links resolve in the target repo
        errors += check_links(root, path, text)
        if rel in ROOT_DOCS or rel.startswith("docs/"):
            errors += check_placeholders(path, text)
        if rel in TODO_FILES:
            errors += check_todo_nesting(path, text)
    return root, errors


def self_test():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "docs").mkdir()
        (root / "docs" / "ok.md").write_text("# OK\n", encoding="utf-8")
        (root / "README.md").write_text(
            "[ok](docs/ok.md) [gone](docs/missing.md) [web](https://x.y) [a](#top)\n"
            "`[not a link](nope.md)` - [ ] task [x]\n"
            "```\n[fenced](nope.md) [date]\n```\n"
            "Math [x_{min}, x_{max}] [i] [doc.slug], code ```` ```json ```` `{{kept}}`\n"
            "> [!TIP]\n> note[^1]\n", encoding="utf-8")
        (root / "AGENTS.md").write_text("x" * (12 * 1024 + 1), encoding="utf-8")
        (root / "HANDOFF.md").write_text(
            "> (Template note — remove before saving)\n- Updated: [date]. {{slot}}\n",
            encoding="utf-8")
        (root / "TODO.md").write_text(
            "- [x] Broad direction\n  - [x] done step\n  - [ ] open step\n"
            "- [ ] Open direction\n  - [x] done step\n\n## Next\n- [x] Alone\n",
            encoding="utf-8")
        (root / "tools").mkdir()
        (root / "tools" / "check_docs.json").write_text(
            '{"size_limits": {"HANDOFF.md": {"max_tokens": 10}}}', encoding="utf-8")
        _, errors = run(root)
        got = sorted((p.name, n, msg.split(":")[0]) for p, n, msg in errors)
        want = sorted([
            ("AGENTS.md", 1, "12289 bytes exceeds the 12 KiB limit"),
            ("README.md", 1, "broken link"),
            ("HANDOFF.md", 1, "about 18 tokens exceeds the 10-token limit"),
            ("HANDOFF.md", 1, "template note left in place"),
            ("HANDOFF.md", 2, "placeholder left in place"),
            ("HANDOFF.md", 2, "template slot left in place"),
            ("TODO.md", 1, "checked item has unchecked sub-item on line 3"),
        ])
        if got != want:
            print("self-test FAILED\n got: %s\nwant: %s" % (got, want))
            return 1
    print("self-test OK")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--root", default=Path(__file__).resolve().parents[1],
                        help="repository root (default: the repo containing this file)")
    parser.add_argument("--skip", action="append", default=None,
                        help="path prefix exempt from link and placeholder checks (repeatable)")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args(argv)
    if args.self_test:
        return self_test()
    root, errors = run(args.root, tuple(args.skip) if args.skip else DEFAULT_SKIP)
    for path, no, msg in errors:
        print(f"{os.path.relpath(path, root)}:{no}: {msg}")
    print(f"check_docs: {len(errors)} problem(s) in {root.name}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
