import { Check } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { useContext } from "react";
import type { QuizQuestion } from "../types";
import { splitBlankVariants } from "../utils/quizSelection";
import { QuestionNoteContext, questionNoteId } from "../utils/questionNote";
import { MathText } from "./MathText";

interface QuestionContentViewerProps {
  question: QuizQuestion;
  lang?: MentorionLang;
  compact?: boolean;
  /** The prompt is already on the screen. */
  hidePrompt?: boolean;
}

/**
 * Unified read-only / preview renderer for all 8 QuizQuestion types.
 * Every text field (prompt, options, blanks + pipe aliases, answer, reference_points,
 * rubric, explanation) is routed through `<MathText />` so KaTeX & inline Markdown
 * render consistently across Question Bank, AI Previews, and Note Synthesis.
 */
export function QuestionContentViewer({
  question: q,
  lang = "zh-Hant",
  compact = false,
  hidePrompt = false,
}: QuestionContentViewerProps) {
  const zh = lang === "zh-Hant";
  // A preview has no links yet and uses the note it will be saved to.
  const around = useContext(QuestionNoteContext);
  const multiAnswers = Array.isArray(q.answers) ? q.answers : [];
  const refPts =
    q.reference_points && q.reference_points.length > 0
      ? q.reference_points
      : q.rubric || [];

  const isTrueFalse = q.type === "true_false";
  const hasAnswerText =
    !isTrueFalse &&
    q.type !== "mcq" &&
    q.type !== "multi_select" &&
    q.type !== "fill_in_blank" &&
    q.answer !== undefined &&
    q.answer !== null &&
    String(q.answer).trim() !== "";

  return (
    <QuestionNoteContext value={questionNoteId(q) ?? around}>
    <div className={compact ? "space-y-1.5" : "space-y-2.5"}>
      {!hidePrompt && (
      <div
        className={
          compact
            ? "text-sm text-zinc-900 leading-relaxed"
            : "text-sm font-semibold text-zinc-950 leading-relaxed"
        }
      >
        <MathText text={q.prompt} />
      </div>
      )}

      {(q.type === "mcq" || q.type === "multi_select") && q.options && q.options.length > 0 && (
        compact ? (
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-600">
            {q.options.map((opt) => {
              const isCorrect =
                q.type === "multi_select"
                  ? multiAnswers.includes(opt)
                  : String(q.answer ?? "") === opt;
              return (
                <li
                  key={opt}
                  className={`has-[.mdv-figure]:w-full ${isCorrect ? "font-semibold text-emerald-700" : ""}`}
                >
                  {isCorrect && <Check size={11} className="inline mr-0.5" />}
                  <MathText text={opt} />
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="space-y-1.5">
            {q.type === "multi_select" && (
              <p className="text-[11px] font-mono text-zinc-400">
                {zh
                  ? `多選題 · ${multiAnswers.length} 個正確答案`
                  : `Multi-select · ${multiAnswers.length} correct`}
              </p>
            )}
            {q.options.map((opt, optIdx) => {
              const isCorrect =
                q.type === "multi_select"
                  ? multiAnswers.includes(opt)
                  : opt === String(q.answer ?? "");
              const letter = String.fromCharCode(65 + optIdx);
              return (
                <div
                  key={`${letter}-${opt}`}
                  className={`w-full flex items-start justify-between gap-2 px-3 py-2 rounded-lg border text-xs max-md:text-sm leading-relaxed ${
                    isCorrect
                      ? "bg-emerald-50 border-emerald-500 text-emerald-900 font-medium"
                      : "bg-white border-zinc-200 text-zinc-700"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <span
                      className={`font-mono text-[11px] shrink-0 mt-0.5 ${
                        isCorrect ? "text-emerald-600" : "text-zinc-400"
                      }`}
                    >
                      {letter}.
                    </span>
                    <MathText text={opt} className="min-w-0 flex-1 break-words" />
                  </div>
                  {isCorrect && <Check size={13} className="shrink-0 mt-0.5" />}
                </div>
              );
            })}
          </div>
        )
      )}

      {q.type === "fill_in_blank" && q.blanks && q.blanks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {compact && (
            <span className="text-emerald-700 font-medium">
              {zh ? "答案：" : "Answers: "}
            </span>
          )}
          {q.blanks.map((blank, bIdx) => {
            const variants = splitBlankVariants(blank);
            return (
              <span
                key={`${blank}-${bIdx}`}
                className="inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-500 text-emerald-900 font-mono"
              >
                {!compact && <span className="text-emerald-700">#{bIdx + 1}</span>}
                {variants.length > 0 ? (
                  variants.map((variant, vIdx) => (
                    <span key={`${variant}-${vIdx}`} className="inline-flex items-center gap-1">
                      {vIdx > 0 && <span className="text-emerald-600/70">/</span>}
                      <MathText text={variant} />
                    </span>
                  ))
                ) : (
                  <MathText text={blank} />
                )}
              </span>
            );
          })}
        </div>
      )}

      {isTrueFalse && q.answer !== undefined && (
        <div className="text-xs font-mono text-zinc-700">
          {zh ? "正解：" : "Answer: "}
          <span className="px-2 py-0.5 rounded border border-emerald-500 bg-emerald-50 text-emerald-900 font-sans font-medium">
            {String(q.answer) === "true" ? (zh ? "正確" : "True") : zh ? "錯誤" : "False"}
          </span>
        </div>
      )}

      {hasAnswerText && (
        <div className={compact ? "text-xs text-emerald-700" : "text-xs text-zinc-700"}>
          <span className={compact ? "font-semibold" : "font-semibold text-zinc-900"}>
            {zh ? "參考答案：" : "Answer: "}
          </span>
          <MathText text={String(q.answer)} />
        </div>
      )}

      {refPts.length > 0 && (
        <ul className="list-disc pl-4 space-y-0.5 text-xs text-zinc-600">
          {refPts.map((pt, pIdx) => (
            <li key={pIdx}>
              <MathText text={pt} />
            </li>
          ))}
        </ul>
      )}

      {q.explanation && (
        <div
          className={
            compact
              ? "text-xs text-zinc-500"
              : "text-xs max-md:text-sm max-md:text-zinc-600 max-md:leading-relaxed text-zinc-500 border-t border-zinc-200/80 pt-2"
          }
        >
          <MathText text={q.explanation} />
        </div>
      )}
    </div>
    </QuestionNoteContext>
  );
}
