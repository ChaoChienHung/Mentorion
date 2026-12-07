import { useCallback, useEffect, useState } from "react";
import { Check, CheckCircle2, Loader2, Lock, Plus, Send, Sparkles, X } from "lucide-react";
import type { Note, QuestionMasteryItem, QuizQuestion } from "../types";
import type { MentorionLang } from "../i18n";
import { toLocalDateStr } from "../utils/date";
import { ManualQuestionComposer } from "./ManualQuestionComposer";
import { QuizSetupPanel } from "./QuizSetupPanel";

export type { QuizQuestion } from "../types";

interface SocraticState {
  round: number;
  action: "hint" | "commit";
  hint?: string | null;
  followup_question?: string | null;
  missing_points: string[];
  sm2_rating?: number | null;
  summary: string;
  strengths: string[];
}

interface EssayGrade {
  score: number;
  correct_points: string[];
  corrections: string[];
  suggestions: string[];
  summary_feedback: string;
}

export interface QuizSessionSummary {
  answered: number;
  correct: number;
  wrong: number;
  total: number;
  accuracyPct: number;
  suggestedRating: number;
}

function getMasteryDotMeta(score: number | undefined, zh: boolean) {
  if (score === undefined || score <= 0) {
    return {
      dotClass: "bg-zinc-300",
      textClass: "text-zinc-500",
      label: zh ? "未練過" : "Unseen",
    };
  }
  if (score <= 2) {
    return {
      dotClass: "bg-rose-500",
      textClass: "text-rose-700",
      label: zh ? `不熟 ${score}/5` : `Weak ${score}/5`,
    };
  }
  if (score === 3) {
    return {
      dotClass: "bg-amber-400",
      textClass: "text-amber-700",
      label: zh ? "模糊 3/5" : "Fair 3/5",
    };
  }
  return {
    dotClass: "bg-emerald-500",
    textClass: "text-emerald-700",
    label: zh ? `精熟 ${score}/5` : `Mastered ${score}/5`,
  };
}

interface QuizPanelProps {
  note: Note;
  lang?: MentorionLang;
  initialQuestions?: QuizQuestion[];
  standalone?: boolean;
  mode?: "quiz" | "revision" | "practice";
  onPracticeLogged?: () => Promise<void> | void;
  onSessionSubmitted?: (summary: QuizSessionSummary) => void;
  onClose: () => void;
}

function getSavedSourceDir(): string | null {
  try {
    const raw = window.localStorage.getItem("mentorion-schema-config");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { source_dir?: string };
    return parsed.source_dir || null;
  } catch {
    return null;
  }
}

