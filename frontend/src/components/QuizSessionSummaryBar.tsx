import type { RefObject } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Clock, Loader2 } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { QuestionMasteryItem, QuizQuestion } from "../types";
import { formatQuizDuration } from "../utils/date";
import { getMasteryDotMeta } from "../utils/questionMeta";
import { computeSuggestedRating } from "../utils/quizSelection";
import { reviewGradeLabel } from "../utils/reviewGrades";
import { QuizProgressNav, type QuizProgressItem } from "./QuizProgressNav";

interface QuizSessionSummaryBarProps {
  summaryRef: RefObject<HTMLDivElement | null>;
  lang: MentorionLang;
  externalHud: boolean;
  collapseQuestionsOnSubmit: boolean;
  reviewExpanded: boolean;
  onToggleReviewExpanded: (next: boolean) => void;
  displayedQuestions: QuizQuestion[];
  pendingOutcomes: Record<number, { is_correct: boolean }>;
  masteryMap: Record<string, QuestionMasteryItem>;
  elapsedSeconds: number;
  timeLimitSeconds: number | null;
  paceTargets: Record<QuizQuestion["type"], number>;
  hudQuestions: QuizProgressItem[];
  onJumpToQuestion: (index: number) => void;
  showPracticeActions: boolean;
  isInterleaved: boolean;
  onPracticeAgain: () => void;
  onClose: () => void;
  loggingPractice: boolean;
  practiceLogged: boolean;
  onLogPractice: () => void;
  resolveQuestionNoteId: (q: QuizQuestion) => number | null;
}

/**
 * Post-quiz summary & review controller extracted from `QuizPanel` (Presentational Component):
 * renders a full summary card when questions are collapsed and docks into a slim sticky review
 * bar once expanded.
 */
