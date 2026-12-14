"""Export question-bank items as CSV (spreadsheet / Anki "Import" compatible) or a Markdown exam.

Pure functions over `QuizQuestionItem`; no I/O. `.apkg` is intentionally not supported
(it would need a new dependency such as genanki).
"""
from __future__ import annotations

import csv
import io
from typing import Iterable, List

from ..schemas.quiz import QuizQuestionItem

TYPE_LABELS = {
    "mcq": "選擇題",
    "multi_select": "多選題",
    "true_false": "是非題",
    "fill_in_blank": "填空題",
    "short_answer": "簡答題",
    "open": "開放題",
    "short_essay": "短申論",
    "essay": "申論題",
}

CSV_COLUMNS = ["id", "type", "difficulty", "front", "back", "options", "explanation"]


def _letter(i: int) -> str:
    return chr(ord("A") + i)


def answer_text(q: QuizQuestionItem) -> str:
    """Human-readable answer for any question type."""
    t = q.type
    if t == "mcq":
        return q.answer
    if t == "multi_select":
        return "; ".join(q.answers)
    if t == "true_false":
        return "True" if q.answer else "False"
    if t == "fill_in_blank":
        return "; ".join(q.blanks)
    if t == "short_answer":
        return q.answer
    points = list(getattr(q, "reference_points", []) or [])
    return "; ".join(points)


def front_text(q: QuizQuestionItem) -> str:
    """Prompt plus lettered options (for choice types), suitable as a flashcard front."""
    if q.type in ("mcq", "multi_select"):
        opts = " ".join(f"({_letter(i)}) {o}" for i, o in enumerate(q.options))
        return f"{q.prompt} {opts}"
    return q.prompt


def to_csv(questions: Iterable[QuizQuestionItem]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(CSV_COLUMNS)
    for q in questions:
        options = " | ".join(getattr(q, "options", []) or [])
        writer.writerow(
            [q.id or "", q.type, q.difficulty or "", front_text(q), answer_text(q), options, q.explanation or ""]
        )
    return buf.getvalue()


def to_markdown(questions: List[QuizQuestionItem], title: str, with_answers: bool = True) -> str:
    lines = [f"# {title}", ""]
    for n, q in enumerate(questions, start=1):
        label = TYPE_LABELS.get(q.type, q.type)
        stars = f" · 難度 {q.difficulty}" if q.difficulty else ""
        lines.append(f"## {n}. （{label}{stars}）")
        lines.append("")
        lines.append(q.prompt)
        lines.append("")
        if q.type in ("mcq", "multi_select"):
            box = "[ ]" if q.type == "multi_select" else "( )"
            for i, o in enumerate(q.options):
                lines.append(f"- {box} {_letter(i)}. {o}")
            lines.append("")
        elif q.type == "true_false":
            lines.append("- ( ) True")
            lines.append("- ( ) False")
            lines.append("")
    if with_answers:
        lines.append("---")
        lines.append("")
        lines.append("## 解答")
        lines.append("")
        for n, q in enumerate(questions, start=1):
            ans = answer_text(q) or "（無標準答案，見評分要點）"
            if q.type in ("mcq", "multi_select"):
                correct = [q.answer] if q.type == "mcq" else q.answers
                letters = ", ".join(_letter(q.options.index(a)) for a in correct if a in q.options)
                ans = f"{letters}（{ans}）"
            line = f"{n}. {ans}"
            if q.explanation:
                line += f" — {q.explanation}"
            lines.append(line)
        lines.append("")
    return "\n".join(lines)