export function QuizPanel({
  note,
  lang = "zh-Hant",
  initialQuestions,
  standalone,
  mode = "quiz",
  onPracticeLogged,
  onSessionSubmitted,
  onClose,
}: QuizPanelProps) {
  const zh = lang === "zh-Hant";
  const isStandalone = standalone ?? !initialQuestions;

  const [questions, setQuestions] = useState<QuizQuestion[]>(initialQuestions ?? []);
  const [sessionQuestions, setSessionQuestions] = useState<QuizQuestion[]>(initialQuestions ?? []);
  const [stage, setStage] = useState<"setup" | "quiz">(initialQuestions ? "quiz" : "setup");
  const [masteryMap, setMasteryMap] = useState<Record<string, QuestionMasteryItem>>({});

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string>>({});
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const [essayDrafts, setEssayDrafts] = useState<Record<number, string>>({});
  const [fibDrafts, setFibDrafts] = useState<Record<number, string[]>>({});
  const [composerOpen, setComposerOpen] = useState(false);
  const [essayGrades, setEssayGrades] = useState<Record<number, EssayGrade>>({});
  const [gradingIdx, setGradingIdx] = useState<number | null>(null);
  const [socraticByIdx, setSocraticByIdx] = useState<Record<number, SocraticState>>({});
  const [socraticLoadingIdx, setSocraticLoadingIdx] = useState<number | null>(null);
  const [remediatingIdx, setRemediatingIdx] = useState<number | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [llmAvailable, setLlmAvailable] = useState<boolean>(true);
  const [llmLockReason, setLlmLockReason] = useState<string | null>(null);

  const [recordedAttemptIdx, setRecordedAttemptIdx] = useState<Record<number, boolean>>({});
  const [answerOutcomeByIdx, setAnswerOutcomeByIdx] = useState<Record<number, "correct" | "wrong">>({});
  const [sessionSubmitted, setSessionSubmitted] = useState(false);
  const [loggingPractice, setLoggingPractice] = useState(false);
  const [practiceLogged, setPracticeLogged] = useState(false);

  const displayedQuestions = initialQuestions ?? sessionQuestions;

  useEffect(() => {
    let active = true;
    fetch("/api/llm/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setLlmAvailable(Boolean(data.available));
        setLlmLockReason(data.lock_reasons?.llm || null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const loadMastery = useCallback(async () => {
    try {
      const res = await fetch(`/api/questions/mastery?note_id=${note.id}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.mastery) {
        setMasteryMap(data.mastery as Record<string, QuestionMasteryItem>);
      }
    } catch {
      // non-fatal
    }
  }, [note.id]);

  useEffect(() => {
    void loadMastery();
  }, [loadMastery]);

  const resetSessionInteractions = () => {
    setSelectedAnswers({});
    setRevealed({});
    setEssayDrafts({});
    setFibDrafts({});
    setEssayGrades({});
    setSocraticByIdx({});
    setRecordedAttemptIdx({});
    setAnswerOutcomeByIdx({});
    setSessionSubmitted(false);
    setPracticeLogged(false);
  };

  const loadQuestions = useCallback(
    async (forceLlmOnly: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const endpoint = forceLlmOnly ? "/api/quiz/generate" : "/api/quiz/load";
        const body = forceLlmOnly
          ? {
              note_id: note.id,
              title: note.title,
              content: note.content,
              count: 3,
              question_types: ["mcq", "true_false", "fill_in_blank"],
              language: lang,
            }
          : {
              note_id: note.id,
              title: note.title,
              content: note.content,
              source_dir: getSavedSourceDir(),
              generate_if_empty: true,
              count: 3,
              question_types: ["mcq", "true_false", "fill_in_blank"],
              language: lang,
            };

        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Failed to load questions");
        const qs = (data.questions || []) as QuizQuestion[];
        setQuestions(qs);
        resetSessionInteractions();
        if (!initialQuestions) {
          setStage("setup");
        }
        setLoadedOnce(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [initialQuestions, lang, note.content, note.id, note.title],
  );

  useEffect(() => {
    if (initialQuestions && initialQuestions.length > 0) {
      setQuestions(initialQuestions);
      setSessionQuestions(initialQuestions);
      resetSessionInteractions();
      setStage("quiz");
      setLoadedOnce(true);
      return;
    }
    void loadQuestions(false);
  }, [initialQuestions, loadQuestions]);

  const recordAttempt = async (
    idx: number,
    q: QuizQuestion,
    opts: { is_correct?: boolean; mastery_rating?: number },
  ) => {
    const qid = q.id || `temp_${note.id}_${idx}`;
    const alreadyRecorded = Boolean(recordedAttemptIdx[idx]);
    setRecordedAttemptIdx((prev) => ({ ...prev, [idx]: true }));
    if (typeof opts.is_correct === "boolean") {
      setAnswerOutcomeByIdx((prev) => ({ ...prev, [idx]: opts.is_correct ? "correct" : "wrong" }));
    } else if (typeof opts.mastery_rating === "number") {
      const ratingVal = opts.mastery_rating;
      setAnswerOutcomeByIdx((prev) => ({ ...prev, [idx]: ratingVal >= 3 ? "correct" : "wrong" }));
    }
    try {
      const res = await fetch("/api/questions/attempt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          question_id: qid,
          difficulty_stars:
            typeof q.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5
              ? Math.round(q.difficulty)
              : null,
          is_correct: opts.is_correct,
          mastery_rating: opts.mastery_rating,
          mode,
          update_only: alreadyRecorded,
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setMasteryMap((prev) => ({
        ...prev,
        [qid]: {
          mastery_score: data.mastery_score,
          attempts: data.attempts,
          correct_count: data.correct_count,
          last_practiced_at: data.last_practiced_at,
          next_review_date: data.next_review_date,
        },
      }));
    } catch {
      // non-fatal
    }
  };

  const handleGradeEssay = async (idx: number, q: QuizQuestion) => {
    const answerText = (essayDrafts[idx] || "").trim();
    if (!answerText) return;
    setGradingIdx(idx);
    setError(null);
    try {
      const res = await fetch("/api/quiz/grade-essay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          title: note.title,
          content: note.content,
          prompt: q.prompt,
          user_answer: answerText,
          reference_points: q.reference_points || q.rubric || [],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to grade essay");
      const grade = data as EssayGrade;
      setEssayGrades((prev) => ({ ...prev, [idx]: grade }));
      setRevealed((prev) => ({ ...prev, [idx]: true }));
      void recordAttempt(idx, q, {
        is_correct: grade.score >= 3,
        mastery_rating: Math.max(1, Math.min(5, Math.round(grade.score))),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGradingIdx(null);
    }
  };

  const handleSocraticProbe = async (idx: number, q: QuizQuestion) => {
    const answerText = (essayDrafts[idx] || "").trim();
    if (!answerText) return;
    setSocraticLoadingIdx(idx);
    setError(null);
    const nextRound = (socraticByIdx[idx]?.round || 0) + 1;
    try {
      const res = await fetch("/api/coach/socratic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          title: note.title,
          content: note.content,
          prompt: q.prompt,
          user_answer: answerText,
          reference_points: q.reference_points || q.rubric || [],
          round_number: Math.min(3, nextRound),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to run Socratic probe");
      setSocraticByIdx((prev) => ({
        ...prev,
        [idx]: {
          round: nextRound,
          action: data.action,
          hint: data.hint,
          followup_question: data.followup_question,
          missing_points: data.missing_points || [],
          sm2_rating: data.sm2_rating,
          summary: data.summary || "",
          strengths: data.strengths || [],
        },
      }));
      if (data.action === "commit") {
        setRevealed((prev) => ({ ...prev, [idx]: true }));
        const sm2 = typeof data.sm2_rating === "number" ? data.sm2_rating : undefined;
        void recordAttempt(idx, q, {
          is_correct: sm2 !== undefined ? sm2 >= 3 : undefined,
          mastery_rating: sm2 !== undefined ? Math.max(1, Math.min(5, Math.round(sm2))) : undefined,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSocraticLoadingIdx(null);
    }
  };

  const handleRemediate = async (idx: number, q: QuizQuestion, userAnswer: string, gapNotes = "") => {
    setRemediatingIdx(idx);
    setError(null);
    try {
      const res = await fetch("/api/coach/remediate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          missed_prompt: q.prompt,
          user_answer: userAnswer,
          gap_notes: gapNotes,
          count: 2,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to generate remediation questions");
      const added = (data.added_questions || []) as QuizQuestion[];
      if (added.length > 0) {
        setQuestions((prev) => [...prev, ...added]);
        setSessionQuestions((prev) => [...prev, ...added]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemediatingIdx(null);
    }
  };

  const handleLogPractice = async () => {
    if (loggingPractice || practiceLogged) return;
    setLoggingPractice(true);
    setError(null);
    try {
      const res = await fetch("/api/tasks/practice-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_id: note.id,
          scheduled_date: toLocalDateStr(),
          questions_answered: Object.keys(recordedAttemptIdx).length,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Failed to log practice task");
      setPracticeLogged(true);
      await onPracticeLogged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoggingPractice(false);
    }
  };

  return (
    <div className="space-y-5">
      {!initialQuestions && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold font-display text-zinc-950">
              {zh ? "主動回憶測驗" : "Active Recall Quiz"}
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              {zh
                ? "集中題庫 + 去重 AI 出題 + 熟練度追蹤"
                : "Centralized question bank + deduplicated LLM generation + mastery tracking."}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-zinc-300 bg-white hover:border-zinc-900 text-zinc-900 transition-colors cursor-pointer"
            >
              <Plus size={13} />
              <span>{zh ? "新增題目" : "Add Question"}</span>
            </button>
            <button
              type="button"
              disabled={loading || !llmAvailable}
              onClick={() => void loadQuestions(true)}
              title={
                llmAvailable
                  ? undefined
                  : llmLockReason || (zh ? "未設定 LLM API Key" : "LLM API key not configured")
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors cursor-pointer"
            >
              {loading ? (
                <Loader2 size={13} className="animate-spin" />
              ) : !llmAvailable ? (
                <Lock size={13} />
              ) : (
                <Sparkles size={13} />
              )}
              <span>{zh ? "AI 生成新題目" : "Generate New Questions (LLM)"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
              title={zh ? "關閉" : "Close"}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {composerOpen && (
        <ManualQuestionComposer
          note={note}
          lang={lang}
          onCreated={() => void loadQuestions(false)}
          onClose={() => setComposerOpen(false)}
        />
      )}

      {!llmAvailable && !initialQuestions && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 text-xs text-zinc-600">
          <Lock size={13} className="shrink-0 text-zinc-500" />
          <span>{zh ? "未偵測到任何 LLM API Key" : "No LLM API key detected"}</span>
        </div>
      )}

      {error && !(!llmAvailable && /api key/i.test(error)) && (
        <div className="px-4 py-3 rounded-xl border border-zinc-300 bg-zinc-100 text-xs text-zinc-700">
          {error}
        </div>
      )}

      {loading && (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-500">
          <Loader2 size={15} className="animate-spin" />
          <span>{zh ? "載入題庫中..." : "Loading questions..."}</span>
        </div>
      )}

      {(loadedOnce || (!llmAvailable && Boolean(error && /api key/i.test(error)))) &&
        questions.length === 0 &&
        !loading && (
          <div className="px-5 py-6 rounded-xl border border-zinc-200 bg-zinc-50 text-sm text-zinc-500">
            {zh ? (
              <>
                目前尚無已儲存的題目。請點擊 <strong className="text-zinc-900">+ 新增題目</strong> 手動出題
                {llmAvailable ? (
                  <>
                    ，或點擊 <strong className="text-zinc-900">AI 生成新題目</strong>。
                  </>
                ) : (
                  "。"
                )}
              </>
            ) : (
              <>
                No questions saved yet. Click <strong className="text-zinc-900">+ Add Question</strong> to author one manually
                {llmAvailable ? (
                  <>
                    {" "}or <strong className="text-zinc-900">Generate New Questions (LLM)</strong>.
                  </>
                ) : (
                  "."
                )}
              </>
            )}
          </div>
        )}

      {/* UNIFIED STAGE A: QUIZ SETUP PANEL */}
      {!initialQuestions && stage === "setup" && questions.length > 0 && !loading && (
        <QuizSetupPanel
          questions={questions}
          masteryMap={masteryMap}
          lang={lang}
          onCancel={onClose}
          onStart={(picked) => {
            setSessionQuestions(picked);
            resetSessionInteractions();
            setStage("quiz");
          }}
        />
      )}

      {/* UNIFIED STAGE B: ACTIVE QUIZ QUESTIONS */}
      {stage === "quiz" && displayedQuestions.length > 0 && (
        <div className="space-y-4">
          {!initialQuestions && (
            <div className="flex items-center justify-between gap-2 pb-1">
              <button
                type="button"
                onClick={() => setStage("setup")}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-950 cursor-pointer"
              >
                ← {zh ? "返回題目設定" : "Back to Quiz Setup"}
              </button>
              <span className="text-xs font-mono text-zinc-400">
                {zh ? `本次共 ${displayedQuestions.length} 題` : `${displayedQuestions.length} questions`}
              </span>
            </div>
          )}

          {displayedQuestions.map((q, idx) => {
            const chosen = selectedAnswers[idx];
            const isRevealed = !!revealed[idx];
            const isEssay = q.type === "short_essay" || q.type === "essay";
            const grade = essayGrades[idx];
            const qid = q.id || `temp_${note.id}_${idx}`;
            const qMastery = masteryMap[qid];
            const masteryMeta = getMasteryDotMeta(qMastery?.mastery_score, zh);
            const diffStars =
              typeof q.difficulty === "number" && q.difficulty >= 1 && q.difficulty <= 5
                ? Math.round(q.difficulty)
                : null;

            return (
              <div
                key={q.id || idx}
                className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  <span>
                    Q{idx + 1} · {q.type.replace("_", " ")}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-zinc-200 bg-white normal-case font-sans font-medium ${masteryMeta.textClass}`}
                      title={zh ? "目前本題熟練度" : "Current question mastery"}
                    >
                      <span className={`w-2 h-2 rounded-full shrink-0 ${masteryMeta.dotClass}`} />
                      <span>{masteryMeta.label}</span>
                    </span>
                    {diffStars !== null && (
                      <span
                        className="px-2 py-0.5 rounded border border-zinc-300 bg-white text-zinc-900 tracking-tight"
                        title={zh ? `難度 ${diffStars} 顆星` : `Difficulty ${diffStars}/5`}
                      >
                        {"★".repeat(diffStars)}
                        <span className="text-zinc-300">{"★".repeat(5 - diffStars)}</span>
                      </span>
                    )}
                    {q.bloom_level && (
                      <span className="px-2 py-0.5 rounded border border-zinc-300 bg-white text-zinc-700">
                        {q.bloom_level}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded bg-zinc-200/70 text-zinc-600">
                      {q.source}
                    </span>
                  </div>
                </div>

                <p className="text-[15.5px] font-medium text-zinc-950 leading-relaxed">
                  {q.prompt}
                </p>

                {q.type === "mcq" && q.options && (
                  <div className="space-y-2">
                    {q.options.map((opt) => {
                      const isPicked = chosen === opt;
                      const isCorrect = opt === String(q.answer);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            setSelectedAnswers((prev) => ({ ...prev, [idx]: opt }));
                            setRevealed((prev) => ({ ...prev, [idx]: true }));
                            void recordAttempt(idx, q, { is_correct: isCorrect });
                          }}
                          className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border text-left text-[14px] transition-colors cursor-pointer ${
                            isRevealed && isCorrect
                              ? "bg-zinc-950 border-zinc-950 text-white font-medium"
                              : isPicked && isRevealed && !isCorrect
                                ? "bg-zinc-200 border-zinc-400 text-zinc-700 line-through"
                                : "bg-white border-zinc-200 hover:border-zinc-400 text-zinc-800"
                          }`}
                        >
                          <span>{opt}</span>
                          {isRevealed && isCorrect && <Check size={15} />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {q.type === "fill_in_blank" && q.blanks && q.blanks.length > 0 && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {q.blanks.map((expected, bIdx) => {
                        const val = (fibDrafts[idx] || [])[bIdx] || "";
                        const isCorrect =
                          isRevealed &&
                          val.trim().toLowerCase() === expected.trim().toLowerCase();
                        return (
                          <div key={bIdx} className="space-y-1">
                            <label className="text-[11px] font-mono text-zinc-400 block">
                              Blank #{bIdx + 1}
                            </label>
                            <input
                              type="text"
                              value={val}
                              onChange={(e) => {
                                const nextArr = [...(fibDrafts[idx] || [])];
                                nextArr[bIdx] = e.target.value;
                                setFibDrafts((prev) => ({ ...prev, [idx]: nextArr }));
                              }}
                              placeholder={`Fill blank #${bIdx + 1}...`}
                              className={`w-full px-3.5 py-2 rounded-xl border text-sm focus:outline-none ${
                                isRevealed
                                  ? isCorrect
                                    ? "bg-zinc-950 text-white border-zinc-950"
                                    : "bg-zinc-100 text-zinc-700 border-zinc-400"
                                  : "bg-white border-zinc-200 focus:border-zinc-900 text-zinc-900"
                              }`}
                            />
                            {isRevealed && !isCorrect && (
                              <div className="text-xs font-mono text-zinc-600">
                                → <strong className="text-zinc-950">{expected}</strong>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {!isRevealed && (
                      <button
                        type="button"
                        onClick={() => {
                          setRevealed((prev) => ({ ...prev, [idx]: true }));
                          const allRight = (q.blanks || []).every(
                            (expected, bi) =>
                              ((fibDrafts[idx] || [])[bi] || "").trim().toLowerCase() ===
                              expected.trim().toLowerCase(),
                          );
                          void recordAttempt(idx, q, { is_correct: allRight });
                        }}
                        className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
                      >
                        {zh ? "檢查填空答案" : "Check Blanks"}
                      </button>
                    )}
                  </div>
                )}

                {q.type === "true_false" && (
                  <div className="flex gap-3">
                    {(["true", "false"] as const).map((val) => {
                      const isCorrect = String(q.answer) === val;
                      const isPicked = chosen === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => {
                            setSelectedAnswers((prev) => ({ ...prev, [idx]: val }));
                            setRevealed((prev) => ({ ...prev, [idx]: true }));
                            void recordAttempt(idx, q, { is_correct: isCorrect });
                          }}
                          className={`px-5 py-2.5 rounded-xl border text-sm font-medium capitalize transition-colors cursor-pointer ${
                            isRevealed && isCorrect
                              ? "bg-zinc-950 border-zinc-950 text-white"
                              : isPicked && isRevealed && !isCorrect
                                ? "bg-zinc-200 border-zinc-400 text-zinc-600 line-through"
                                : "bg-white border-zinc-200 hover:border-zinc-400 text-zinc-800"
                          }`}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                )}

                {isEssay && (
                  <div className="space-y-3">
                    <textarea
                      rows={q.type === "essay" ? 5 : 3}
                      value={essayDrafts[idx] || ""}
                      onChange={(e) =>
                        setEssayDrafts((prev) => ({ ...prev, [idx]: e.target.value }))
                      }
                      placeholder="Write your explanation here for LLM grading & feedback..."
                      className="w-full px-4 py-3 rounded-xl border border-zinc-200 bg-white focus:border-zinc-900 focus:outline-none text-sm leading-relaxed"
                    />
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={!llmAvailable || gradingIdx === idx || !(essayDrafts[idx] || "").trim()}
                        onClick={() => void handleGradeEssay(idx, q)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer"
                      >
                        {gradingIdx === idx ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : !llmAvailable ? (
                          <Lock size={13} />
                        ) : (
                          <Send size={13} />
                        )}
                        <span>Grade with LLM</span>
                      </button>
                      <button
                        type="button"
                        disabled={!llmAvailable || socraticLoadingIdx === idx || !(essayDrafts[idx] || "").trim()}
                        onClick={() => void handleSocraticProbe(idx, q)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-300 bg-white hover:border-zinc-900 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-800 text-xs font-medium cursor-pointer"
                      >
                        {socraticLoadingIdx === idx ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : !llmAvailable ? (
                          <Lock size={13} />
                        ) : (
                          <Sparkles size={13} />
                        )}
                        <span>Socratic Hint</span>
                      </button>
                      {!isRevealed && (
                        <button
                          type="button"
                          onClick={() => setRevealed((prev) => ({ ...prev, [idx]: true }))}
                          className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-400 text-xs font-medium text-zinc-700 cursor-pointer"
                        >
                          Show Reference Points
                        </button>
                      )}
                    </div>

                    {socraticByIdx[idx] && (
                      <div className="rounded-xl border border-zinc-300 bg-white p-4 space-y-2 text-sm">
                        <div className="flex items-center justify-between text-xs font-mono uppercase tracking-wider text-zinc-500">
                          <span>Socratic Round {socraticByIdx[idx].round}</span>
                          {socraticByIdx[idx].action === "commit" &&
                            socraticByIdx[idx].sm2_rating !== null &&
                            socraticByIdx[idx].sm2_rating !== undefined && (
                              <span className="px-2.5 py-0.5 rounded-full bg-zinc-950 text-white font-semibold">
                                SM-2: {socraticByIdx[idx].sm2_rating} / 5
                              </span>
                            )}
                        </div>
                        <p className="text-zinc-800">{socraticByIdx[idx].summary}</p>
                        {socraticByIdx[idx].hint && (
                          <p className="text-xs text-zinc-600">
                            <strong className="text-zinc-900">Hint: </strong>
                            {socraticByIdx[idx].hint}
                          </p>
                        )}
                        {socraticByIdx[idx].followup_question && (
                          <p className="text-xs font-medium text-zinc-900 bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2">
                            Follow-up: {socraticByIdx[idx].followup_question}
                          </p>
                        )}
                      </div>
                    )}

                    {grade && (
                      <div className="rounded-xl border border-zinc-300 bg-white p-4 space-y-3 text-sm">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-zinc-950">LLM Evaluation</span>
                          <span className="px-2.5 py-1 rounded-full bg-zinc-950 text-white font-mono text-xs font-semibold">
                            Score: {grade.score} / 5
                          </span>
                        </div>
                        <p className="text-zinc-700 leading-relaxed">{grade.summary_feedback}</p>
                        {grade.correct_points.length > 0 && (
                          <div>
                            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-1">
                              Correct Points
                            </div>
                            <ul className="list-disc pl-5 space-y-0.5 text-zinc-700">
                              {grade.correct_points.map((pt, i) => (
                                <li key={i}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {grade.corrections.length > 0 && (
                          <div>
                            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-1">
                              Corrections & Gaps
                            </div>
                            <ul className="list-disc pl-5 space-y-0.5 text-zinc-700">
                              {grade.corrections.map((pt, i) => (
                                <li key={i}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {grade.suggestions.length > 0 && (
                          <div>
                            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-1">
                              Suggestions
                            </div>
                            <ul className="list-disc pl-5 space-y-0.5 text-zinc-600">
                              {grade.suggestions.map((pt, i) => (
                                <li key={i}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {(q.type === "short_answer" || q.type === "open") && !isRevealed && (
                  <button
                    type="button"
                    onClick={() => setRevealed((prev) => ({ ...prev, [idx]: true }))}
                    className="px-4 py-2 rounded-lg border border-zinc-300 bg-white hover:border-zinc-500 text-xs font-medium text-zinc-800 cursor-pointer"
                  >
                    Reveal Reference Answer
                  </button>
                )}

                {isRevealed && (
                  <div className="pt-3 border-t border-zinc-200 space-y-3 text-[14px] text-zinc-700">
                    {q.type === "short_answer" && q.answer && (
                      <p>
                        <strong className="text-zinc-950">Answer: </strong>
                        {String(q.answer)}
                      </p>
                    )}
                    {q.reference_points && q.reference_points.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1">
                        {q.reference_points.map((pt, i) => (
                          <li key={i}>{pt}</li>
                        ))}
                      </ul>
                    )}
                    {q.explanation && (
                      <p className="text-zinc-500 leading-relaxed">{q.explanation}</p>
                    )}

                    {/* Per-question Mastery Feedback Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-medium text-zinc-500">
                        {zh ? "調整本題熟練度" : "Rate question mastery"}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {([
                          { score: 1, zh: "不熟 (1)", en: "Weak (1)" },
                          { score: 3, zh: "模糊 (3)", en: "Fair (3)" },
                          { score: 5, zh: "精熟 (5)", en: "Mastered (5)" },
                        ] as const).map((item) => {
                          const active = qMastery?.mastery_score === item.score;
                          return (
                            <button
                              key={item.score}
                              type="button"
                              onClick={() =>
                                void recordAttempt(idx, q, {
                                  mastery_rating: item.score,
                                  is_correct: item.score >= 4,
                                })
                              }
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                                active
                                  ? "bg-zinc-950 text-white border-zinc-950"
                                  : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-500"
                              }`}
                            >
                              {zh ? item.zh : item.en}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {((q.type === "mcq" && chosen && chosen !== String(q.answer)) ||
                      (q.type === "true_false" && chosen && chosen !== String(q.answer)) ||
                      (grade && grade.score <= 2)) && (
                      <div className="pt-1">
                        <button
                          type="button"
                          disabled={!llmAvailable || remediatingIdx === idx}
                          onClick={() =>
                            void handleRemediate(
                              idx,
                              q,
                              isEssay ? essayDrafts[idx] || "" : chosen || "",
                              grade ? grade.corrections.join("; ") : "",
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-900 bg-white hover:bg-zinc-950 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed text-zinc-900 text-xs font-medium transition-colors cursor-pointer"
                        >
                          {remediatingIdx === idx ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : !llmAvailable ? (
                            <Lock size={13} />
                          ) : (
                            <Sparkles size={13} />
                          )}
                          <span>Generate Weak-Spot Remediation Questions</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Session Submit Bar & Result Summary */}
          {(() => {
            const totalCount = displayedQuestions.length;
            const answeredCount = Object.keys(recordedAttemptIdx).length;
            const correctCount = Object.values(answerOutcomeByIdx).filter((v) => v === "correct").length;
            const wrongCount = Object.values(answerOutcomeByIdx).filter((v) => v === "wrong").length;
            const unansweredCount = Math.max(0, totalCount - answeredCount);
            const accuracyPct = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;
            const suggestedRating =
              accuracyPct >= 90 ? 5 : accuracyPct >= 75 ? 4 : accuracyPct >= 55 ? 3 : accuracyPct >= 35 ? 2 : 1;

            if (!sessionSubmitted) {
              return (
                <div className="pt-4 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-mono text-zinc-500">
                    {zh
                      ? `作答進度：${answeredCount} / ${totalCount} 題`
                      : `Progress: ${answeredCount} / ${totalCount} answered`}
                  </div>
                  <button
                    type="button"
                    disabled={answeredCount === 0}
                    onClick={() => {
                      setSessionSubmitted(true);
                      onSessionSubmitted?.({
                        answered: answeredCount,
                        correct: correctCount,
                        wrong: wrongCount,
                        total: totalCount,
                        accuracyPct,
                        suggestedRating,
                      });
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
                  >
                    <CheckCircle2 size={14} />
                    <span>
                      {zh ? "提交本次測驗結果" : "Submit Session Results"}
                    </span>
                  </button>
                </div>
              );
            }

            return (
              <div className="rounded-2xl border border-zinc-900 bg-zinc-50 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold font-display text-zinc-950">
                      {zh ? "本次測驗結果總結" : "Session Result Summary"}
                    </h4>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {zh
                        ? `答對 ${correctCount} 題 · 答錯 ${wrongCount} 題 · 未作答 ${unansweredCount} 題`
                        : `${correctCount} correct · ${wrongCount} wrong · ${unansweredCount} skipped`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-zinc-950 text-white font-semibold">
                      {accuracyPct}% ({correctCount}/{answeredCount})
                    </span>
                    <span className="px-2.5 py-1 rounded-lg border border-zinc-300 bg-white text-zinc-800">
                      {zh ? `建議 SM-2: ${suggestedRating}/5` : `Suggested: ${suggestedRating}/5`}
                    </span>
                  </div>
                </div>

                {/* Question mastery dot strip */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {displayedQuestions.map((dq, qIdx) => {
                    const dqId = dq.id || `temp_${note.id}_${qIdx}`;
                    const dqMeta = getMasteryDotMeta(masteryMap[dqId]?.mastery_score, zh);
                    return (
                      <span
                        key={dqId}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-zinc-200 bg-white text-[11px] font-mono text-zinc-700"
                        title={`Q${qIdx + 1}: ${dqMeta.label}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${dqMeta.dotClass}`} />
                        <span>Q{qIdx + 1}</span>
                      </span>
                    );
                  })}
                </div>

                {isStandalone && !initialQuestions ? (
                  <div className="pt-2 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setStage("setup")}
                        className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
                      >
                        {zh ? "重新設定並再練一次" : "Practice Again"}
                      </button>
                      <button
                        type="button"
                        onClick={onClose}
                        className="px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-medium cursor-pointer"
                      >
                        {zh ? "關閉" : "Close"}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={loggingPractice || practiceLogged}
                      onClick={() => void handleLogPractice()}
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
                            ? "已記錄為今日 Practice（+0.5 pt）"
                            : "Logged to Calendar as Practice (+0.5 pt)"
                          : zh
                            ? "記錄為今日 Practice（+0.5 pt）"
                            : "Log as Today's Practice (+0.5 pt)"}
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-600 pt-1 border-t border-zinc-200">
                    {zh
                      ? `已依本次作答表現自動帶入下方 SM-2 建議評分（${suggestedRating} / 5），可直接微調並完成本次複習。`
                      : `Suggested SM-2 rating (${suggestedRating} / 5) has been pre-filled below.`}
                  </p>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
