from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from google.genai import types
from pydantic import TypeAdapter, ValidationError

from ..core.ai_client import create_gemini_client
from ..core.config import settings
from ..core.llm import BaseLLMProvider, ToolSpec, require_active_provider
from ..schemas.quiz import (
    EssayGradeResponse,
    QuestionSource,
    QuestionDifficulty,
    QuestionType,
    QuizQuestionItem,
    QuestionsSidecarFile,
)
from .schema_source import DocumentSchemaMapping, scan_markdown_source

_QUESTION_LIST_ADAPTER = TypeAdapter(List[QuizQuestionItem])

QUIZ_FUNCTION_DECLARATION = types.FunctionDeclaration(
    name="submit_quiz_questions",
    description=(
        "Submit structured active-recall quiz questions strictly matching the "
        "Mentorion Question Schema (mcq, multi_select, short_answer, true_false, open, essay or fill_in_blank)."
    ),
    parameters={
        "type": "OBJECT",
        "properties": {
            "questions": {
                "type": "ARRAY",
                "description": "List of quiz questions generated from the study note.",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "type": {
                            "type": "STRING",
                            "enum": ["mcq", "multi_select", "short_answer", "true_false", "open", "short_essay", "essay", "fill_in_blank"],
                            "description": "Question type discriminator.",
                        },
                        "difficulty": {
                            "type": "INTEGER",
                            "description": "Difficulty rating from 1 to 5 stars: 1=basic definition recall, 2=elementary concept, 3=standard application, 4=multi-step analysis, 5=hard cross-concept synthesis.",
                        },
                        "prompt": {
                            "type": "STRING",
                            "description": "The question prompt text. For fill_in_blank, use ___ for each blank.",
                        },
                        "options": {
                            "type": "ARRAY",
                            "items": {"type": "STRING"},
                            "description": "Required for mcq and multi_select: at least 2 answer choices, as many as the question needs (not fixed at 4).",
                        },
                        "blanks": {
                            "type": "ARRAY",
                            "items": {"type": "STRING"},
                            "description": "Required for fill_in_blank: ordered list of exact answers matching each ___ blank in prompt. Separate acceptable synonyms/abbreviations with `|` (e.g. 'log-Q|log Q').",
                        },
                        "answer": {
                            "type": "STRING",
                            "description": (
                                "For mcq: exact matching string from options. "
                                "For short_answer: concise reference answer. "
                                "For true_false: 'true' or 'false'."
                            ),
                        },
                        "answers": {
                            "type": "ARRAY",
                            "items": {"type": "STRING"},
                            "description": "Required for multi_select: every correct option, each copied verbatim from options (one or more).",
                        },
                        "rubric": {
                            "type": "ARRAY",
                            "items": {"type": "STRING"},
                            "description": "Optional key points for short_answer grading.",
                        },
                        "reference_points": {
                            "type": "ARRAY",
                            "items": {"type": "STRING"},
                            "description": "Optional key points for open/scenario questions.",
                        },
                        "explanation": {
                            "type": "STRING",
                            "description": "Optional explanation clarifying why the answer is correct.",
                        },
                    },
                    "required": ["type", "prompt"],
                },
            }
        },
        "required": ["questions"],
    },
)


def _normalize_raw_question(raw: Dict[str, Any], source: QuestionSource, idx: int) -> Dict[str, Any]:
    item = dict(raw)
    item.setdefault("id", f"q_{source}_{idx + 1}")
    item["source"] = source

    if item.get("type") == "true_false" and isinstance(item.get("answer"), str):
        item["answer"] = item["answer"].strip().lower() in ("true", "1", "yes")

    return item


def validate_questions(
    raw_items: Sequence[Dict[str, Any]],
    source: QuestionSource,
) -> List[QuizQuestionItem]:
    normalized = [_normalize_raw_question(item, source, i) for i, item in enumerate(raw_items)]
    return _QUESTION_LIST_ADAPTER.validate_python(normalized)


