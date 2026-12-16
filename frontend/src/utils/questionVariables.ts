import type { QuestionVariableSpec } from "../types";

/**
 * Editor format for parameterized-question variables, one per line:
 *   v = 40..120 step 10
 *   t = 2, 3, 4
 * The backend validates and evaluates the `{{formula}}` templates; this only converts text <-> JSON.
 */
export function formatVariables(vars?: Record<string, QuestionVariableSpec> | null): string {
  if (!vars) return "";
  return Object.entries(vars)
    .map(([name, spec]) => {
      if (spec.values && spec.values.length > 0) return `${name} = ${spec.values.join(", ")}`;
      const step = spec.step && spec.step !== 1 ? ` step ${spec.step}` : "";
      return `${name} = ${spec.min ?? ""}..${spec.max ?? ""}${step}`;
    })
    .join("\n");
}

export function parseVariables(
  text: string,
): { variables: Record<string, QuestionVariableSpec> | null; error: string | null } {
  const variables: Record<string, QuestionVariableSpec> = {};
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
    if (!m) return { variables: null, error: line };
    const [, name, rhs] = m;
    const range = rhs.match(/^(-?[\d.]+)\s*\.\.\s*(-?[\d.]+)(?:\s+step\s+([\d.]+))?$/i);
    if (range) {
      const spec: QuestionVariableSpec = { min: Number(range[1]), max: Number(range[2]) };
      if (range[3]) spec.step = Number(range[3]);
      if ([spec.min, spec.max, spec.step ?? 1].some((n) => !Number.isFinite(n))) return { variables: null, error: line };
      variables[name] = spec;
      continue;
    }
    const values = rhs.split(",").map((v) => Number(v.trim()));
    if (values.length === 0 || values.some((v) => !Number.isFinite(v))) return { variables: null, error: line };
    variables[name] = { values };
  }
  return { variables: lines.length > 0 ? variables : null, error: null };
}

/** Fill-in-blank editor text uses `{{answer}}` for blanks, so formulas are typed as `{=formula}` there. */
export const toTemplate = (s: string) => s.replace(/\{=([^{}]+)\}/g, "{{$1}}");
export const fromTemplate = (s: string) => s.replace(/\{\{([^{}]+)\}\}/g, "{=$1}");
