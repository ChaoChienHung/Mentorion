import type { MentorionLang } from "../i18n";

/**
 * Four-level review grade shared by notes and questions (backend FSRS-5, `domain/fsrs.py`):
 * 1 忘了 (Again), 2 困難 (Hard), 3 記得 (Good), 4 簡單 (Easy). Right/wrong questions send 3 / 1.
 * The backend owns every interval; these are labels only.
 */
export type ReviewGrade = 1 | 2 | 3 | 4;
export const REVIEW_GRADES: readonly ReviewGrade[] = [1, 2, 3, 4];

export function reviewGradeLabel(grade: number, lang: MentorionLang): string {
  const zh = lang === "zh-Hant";
  switch (grade) {
    case 1:
      return zh ? "忘了" : "Again";
    case 2:
      return zh ? "困難" : "Hard";
    case 3:
      return zh ? "記得" : "Good";
    default:
      return zh ? "簡單" : "Easy";
  }
}

export function reviewGradeHint(grade: number, lang: MentorionLang): string {
  const zh = lang === "zh-Hant";
  switch (grade) {
    case 1:
      return zh ? "想不起核心內容" : "Could not recall the core idea";
    case 2:
      return zh ? "想得起來但很吃力或有缺漏" : "Recalled with effort or gaps";
    case 3:
      return zh ? "正確想起核心內容" : "Recalled the core idea correctly";
    default:
      return zh ? "完整、準確又輕鬆" : "Complete, accurate and effortless";
  }
}