def load_sidecar_questions(
    source_dir: str,
    source_doc_id: str,
    mapping: Optional[DocumentSchemaMapping] = None,
) -> List[QuizQuestionItem]:
    """
    Source 1: Loads `questions.json` (or `<stem>.questions.json`) located alongside
    the matched Markdown document inside `source_dir` (e.g., `wiki/.../<slug>/questions.json`).
    """
    root = Path(os.path.expanduser(source_dir)).resolve()
    if not root.exists():
        return []

    scan_root = root / "wiki" if (root / "wiki").is_dir() else root
    docs = scan_markdown_source(source_dir, mapping=mapping, only_fresh=False)
    matched = next((d for d in docs if d.source_doc_id == source_doc_id), None)
    if not matched:
        return []

    md_path = scan_root / matched.rel_path
    candidates = [
        md_path.parent / "questions.json",
        md_path.with_suffix(".questions.json"),
    ]
    for q_path in candidates:
        if q_path.is_file():
            raw_json = json.loads(q_path.read_text(encoding="utf-8"))
            if isinstance(raw_json, list):
                return validate_questions(raw_json, "sidecar")
            parsed = QuestionsSidecarFile.model_validate(raw_json)
            return validate_questions(
                [q.model_dump() for q in parsed.questions],
                "sidecar",
            )
    return []


def load_inline_schema_questions(
    raw_questions: Optional[Sequence[Dict[str, Any]]],
) -> List[QuizQuestionItem]:
    """
    Source 2: Loads and validates questions embedded directly in the note's schema/frontmatter.
    """
    if not raw_questions:
        return []
    return validate_questions(raw_questions, "inline_schema")


# Instruction text for the question-generation rules, per rules language. JSON field names and type keys
# (`mcq`, `prompt`, `blanks`, ...) stay in English in every version so replies validate against the same schema.
_RULES_TEXT: Dict[str, Dict[str, str]] = {
    "en": {
        "intro": "You are an expert spaced-repetition tutor. Generate {count} high-signal active-recall questions from the study note below.\n",
        "types": "Allowed question types: [{types}].\n",
        "mcq": "- For `mcq`, there is no fixed number of options: give as many as the question needs (at least 2; do not default to 4) and ensure `answer` matches one option verbatim.\n",
        "multi": "- For `multi_select`, there is no fixed number of options either (at least 2, as many as the concept needs); list EVERY correct option verbatim in `answers` (one or more; e.g. all synonyms of a word). Say in the prompt that more than one may be correct.\n",
        "blank": "- For `fill_in_blank`, use `___` for each blank in `prompt` and provide the exact ordered answers in `blanks`.\n",
        "essay": "- For `short_essay` or `essay`, provide clear `reference_points` and `rubric` criteria.\n",
        "levels": "- Assign each question an integer difficulty from 1 to 5 (1=basic recall, 2=elementary, 3=application, 4=analysis, 5=hard synthesis).\n",
        "target": "Target difficulty: {difficulty} star(s) out of 5. Design every question for this level; label its actual 1-5 integer difficulty.\n",
        "target_multi": "Target difficulties: design questions strictly within {difficulties} star(s) out of 5, distributing them across the selected levels, and label each question with its actual 1-5 integer difficulty.\n",
        "explain": "- Always include a clear, concise `explanation`.\n",
        "math": "- Write every formula, variable with a subscript or superscript, or math symbol as inline LaTeX in `$...$` (e.g. `$C_1 = U_1 \\times I_1$`) in prompts, options, answers, and explanations; never bare `C_1` or `x^2`. Escape backslashes for JSON (`\\\\times`).\n",
        "lang:zh-Hant": "- Output ALL prompts, options, blanks, answers, rubrics, reference_points, and explanations strictly in Traditional Chinese (繁體中文).\n",
        "lang:en": "- Output ALL prompts, options, blanks, answers, rubrics, reference_points, and explanations strictly in English.\n",
        "json": "- Reply with ONE JSON object only (a ```json code block is fine), no other text, in exactly this shape (replace every \"...\" with real content; keep all field names and type values exactly as shown):\n\n",
        "dedup": "\nAlready asked questions (DO NOT repeat or closely paraphrase these; test uncovered concepts or deeper angles instead):\n",
        "title": "Title",
        "content": "Content",
    },
    "zh-Hant": {
        "intro": "你是一位專精間隔重複學習的導師。請根據下方的學習筆記，出 {count} 題高品質的主動回想題目。\n",
        "types": "允許的題型：[{types}]。\n",
        "mcq": "- `mcq`（選擇題）：選項數量不固定，依題目需要決定（至少 2 個，不必預設 4 個），`answer` 必須與其中一個選項一字不差。\n",
        "multi": "- `multi_select`（多選題）：選項數量同樣不固定（至少 2 個，依概念需要決定），`answers` 列出所有正確選項（一個或多個，例如某詞的所有同義詞），每個都要與選項一字不差；題目中要註明可能不只一個正確答案。\n",
        "blank": "- `fill_in_blank`（填空題）：在 `prompt` 中每個空格用 `___` 表示，並在 `blanks` 依序列出每格的正確答案。\n",
        "essay": "- `short_essay` 或 `essay`（申論題）：提供清楚的 `reference_points`（參考要點）與 `rubric`（評分標準）。\n",
        "levels": "- 每題標上 1–5 的整數難度（1=基本記憶、2=基礎、3=應用、4=分析、5=高難度綜合）。\n",
        "target": "目標難度：5 顆星中的 {difficulty} 顆。每題都依此難度設計，並標上實際的 1–5 整數難度。\n",
        "target_multi": "目標難度：僅出 {difficulties} 星難度的題目，請將題目分布於所選難度中，並為每題標上實際的 1–5 整數難度。\n",
        "explain": "- 每題都要附上清楚、精簡的 `explanation`（解析）。\n",
        "math": "- 題目、選項、答案與解析裡的公式、帶上下標的變數與數學符號，一律寫成行內 LaTeX `$...$`（例如 `$C_1 = U_1 \\times I_1$`），不要寫成裸的 `C_1` 或 `x^2`；JSON 裡的反斜線要跳脫（`\\\\times`）。\n",
        "lang:zh-Hant": "- 所有題目、選項、空格答案、答案、評分標準、參考要點與解析，一律使用繁體中文。\n",
        "lang:en": "- 所有題目、選項、空格答案、答案、評分標準、參考要點與解析，一律使用英文（English）。\n",
        "json": "- 只回覆一個 JSON 物件（可以包在 ```json 程式碼區塊裡），不要有其他文字，格式完全照下面（把每個 \"...\" 換成實際內容；欄位名稱與 type 的值保持英文原樣，不要翻譯）：\n\n",
        "dedup": "\n已經出過的題目（不要重複或只換句話說，請改考尚未涵蓋的概念或更深的角度）：\n",
        "title": "標題",
        "content": "內容",
    },
}