export function QuizSessionSummaryBar({
  summaryRef,
  lang,
  externalHud,
  collapseQuestionsOnSubmit,
  reviewExpanded,
  onToggleReviewExpanded,
  displayedQuestions,
  pendingOutcomes,
  masteryMap,
  elapsedSeconds,
  timeLimitSeconds,
  paceTargets,
  hudQuestions,
  onJumpToQuestion,
  showPracticeActions,
  isInterleaved,
  onPracticeAgain,
  onClose,
  loggingPractice,
  practiceLogged,
  onLogPractice,
  resolveQuestionNoteId,
}: QuizSessionSummaryBarProps) {
  const zh = lang === "zh-Hant";
  const entries = Object.entries(pendingOutcomes);
  const answeredCount = entries.length;
  const totalCount = displayedQuestions.length;
  const correctCount = entries.filter(([, v]) => v.is_correct).length;
  const wrongCount = entries.filter(([, v]) => !v.is_correct).length;
  const unansweredCount = Math.max(0, totalCount - answeredCount);
  const answeredQuestions = entries
    .map(([rawIdx]) => displayedQuestions[Number(rawIdx)])
    .filter((item): item is QuizQuestion => Boolean(item));
  const suggestion = computeSuggestedRating({
    correctCount,
    answeredQuestions,
    allQuestions: displayedQuestions,
    elapsedSeconds,
    timeLimitSeconds,
    paceTargets,
  });
  const accuracyPct = suggestion.accuracyPct;
  const accuracyDenominator = suggestion.accuracyDenominator;
  const suggestedRating = suggestion.rating;
  const suggestedLabel = `${suggestedRating} ${reviewGradeLabel(suggestedRating, lang)}`;
  const timingNote = suggestion.countsUnansweredAsWrong
    ? zh
      ? "限時未答計分"
      : "Timed: skipped counted"
    : suggestion.isTightLimit
      ? zh
        ? "限時較緊 · 依已作答計分"
        : "Tight limit · answered only"
      : null;
  const paceTag =
    suggestion.pacePenalty > 0
      ? suggestion.paceTier === "overtime"
        ? zh
          ? `超時 -${suggestion.pacePenalty}`
          : `Overtime -${suggestion.pacePenalty}`
        : zh
          ? `節奏偏慢 -${suggestion.pacePenalty}`
          : `Slow -${suggestion.pacePenalty}`
      : suggestion.paceTier === "fast" && suggestion.avgSecondsPerQuestion > 0
        ? zh
          ? "流暢"
          : "Fluent"
        : null;

  if (reviewExpanded || !collapseQuestionsOnSubmit) {
    return (
      <div
        ref={summaryRef}
        className={`sticky ${
          externalHud ? "top-[57px] z-10" : "top-0 z-20"
        } -mx-1 rounded-xl border border-zinc-200/90 bg-white/95 backdrop-blur-md shadow-[0_6px_20px_-12px_rgba(15,23,42,0.14)] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2`}
      >
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
          <span
            className="px-2 py-0.5 rounded-md bg-zinc-950 text-white font-semibold"
            title={timingNote ?? undefined}
          >
            {accuracyPct}% ({correctCount}/{accuracyDenominator})
          </span>
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-200 bg-white text-zinc-700"
            title={
              suggestion.avgSecondsPerQuestion > 0
                ? zh
                  ? `總計 ${formatQuizDuration(elapsedSeconds)} · 平均每題 ${suggestion.avgSecondsPerQuestion} 秒`
                  : `Total ${formatQuizDuration(elapsedSeconds)} · Avg ${suggestion.avgSecondsPerQuestion}s/q`
                : undefined
            }
          >
            <Clock size={11} />
            <span>
              {formatQuizDuration(elapsedSeconds)}
              {suggestion.avgSecondsPerQuestion > 0
                ? ` · ${suggestion.avgSecondsPerQuestion}s/${zh ? "題" : "q"}`
                : ""}
            </span>
          </span>
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-200 bg-white text-zinc-800"
            title={
              zh
                ? `依正確率 ${accuracyPct}%（基準 ${suggestion.baseRating}/4）與平均每題 ${suggestion.avgSecondsPerQuestion} 秒綜合評估`
                : `Based on ${accuracyPct}% accuracy (base ${suggestion.baseRating}/4) and ${suggestion.avgSecondsPerQuestion}s/q pace`
            }
          >
            <span>{zh ? `建議 ${suggestedLabel}` : `Suggested ${suggestedLabel}`}</span>
            {paceTag && (
              <span
                className={`px-1 py-0.5 rounded text-[10px] font-sans font-medium leading-none ${
                  suggestion.pacePenalty > 0
                    ? "bg-amber-100 text-amber-800"
                    : "bg-emerald-100 text-emerald-800"
                }`}
              >
                {paceTag}
              </span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <QuizProgressNav
            variant="inline"
            answeredCount={answeredCount}
            totalCount={totalCount}
            items={hudQuestions}
            onJump={onJumpToQuestion}
            lang={lang}
          />
          {collapseQuestionsOnSubmit && (
            <button
              type="button"
              onClick={() => onToggleReviewExpanded(false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium text-zinc-700 cursor-pointer transition-colors"
            >
              <ChevronUp size={13} />
              <span>{zh ? "收合作答與解析" : "Hide Review"}</span>
            </button>
          )}
          {showPracticeActions && (
            <button
              type="button"
              disabled={loggingPractice || practiceLogged}
              onClick={onLogPractice}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                practiceLogged
                  ? "bg-zinc-100 text-zinc-700 border border-zinc-300 cursor-default"
                  : "bg-zinc-950 hover:bg-zinc-800 text-white cursor-pointer"
              }`}
            >
              {loggingPractice ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <CheckCircle2 size={12} />
              )}
              <span>
                {practiceLogged
                  ? zh
                    ? "已記錄練習"
                    : "Logged"
                  : zh
                    ? "記錄練習"
                    : "Log Practice"}
              </span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={summaryRef}
      className="mentorion-view-enter rounded-2xl border border-zinc-900 bg-zinc-50 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold font-display text-zinc-950">
            {zh ? "本次測驗結果總結" : "Session Result Summary"}
          </h4>
          <p className="text-xs text-zinc-500 mt-0.5">
            {zh
              ? `答對 ${correctCount} 題 · 答錯 ${wrongCount} 題 · 未作答 ${unansweredCount} 題`
              : `${correctCount} correct · ${wrongCount} wrong · ${unansweredCount} skipped`}
            {timingNote ? ` · ${timingNote}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <span className="px-2.5 py-1 rounded-lg bg-zinc-950 text-white font-semibold">
            {accuracyPct}% ({correctCount}/{accuracyDenominator})
          </span>
          <span
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-300 bg-white text-zinc-700"
            title={
              suggestion.avgSecondsPerQuestion > 0
                ? zh
                  ? `總計 ${formatQuizDuration(elapsedSeconds)} · 平均每題 ${suggestion.avgSecondsPerQuestion} 秒`
                  : `Total ${formatQuizDuration(elapsedSeconds)} · Avg ${suggestion.avgSecondsPerQuestion}s/q`
                : undefined
            }
          >
            <Clock size={11} />
            <span>
              {formatQuizDuration(elapsedSeconds)}
              {suggestion.avgSecondsPerQuestion > 0
                ? ` · ${suggestion.avgSecondsPerQuestion}s/${zh ? "題" : "q"}`
                : ""}
            </span>
          </span>
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-300 bg-white text-zinc-800"
            title={
              zh
                ? `依正確率 ${accuracyPct}%（基準 ${suggestion.baseRating}/4）與平均每題 ${suggestion.avgSecondsPerQuestion} 秒綜合評估`
                : `Based on ${accuracyPct}% accuracy (base ${suggestion.baseRating}/4) and ${suggestion.avgSecondsPerQuestion}s/q pace`
            }
          >
            <span>
              {zh ? `建議評分 ${suggestedLabel}` : `Suggested ${suggestedLabel}`}
            </span>
            {paceTag && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-medium ${
                  suggestion.pacePenalty > 0
                    ? "bg-amber-100 text-amber-800"
                    : "bg-emerald-100 text-emerald-800"
                }`}
              >
                {paceTag}
              </span>
            )}
          </span>
        </div>
      </div>

      {/* Question mastery dot strip (click any pill to expand & jump to question below) */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {displayedQuestions.map((dq, qIdx) => {
          const dqId = dq.id || `temp_${resolveQuestionNoteId(dq) ?? 0}_${qIdx}`;
          const dqMeta = getMasteryDotMeta(masteryMap[dqId]?.mastery_score, lang);
          return (
            <button
              key={dqId}
              type="button"
              onClick={() => {
                onToggleReviewExpanded(true);
                window.requestAnimationFrame(() => {
                  onJumpToQuestion(qIdx);
                });
              }}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 hover:bg-zinc-50 text-[11px] font-mono text-zinc-700 cursor-pointer transition-colors"
              title={
                zh
                  ? `Q${qIdx + 1}: ${dqMeta.label}（點擊跳到該題檢視）`
                  : `Q${qIdx + 1}: ${dqMeta.label} (click to jump)`
              }
            >
              <span className={`w-2 h-2 rounded-full ${dqMeta.dotClass}`} />
              <span>Q{qIdx + 1}</span>
            </button>
          );
        })}
      </div>

      {collapseQuestionsOnSubmit && (
        <div className="pt-1">
          <button
            type="button"
            onClick={() => onToggleReviewExpanded(!reviewExpanded)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 text-xs font-medium text-zinc-700 cursor-pointer transition-colors"
          >
            {reviewExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            <span>
              {reviewExpanded
                ? zh
                  ? "收合作答與解析"
                  : "Hide Questions & Review"
                : zh
                  ? `展開作答與解析 (${totalCount} 題)`
                  : `Review Answers & Explanations (${totalCount})`}
            </span>
          </button>
        </div>
      )}

      {showPracticeActions ? (
        <div className="pt-2 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPracticeAgain}
              className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
            >
              {zh ? "重新設定並再練一次" : "Practice Again"}
            </button>
            {!isInterleaved && (
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                {zh ? "關閉" : "Close"}
              </button>
            )}
          </div>
          <button
            type="button"
            disabled={loggingPractice || practiceLogged}
            onClick={onLogPractice}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium transition-colors ${
              practiceLogged
                ? "bg-zinc-100 text-zinc-700 border border-zinc-300 cursor-default"
                : "bg-zinc-950 hover:bg-zinc-800 text-white cursor-pointer"
            }`}
          >
            {loggingPractice ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <CheckCircle2 size={14} />
            )}
            <span>
              {practiceLogged
                ? zh
                  ? "已記錄練習"
                  : "Logged"
                : zh
                  ? "記錄練習"
                  : "Log Practice"}
            </span>
          </button>
        </div>
      ) : (
        <p className="text-xs text-zinc-600 pt-1 border-t border-zinc-200">
          {zh
            ? `已依本次作答正確率（${accuracyPct}%${timingNote ? `，${timingNote}` : ""}）與平均作答節奏（${suggestion.avgSecondsPerQuestion} 秒/題）自動帶入下方建議評分（${suggestedLabel}），可直接改選並完成本次複習。`
            : `Suggested grade (${suggestedLabel}) from ${accuracyPct}% accuracy${timingNote ? ` (${timingNote})` : ""} and ${suggestion.avgSecondsPerQuestion}s/q pace has been pre-filled below.`}
        </p>
      )}
    </div>
  );
}
