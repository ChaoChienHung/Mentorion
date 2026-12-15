export interface ParseIssue {
  index: number | null;
  field: string;
  message: string;
}

/**
 * Extract human-readable error message and optional Prompt Bridge `issues`
 * from Mentorion's unified ErrorResponse (`{ detail, code, issues? }`).
 */
export function readApiError(
  data: unknown,
  fallback: string,
): { message: string; issues: ParseIssue[] } {
  const body = data as { detail?: unknown; issues?: ParseIssue[] } | null | undefined;
  const detail = body?.detail;
  if (typeof detail === "string") {
    return {
      message: detail || fallback,
      issues: Array.isArray(body?.issues) ? body.issues : [],
    };
  }
  if (detail && typeof detail === "object" && "issues" in detail) {
    const d = detail as { message?: string; issues?: ParseIssue[] };
    return {
      message: d.message || fallback,
      issues: Array.isArray(d.issues) ? d.issues : [],
    };
  }
  return { message: fallback, issues: [] };
}