def _rules_text(rules_lang: Optional[str]) -> Dict[str, str]:
    return _RULES_TEXT.get(rules_lang or "en", _RULES_TEXT["en"])


def _normalize_difficulties(
    difficulty: Optional[QuestionDifficulty] = None,
    difficulties: Sequence[QuestionDifficulty] = (),
) -> List[int]:
    if difficulties:
        return sorted({int(d) for d in difficulties if d is not None})
    if difficulty is not None:
        return [int(difficulty)]
    return []


def _question_rules(
    count: int,
    question_types: Sequence[QuestionType],
    language: Optional[str],
    difficulty: Optional[QuestionDifficulty],
    rules_lang: Optional[str] = "en",
    difficulties: Sequence[QuestionDifficulty] = (),
) -> str:
    """Generation rules shared by LLM function calling and the Prompt Bridge (one source of truth).

    `language` is the language the questions are written in; `rules_lang` is the language of these
    instructions themselves.
    """
    t = _rules_text(rules_lang)
    levels = _normalize_difficulties(difficulty, difficulties)
    if len(levels) == 1:
        target_line = t["target"].format(difficulty=levels[0])
    elif len(levels) >= 2:
        target_line = t["target_multi"].format(difficulties=", ".join(str(d) for d in levels))
    else:
        target_line = ""
    return (
        t["intro"].format(count=count)
        + t["types"].format(types=", ".join(question_types))
        + t["mcq"]
        + (t["multi"] if "multi_select" in question_types else "")
        + t["blank"]
        + t["essay"]
        + t["levels"]
        + target_line
        + t["explain"]
        + t["math"]
        + t.get(f"lang:{language}", "")
    )


