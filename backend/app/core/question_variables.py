"""Parameterized questions: `{{expr}}` templates filled from per-question variables.

Pure helpers with no app imports, shared by the schema validator (`schemas/quiz.py`) and the quiz
routes that serve questions. Expressions are evaluated with a small AST whitelist (numbers, variable
names, + - * / // % **, unary +/-, and a few math functions), never with `eval`.
"""

from __future__ import annotations

import ast
import math
import random
import re
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional

TEMPLATE_RE = re.compile(r"\{\{(.+?)\}\}")
VARIABLE_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,23}$")
MAX_VARIABLES = 6
MAX_RANGE_STEPS = 10_000
_MAX_DRAWS = 40
_MAX_POW = 1_000_000.0


class TemplateError(ValueError):
    """A template or variable spec that cannot be evaluated."""


def _round(x: float, ndigits: float = 0) -> float:
    return round(x, int(ndigits))


_FUNCS: Dict[str, Callable[..., float]] = {
    "round": _round,
    "abs": abs,
    "min": min,
    "max": max,
    "sqrt": math.sqrt,
    "floor": math.floor,
    "ceil": math.ceil,
    "log": math.log,
    "log10": math.log10,
    "exp": math.exp,
}
_CONSTS = {"pi": math.pi, "e": math.e}
_BINOPS = {
    ast.Add: lambda a, b: a + b,
    ast.Sub: lambda a, b: a - b,
    ast.Mult: lambda a, b: a * b,
    ast.Div: lambda a, b: a / b,
    ast.FloorDiv: lambda a, b: a // b,
    ast.Mod: lambda a, b: a % b,
}


def _eval_node(node: ast.AST, env: Mapping[str, float]) -> float:
    if isinstance(node, ast.Expression):
        return _eval_node(node.body, env)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        return node.value
    if isinstance(node, ast.Name):
        if node.id in env:
            return env[node.id]
        if node.id in _CONSTS:
            return _CONSTS[node.id]
        raise TemplateError(f"unknown variable '{node.id}'")
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        v = _eval_node(node.operand, env)
        return v if isinstance(node.op, ast.UAdd) else -v
    if isinstance(node, ast.BinOp):
        left = _eval_node(node.left, env)
        right = _eval_node(node.right, env)
        if isinstance(node.op, ast.Pow):
            if abs(right) > 100 or abs(left) > _MAX_POW:
                raise TemplateError("exponent too large")
            return left**right
        op = _BINOPS.get(type(node.op))
        if op is None:
            raise TemplateError("unsupported operator")
        return op(left, right)
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _FUNCS and not node.keywords:
        return _FUNCS[node.func.id](*[_eval_node(a, env) for a in node.args])
    raise TemplateError("unsupported expression")


def evaluate(expr: str, env: Mapping[str, float]) -> float:
    try:
        tree = ast.parse(expr.strip(), mode="eval")
    except SyntaxError as exc:
        raise TemplateError(f"cannot parse '{expr.strip()}'") from exc
    try:
        value = _eval_node(tree, env)
    except TemplateError:
        raise
    except (ArithmeticError, ValueError, TypeError) as exc:
        raise TemplateError(f"'{expr.strip()}' failed: {exc}") from exc
    if isinstance(value, complex) or not math.isfinite(value):
        raise TemplateError(f"'{expr.strip()}' is not a finite number")
    return value


def format_number(value: float) -> str:
    """Integers without a decimal point; other values with at most 6 decimals, trailing zeros trimmed."""
    if abs(value - round(value)) < 1e-9:
        return str(int(round(value)))
    text = f"{value:.6f}".rstrip("0").rstrip(".")
    return "0" if text in {"-0", ""} else text


def render(text: str, env: Mapping[str, float]) -> str:
    return TEMPLATE_RE.sub(lambda m: format_number(evaluate(m.group(1), env)), text)


def template_names(text: str) -> List[str]:
    names: List[str] = []
    for m in TEMPLATE_RE.finditer(text):
        try:
            tree = ast.parse(m.group(1).strip(), mode="eval")
        except SyntaxError as exc:
            raise TemplateError(f"cannot parse '{m.group(1).strip()}'") from exc
        names.extend(n.id for n in ast.walk(tree) if isinstance(n, ast.Name))
    return names