def _related_concepts_block(related_concepts: Sequence[Any]) -> str:
    """Optional graph context (from Nexus, Obsidian wikilinks, ...). Empty input -> empty string."""
    lines = []
    for c in list(related_concepts)[:10]:
        get = c.get if isinstance(c, dict) else (lambda k, d="", _c=c: getattr(_c, k, d))
        lbl = str(get("label", "") or "").strip()
        rel = str(get("relation", "relates_to") or "").strip() or "relates_to"
        summary = str(get("summary", "") or "").strip()
        if lbl:
            lines.append(f"- {lbl} ({rel}){': ' + summary[:240] if summary else ''}")
    if not lines:
        return ""
    return (
        "\nRelated Neighbor Concepts (graph context — craft at least 1 cross-concept comparison, "
        "contrast, or dependency question connecting the core note with these neighbor concepts):\n"
        + "\n".join(lines)
        + "\n"
    )


MAX_DEDUP_PROMPTS = 100


def _dedup_block(existing_prompts: Sequence[str], rules_lang: Optional[str] = "en") -> str:
    if not existing_prompts:
        return ""
    listed = "\n".join(f"- {p}" for p in existing_prompts[:MAX_DEDUP_PROMPTS])
    return _rules_text(rules_lang)["dedup"] + f"{listed}\n"


def generate_questions_via_function_calling(
    title: str,
    content: str,
    count: int = 3,
    question_types: Sequence[QuestionType] = ("mcq", "short_answer", "short_essay"),
    existing_prompts: Sequence[str] = (),
    extra_resources_context: str = "",
    related_concepts: Sequence[Dict[str, str]] = (),
    language: Optional[str] = None,
    client: Any = None,
    model: Optional[str] = None,
    difficulty: Optional[QuestionDifficulty] = None,
    difficulties: Sequence[QuestionDifficulty] = (),
) -> List[QuizQuestionItem]:
    """
    Source 3: Uses structured Tool/Function Calling (`submit_quiz_questions`) via the active
    LLM provider (Gemini, OpenAI, or Anthropic) to generate schema-validated quiz questions
    from note content (and optional saved external resource summaries) while avoiding duplicates.
    """
    dedup_block = _dedup_block(existing_prompts)

    resources_block = ""
    if extra_resources_context.strip():
        resources_block = (
            "\nAdditional Saved Reference Resources (cross-source synthesis — include questions "
            "that connect the core note with insights, counter-examples, or applications from these resources):\n"
            f"{extra_resources_context.strip()[:6000]}\n"
        )

    concepts_block = _related_concepts_block(related_concepts)

    prompt = (
        _question_rules(count, question_types, language, difficulty, difficulties=difficulties)
        + f"- Call the `submit_quiz_questions` function with the result.\n"
        f"{dedup_block}"
        f"{resources_block}"
        f"{concepts_block}\n"
        f"Title: {title}\n\n"
        f"Content:\n{content[:12000]}"
    )

    if client is not None:
        tool = types.Tool(function_declarations=[QUIZ_FUNCTION_DECLARATION])
        config = types.GenerateContentConfig(
            tools=[tool],
            tool_config=types.ToolConfig(
                function_calling_config=types.FunctionCallingConfig(
                    mode="ANY",
                    allowed_function_names=["submit_quiz_questions"],
                )
            ),
            temperature=0.3,
        )
        response = client.models.generate_content(
            model=model or settings.MODEL,
            contents=prompt,
            config=config,
        )
        function_calls = getattr(response, "function_calls", None) or []
        for call in function_calls:
            if getattr(call, "name", None) == "submit_quiz_questions":
                args = getattr(call, "args", {}) or {}
                raw_list = args.get("questions", [])
                return validate_questions(raw_list, "llm")
        raise RuntimeError("LLM did not invoke submit_quiz_questions function call.")

    provider = require_active_provider()
    tool_spec = ToolSpec(
        name="submit_quiz_questions",
        description=QUIZ_FUNCTION_DECLARATION.description or "Submit structured quiz questions.",
        parameters=QUIZ_FUNCTION_DECLARATION.parameters,  # type: ignore[arg-type]
    )
    result = provider.call_tool(
        prompt=prompt,
        tools=[tool_spec],
        allowed_tool_names=["submit_quiz_questions"],
        temperature=0.3,
        model=model,
    )
    if result.name == "submit_quiz_questions":
        raw_list = result.args.get("questions", [])
        return validate_questions(raw_list, "llm")

    raise RuntimeError("LLM did not invoke submit_quiz_questions function call.")


GRADE_ESSAY_DECLARATION = types.FunctionDeclaration(
    name="grade_essay_answer",
    description=(
        "Grade a learner's short_answer, open, short_essay, or essay response against the source study note "
        "on the 0-5 SM-2 scale with pass/fail judgment, feedback, corrections, and suggestions."
    ),
    parameters={
        "type": "OBJECT",
        "properties": {
            "score": {
                "type": "INTEGER",
                "description": "SM-2 mastery grade from 0 (no recall) to 5 (complete, accurate mastery).",
            },
            "is_correct": {
                "type": "BOOLEAN",
                "description": "Whether the learner passed/mastered the question (true = 答對, false = 未熟).",
            },
            "correct_points": {
                "type": "ARRAY",
                "items": {"type": "STRING"},
                "description": "Key ideas the learner explained accurately.",
            },
            "corrections": {
                "type": "ARRAY",
                "items": {"type": "STRING"},
                "description": "Misconceptions, factual errors, or omitted core concepts with corrections.",
            },
            "suggestions": {
                "type": "ARRAY",
                "items": {"type": "STRING"},
                "description": "Concrete advice on how to strengthen the explanation next time.",
            },
            "summary_feedback": {
                "type": "STRING",
                "description": "Concise overall feedback paragraph.",
            },
        },
        "required": ["score", "correct_points", "corrections", "suggestions", "summary_feedback"],
    },
)


def grade_essay_via_function_calling(
    title: str,
    content: str,
    prompt: str,
    user_answer: str,
    reference_points: Sequence[str] = (),
    client: Any = None,
    model: Optional[str] = None,
) -> EssayGradeResponse:
    """
    Uses structured Tool/Function Calling (`grade_essay_answer`) via the active LLM provider
    to evaluate a learner's short_essay / essay response on a 0-5 SM-2 scale.
    """
    ref_block = ""
    if reference_points:
        ref_block = "Reference points:\n" + "\n".join(f"- {pt}" for pt in reference_points) + "\n\n"

    eval_prompt = (
        f"You are a rigorous but encouraging spaced-repetition tutor.\n"
        f"Grade the learner's free-text answer (short_answer, open, short_essay, or essay) strictly against the source study note on a 0-5 SM-2 scale:\n"
        f"5 = thorough & accurate; 4 = mostly accurate with minor gaps; 3 = core idea right but noticeable gaps; "
        f"2 = partial recall with errors; 1 = mostly incorrect; 0 = blank/irrelevant.\n"
        f"Set `is_correct` to true if the core answer is solid (score >= 3), otherwise false.\n"
        f"Call `grade_essay_answer` with your structured evaluation.\n\n"
        f"Study Note Title: {title}\n"
        f"Source Note:\n{content[:12000]}\n\n"
        f"Question: {prompt}\n"
        f"{ref_block}"
        f"Learner's Answer:\n{user_answer}"
    )

    if client is not None:
        tool = types.Tool(function_declarations=[GRADE_ESSAY_DECLARATION])
        config = types.GenerateContentConfig(
            tools=[tool],
            tool_config=types.ToolConfig(
                function_calling_config=types.FunctionCallingConfig(
                    mode="ANY",
                    allowed_function_names=["grade_essay_answer"],
                )
            ),
            temperature=0.2,
        )
        response = client.models.generate_content(
            model=model or settings.MODEL,
            contents=eval_prompt,
            config=config,
        )
        function_calls = getattr(response, "function_calls", None) or []
        for call in function_calls:
            if getattr(call, "name", None) == "grade_essay_answer":
                args = getattr(call, "args", {}) or {}
                return EssayGradeResponse.model_validate(args)
        raise RuntimeError("LLM did not invoke grade_essay_answer function call.")

    provider = require_active_provider()
    tool_spec = ToolSpec(
        name="grade_essay_answer",
        description=GRADE_ESSAY_DECLARATION.description or "Grade essay answer.",
        parameters=GRADE_ESSAY_DECLARATION.parameters,  # type: ignore[arg-type]
    )
    result = provider.call_tool(
        prompt=eval_prompt,
        tools=[tool_spec],
        allowed_tool_names=["grade_essay_answer"],
        temperature=0.2,
        model=model,
    )
    if result.name == "grade_essay_answer":
        return EssayGradeResponse.model_validate(result.args)

    raise RuntimeError("LLM did not invoke grade_essay_answer function call.")