def spec_values(spec: Mapping[str, Any]) -> List[float]:
    """All values a variable can take: an explicit `values` list, or `min`..`max` by `step`."""
    values = spec.get("values")
    if values:
        return [float(v) for v in values]
    lo, hi = float(spec["min"]), float(spec["max"])
    step = float(spec.get("step") or 1)
    n = int(math.floor((hi - lo) / step + 1e-9)) + 1
    return [round(lo + i * step, 10) for i in range(n)]


def _clean(v: float) -> float:
    return int(v) if float(v).is_integer() else v


def draw(variables: Mapping[str, Mapping[str, Any]], rng: random.Random) -> Dict[str, float]:
    return {name: _clean(rng.choice(spec_values(spec))) for name, spec in variables.items()}


# Fields whose strings may hold `{{...}}` templates.
TEXT_FIELDS = ("prompt", "explanation", "answer")
LIST_FIELDS = ("options", "answers", "blanks", "reference_points", "rubric")


def _texts(payload: Mapping[str, Any]) -> Iterable[str]:
    for f in TEXT_FIELDS:
        v = payload.get(f)
        if isinstance(v, str):
            yield v
    for f in LIST_FIELDS:
        for v in payload.get(f) or []:
            if isinstance(v, str):
                yield v


def _render_payload(payload: Dict[str, Any], env: Mapping[str, float]) -> Dict[str, Any]:
    out = dict(payload)
    for f in TEXT_FIELDS:
        if isinstance(out.get(f), str):
            out[f] = render(out[f], env)
    for f in LIST_FIELDS:
        if isinstance(out.get(f), list):
            out[f] = [render(v, env) if isinstance(v, str) else v for v in out[f]]
    return out


def _distinct_choices(payload: Mapping[str, Any]) -> bool:
    options = payload.get("options")
    return not isinstance(options, list) or len(set(options)) == len(options)


def instantiate(payload: Mapping[str, Any], rng: Optional[random.Random] = None) -> Dict[str, Any]:
    """Return a copy of a question dict with variables drawn and every template filled in.

    The copy carries `variable_values` and no `variables`, so it grades like an ordinary question.
    Draws again (up to a limit) when a draw fails, e.g. division by zero or two options rendering alike.
    """
    variables = payload.get("variables") or {}
    if not variables:
        return dict(payload)
    rng = rng or random.Random()
    last_error: Optional[Exception] = None
    for _ in range(_MAX_DRAWS):
        env = draw(variables, rng)
        try:
            out = _render_payload(dict(payload), env)
        except TemplateError as exc:
            last_error = exc
            continue
        if not _distinct_choices(out):
            last_error = TemplateError("options render to the same text")
            continue
        out["variables"] = None
        out["variable_values"] = env
        return out
    raise TemplateError(str(last_error) if last_error else "no valid draw")


def check_templates(payload: Mapping[str, Any]) -> None:
    """Validate a question's templates against its variables; raise TemplateError if unusable."""
    variables = payload.get("variables") or {}
    if not variables:
        return  # Plain questions: any `{{` in their text is literal (e.g. LaTeX), never evaluated.
    texts = list(_texts(payload))
    used = set()
    for text in texts:
        used.update(template_names(text))
    if not any(TEMPLATE_RE.search(t) for t in texts):
        raise TemplateError("variables are defined but no {{...}} template uses them")
    unknown = sorted(n for n in used if n not in variables and n not in _CONSTS and n not in _FUNCS)
    if unknown:
        raise TemplateError(f"unknown variable(s): {', '.join(unknown)}")
    for seed in range(5):
        instantiate(payload, random.Random(seed))


def validate_variable_specs(variables: Mapping[str, Mapping[str, Any]]) -> None:
    if len(variables) > MAX_VARIABLES:
        raise TemplateError(f"at most {MAX_VARIABLES} variables")
    for name, spec in variables.items():
        if not VARIABLE_NAME_RE.match(name) or name in _FUNCS or name in _CONSTS:
            raise TemplateError(f"invalid variable name '{name}'")
        values = spec.get("values")
        if values:
            continue
        if spec.get("min") is None or spec.get("max") is None:
            raise TemplateError(f"variable '{name}' needs `values` or both `min` and `max`")
        lo, hi, step = float(spec["min"]), float(spec["max"]), float(spec.get("step") or 1)
        if step <= 0 or hi < lo:
            raise TemplateError(f"variable '{name}' needs min <= max and step > 0")
        if (hi - lo) / step + 1 > MAX_RANGE_STEPS:
            raise TemplateError(f"variable '{name}' range is too large")