# ---------------------------------------------------------------------------
# Prompt Bridge: copyable prompt for any external LLM + parsing its pasted reply
# ---------------------------------------------------------------------------

_BRIDGE_EXAMPLES: Dict[str, Dict[str, Any]] = {
    "mcq": {"type": "mcq", "difficulty": 3, "prompt": "...", "options": ["...", "...", "(as many options as the question needs)"], "answer": "(one option, verbatim)", "explanation": "..."},
    "multi_select": {"type": "multi_select", "difficulty": 3, "prompt": "... (select all that apply)", "options": ["...", "...", "(as many options as the question needs)"], "answers": ["(every correct option, verbatim)"], "explanation": "..."},
    "fill_in_blank": {"type": "fill_in_blank", "difficulty": 2, "prompt": "... ___ ...", "blanks": ["(answer for each ___, in order)"], "explanation": "..."},
    "true_false": {"type": "true_false", "difficulty": 2, "prompt": "...", "answer": True, "explanation": "..."},
    "short_answer": {"type": "short_answer", "difficulty": 3, "prompt": "...", "answer": "...", "rubric": ["..."], "explanation": "..."},
    "open": {"type": "open", "difficulty": 4, "prompt": "...", "reference_points": ["..."], "explanation": "..."},
    "short_essay": {"type": "short_essay", "difficulty": 4, "prompt": "...", "reference_points": ["..."], "rubric": ["..."], "explanation": "..."},
    "essay": {"type": "essay", "difficulty": 5, "prompt": "...", "reference_points": ["..."], "rubric": ["..."], "explanation": "..."},
}


def build_bridge_prompt(
    title: str,
    content: str,
    count: int = 5,
    question_types: Sequence[QuestionType] = ("mcq",),
    existing_prompts: Sequence[str] = (),
    language: Optional[str] = None,
    difficulty: Optional[QuestionDifficulty] = None,
    difficulties: Sequence[QuestionDifficulty] = (),
    rules_lang: Optional[str] = None,
    related_concepts: Sequence[Any] = (),
) -> str:
    """Same rules as LLM function calling, but asks for a plain JSON reply the user pastes back.

    `language` = question language; `rules_lang` = instruction language (defaults to `language` when that
    has a translation, else English). The JSON shape is identical in every rules language.
    """
    if rules_lang is None:
        rules_lang = language if language in _RULES_TEXT else "en"
    t = _rules_text(rules_lang)
    example = {"questions": [_BRIDGE_EXAMPLES[q] for q in question_types]}
    return (
        _question_rules(count, question_types, language, difficulty, rules_lang, difficulties=difficulties)
        + t["json"]
        + "```json\n"
        + json.dumps(example, ensure_ascii=False, indent=2)
        + "\n```\n"
        + _dedup_block(existing_prompts, rules_lang)
        + _related_concepts_block(related_concepts)
        + f"\n{t['title']}: {title}\n\n"
        + f"{t['content']}:\n{content[:12000]}"
    )


_FENCE_RE = re.compile(r"```[a-zA-Z]*\s*\n(.*?)```", re.DOTALL)
_CURLY_BLANK_RE = re.compile(r"\{\{([^{}]+)\}\}")


def extract_json_text(text: str) -> str:
    """Prefer the first ``` fenced block; otherwise the first `{`/`[` through the last `}`/`]`."""
    fence = _FENCE_RE.search(text)
    if fence:
        return fence.group(1).strip()
    starts = [i for i in (text.find("{"), text.find("[")) if i >= 0]
    end = max(text.rfind("}"), text.rfind("]"))
    if starts and end > min(starts):
        return text[min(starts) : end + 1]
    return text.strip()


def _curly_blanks_to_underscores(item: Dict[str, Any]) -> Dict[str, Any]:
    """Accept `{{answer}}` markers (the manual composer's syntax) as well as `___` + `blanks`."""
    prompt = item.get("prompt")
    if item.get("type") != "fill_in_blank" or not isinstance(prompt, str) or item.get("blanks"):
        return item
    blanks = [m.strip() for m in _CURLY_BLANK_RE.findall(prompt)]
    if not blanks:
        return item
    return {**item, "prompt": _CURLY_BLANK_RE.sub("___", prompt), "blanks": blanks}


_ITEM_ADAPTER = TypeAdapter(QuizQuestionItem)


def parse_pasted_questions(text: str) -> tuple[List[QuizQuestionItem], List[Dict[str, Any]]]:
    """
    Parses an external LLM reply into validated questions (source `llm`).
    Returns (questions, issues); each issue is {index (1-based or None), field, message}.
    Any issue means the whole reply is rejected, so nothing is half-saved.
    """
    if not text.strip():
        return [], [{"index": None, "field": "", "message": "Reply is empty."}]
    try:
        raw = json.loads(extract_json_text(text))
    except json.JSONDecodeError as exc:
        return [], [{"index": None, "field": "", "message": f"Not valid JSON: {exc}"}]

    items = raw if isinstance(raw, list) else raw.get("questions") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return [], [{"index": None, "field": "questions", "message": "No `questions` array found."}]
    if not items:
        return [], [{"index": None, "field": "questions", "message": "The `questions` array is empty."}]

    questions: List[QuizQuestionItem] = []
    issues: List[Dict[str, Any]] = []
    for i, item in enumerate(items):
        if not isinstance(item, dict):
            issues.append({"index": i + 1, "field": "", "message": "Question must be a JSON object."})
            continue
        normalized = _normalize_raw_question(_curly_blanks_to_underscores(item), "llm", i)
        try:
            questions.append(_ITEM_ADAPTER.validate_python(normalized))
        except ValidationError as exc:
            for err in exc.errors():
                loc = [str(x) for x in err.get("loc", ())]
                if loc and loc[0] == str(normalized.get("type")):
                    loc = loc[1:]
                message = str(err.get("msg", "")).removeprefix("Value error, ")
                field = ".".join(loc)
                if not field and err.get("type") in ("union_tag_invalid", "union_tag_not_found"):
                    field = "type"
                if not field and "answer" in message.lower():
                    field = "answer"
                issues.append({"index": i + 1, "field": field, "message": message})
    return questions, issues


def build_question_explain_prompt(
    *,
    title: str,
    content: str = "",
    question_type: QuestionType,
    prompt: str,
    options: Sequence[str] = (),
    correct_answer: str = "",
    user_answer: str = "",
    is_correct: Optional[bool] = None,
    existing_explanation: str = "",
    followup_question: str = "",
    language: Optional[str] = "zh-Hant",
) -> str:
    """Build a detailed, tutor-style explanation prompt for a specific answered question."""
    zh = (language or "zh-Hant") == "zh-Hant"
    clean_options = [str(o).strip() for o in options if str(o).strip()]
    note_excerpt = (content or "").strip()[:8000]

    if is_correct is True:
        status_label = "答對（想確認背後原理或釐清細節）" if zh else "Correct (confirming understanding)"
    elif is_correct is False:
        status_label = "答錯（請重點指出誤區）" if zh else "Incorrect (highlight misconception)"
    else:
        status_label = "已完成作答 / 查看解析" if zh else "Answered / Reviewing"

    options_block = (
        "\n".join(f"{chr(65 + i)}. {opt}" for i, opt in enumerate(clean_options))
        if clean_options
        else ("（無固定選項）" if zh else "(no discrete options)")
    )

    if zh:
        parts = [
            "你是一位專精概念釐清與主動回想學習的 AI 導師。學生剛做完下方題目，請提供清楚、深入但好讀的解析。\n",
            "## 回答要求",
            "1. **正解成立原因**：用核心概念與因果鏈（可用 `A -> B -> C`）說清楚為什麼正確答案對；若有數學公式請用 LaTeX（`$...$` / `$$...$$`）。",
            "2. **選項辨析／誤區拆解**：若有選項，逐一說明其餘干擾選項錯在哪裡；若學生答錯，特別針對學生的作答指出可能的混淆點。",
            "3. **忠於筆記與事實**：結合下方筆記重點說明，不要捏造。",
        ]
        if followup_question.strip():
            parts.append("4. **優先回應學生追問**：先或單獨用小節明確回答「學生追問」。")
        parts.extend(
            [
                "5. 全程使用繁體中文（專有名詞可保留英文對照），以清楚的 Markdown 條列呈現。",
                "",
                "## 題目資訊",
                f"- 題型：`{question_type}`",
                f"- 題目：{prompt.strip()}",
                f"- 選項：\n{options_block}",
                f"- 正確答案／參考要點：{correct_answer.strip() or '（見解析）'}",
                f"- 學生作答：{user_answer.strip() or '（未作答／直接看解答）'}（狀態：{status_label}）",
            ]
        )
        if existing_explanation.strip():
            parts.append(f"- 題庫既有簡短解析：{existing_explanation.strip()}")
        if followup_question.strip():
            parts.append(f"- **學生追問**：{followup_question.strip()}")
        parts.extend(["", f"## 所屬筆記：{title.strip() or '學習筆記'}"])
        parts.append(note_excerpt or "（本次未附帶筆記原文，請依題目與既有概念作答）")
        return "\n".join(parts)

    parts = [
        "You are an expert study tutor. The learner just completed the question below—provide a clear, rigorous explanation.\n",
        "## Instructions",
        "1. **Why the correct answer holds**: Explain the core concept and causal chain (`A -> B -> C` where helpful). Format math in LaTeX (`$...$` / `$$...$$`).",
        "2. **Distractors & misconception**: If options exist, explain why each distractor fails; if the learner answered incorrectly, directly diagnose the likely misconception behind their answer.",
        "3. **Grounded & accurate**: Connect back to the note context and never fabricate facts.",
    ]
    if followup_question.strip():
        parts.append("4. **Address the learner's follow-up directly**: Give a clear, dedicated answer to their specific follow-up question.")
    parts.extend(
        [
            "5. Respond strictly in English using clean Markdown bullets.",
            "",
            "## Question Context",
            f"- Type: `{question_type}`",
            f"- Prompt: {prompt.strip()}",
            f"- Options:\n{options_block}",
            f"- Correct Answer / Key Points: {correct_answer.strip() or '(see explanation)'}",
            f"- Learner's Answer: {user_answer.strip() or '(none / revealed directly)'} (Status: {status_label})",
        ]
    )
    if existing_explanation.strip():
        parts.append(f"- Existing brief explanation: {existing_explanation.strip()}")
    if followup_question.strip():
        parts.append(f"- **Learner Follow-up**: {followup_question.strip()}")
    parts.extend(["", f"## Source Note: {title.strip() or 'Study Note'}"])
    parts.append(note_excerpt or "(Note body omitted; rely on question context and domain knowledge.)")
    return "\n".join(parts)


def explain_question_via_llm(
    *,
    title: str,
    content: str = "",
    question_type: QuestionType,
    prompt: str,
    options: Sequence[str] = (),
    correct_answer: str = "",
    user_answer: str = "",
    is_correct: Optional[bool] = None,
    existing_explanation: str = "",
    followup_question: str = "",
    language: Optional[str] = "zh-Hant",
    provider: Optional[BaseLLMProvider] = None,
    model: Optional[str] = None,
) -> str:
    """Invoke the active LLM provider (`BaseLLMProvider`) to generate a detailed explanation for one question."""
    active_provider = provider or require_active_provider()
    explain_prompt = build_question_explain_prompt(
        title=title,
        content=content,
        question_type=question_type,
        prompt=prompt,
        options=options,
        correct_answer=correct_answer,
        user_answer=user_answer,
        is_correct=is_correct,
        existing_explanation=existing_explanation,
        followup_question=followup_question,
        language=language,
    )
    text = active_provider.generate_text(prompt=explain_prompt, temperature=0.3, model=model).strip()
    if not text:
        raise RuntimeError("LLM returned an empty explanation.")
    return text

