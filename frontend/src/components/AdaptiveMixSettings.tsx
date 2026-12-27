import { useEffect, useState } from "react";
import { Check, ChevronDown, Loader2, RotateCcw, SlidersHorizontal } from "lucide-react";
import { useActionNotify } from "../hooks/useActionNotify";
import type { MentorionLang } from "../i18n";
import type { QuizQuestion } from "../types";
import type { QuizMixLevel, QuizMixSettings } from "../utils/adaptiveMix";
import { readApiError } from "../utils/apiError";
import { getMasteryDotMeta, QUESTION_TYPE_META } from "../utils/questionMeta";

type Draft = Record<QuizQuestion["type"], string>[];

const toDraft = (levels: QuizMixLevel[]): Draft =>
  levels.map(
    (lv) => Object.fromEntries(QUESTION_TYPE_META.map((t) => [t.id, String(lv.weights[t.id] ?? 0)])) as Draft[number],
  );

/** Whole percent 0–100, or null when the text is not one. Blank counts as 0. */
const parsePercent = (raw: string): number | null => {
  const text = raw.trim();
  if (!text) return 0;
  return /^\d{1,3}$/.test(text) && Number(text) <= 100 ? Number(text) : null;
};

function levelProblem(row: Draft[number], zh: boolean): string | null {
  const values = QUESTION_TYPE_META.map((t) => parsePercent(row[t.id]));
  if (values.some((v) => v === null)) return zh ? "請填 0–100 的整數" : "Use whole numbers from 0 to 100";
  const total = values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  if (total === 0) return zh ? "至少要有一種題型大於 0" : "At least one type must be above 0";
  if (total !== 100) return zh ? `合計要是 100%，目前 ${total}%` : `Must add up to 100% (now ${total}%)`;
  return null;
}

/** 設定頁的「適性配題比例」；是否套用由出題與練習介面的勾選框決定。 */
export function AdaptiveMixSettings({ lang }: { lang: MentorionLang }) {
  const zh = lang === "zh-Hant";
  const { notifySuccess, notifyError } = useActionNotify();
  const [settings, setSettings] = useState<QuizMixSettings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState<Draft>([]);
  const [expanded, setExpanded] = useState(false);
  const [level, setLevel] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/quiz/adaptive-mix")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: QuizMixSettings) => {
        if (cancelled) return;
        setSettings(data);
        setDraft(toDraft(data.levels));
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (levels: QuizMixLevel[]) => {
    setSaving(true);
    try {
      const res = await fetch("/api/quiz/adaptive-mix", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ levels }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(readApiError(data, zh ? "儲存失敗" : "Failed to save").message);
      const next = data as QuizMixSettings;
      setSettings(next);
      setDraft(toDraft(next.levels));
      notifySuccess(zh ? "已儲存配題比例" : "Mix saved");
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const problems = draft.map((row) => levelProblem(row, zh));
  const firstBad = problems.findIndex(Boolean);
  const dirty = settings !== null && JSON.stringify(draft) !== JSON.stringify(toDraft(settings.levels));
  const isDefault = settings !== null && JSON.stringify(draft) === JSON.stringify(toDraft(settings.default_levels));
  const row = draft[level];

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer group"
      >
        <div className="flex items-center gap-2">
          <SlidersHorizontal size={16} className="text-zinc-900 shrink-0" />
          <div>
            <div className="text-[15px] font-medium text-zinc-950">{zh ? "適性配題比例" : "Adaptive mix percentages"}</div>
            <div className="text-xs text-zinc-500">
              {zh
                ? "出題或練習時勾選「適性配題」，就會依筆記的熟練度套用這裡的題型比例。"
                : "Used when \"Adaptive mix\" is ticked while generating or practicing; picked by the note's mastery."}
            </div>
          </div>
        </div>
        <ChevronDown
          size={16}
          className={`shrink-0 text-zinc-400 group-hover:text-zinc-900 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>

      {loadFailed && (
        <p className="text-xs text-rose-600">
          {zh ? "讀取配題設定失敗，請重新開啟設定。" : "Could not load the mix settings. Reopen Settings to retry."}
        </p>
      )}

      {expanded && settings && row && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-3">
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-zinc-500">
              {zh ? "熟練度" : "Mastery"}：<span className="text-zinc-900">{getMasteryDotMeta(level, lang).label}</span>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {draft.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={level === i}
                  aria-label={`${zh ? "熟練度" : "Mastery"} ${i}`}
                  onClick={() => setLevel(i)}
                  className={`py-1.5 rounded-lg text-xs font-mono border transition-colors cursor-pointer ${
                    level === i
                      ? "bg-zinc-900 text-white border-zinc-900"
                      : problems[i]
                        ? "bg-rose-50 text-rose-700 border-rose-300"
                        : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400"
                  }`}
                >
                  {i}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {QUESTION_TYPE_META.map((qt) => (
              <label
                key={qt.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-zinc-200 bg-white text-xs"
              >
                <span className="font-medium text-zinc-900">{zh ? qt.zh : qt.en}</span>
                <span className="flex items-center gap-1 shrink-0">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={3}
                    value={row[qt.id]}
                    aria-invalid={parsePercent(row[qt.id]) === null}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      const value = e.target.value;
                      setDraft((prev) => prev.map((r, i) => (i === level ? { ...r, [qt.id]: value } : r)));
                    }}
                    className={`w-14 px-2 py-1 rounded-md border bg-zinc-50 focus:bg-white focus:outline-none text-right font-mono text-xs text-zinc-900 ${
                      parsePercent(row[qt.id]) === null
                        ? "border-rose-400"
                        : "border-zinc-200 focus:border-zinc-900"
                    }`}
                  />
                  <span className="font-mono text-[11px] text-zinc-400">%</span>
                </span>
              </label>
            ))}
          </div>

          <p role="status" className={`text-xs ${firstBad >= 0 ? "text-rose-600" : "text-zinc-500"}`}>
            {problems[level]
              ? problems[level]
              : firstBad >= 0
                ? `${zh ? "熟練度" : "Mastery"} ${firstBad}：${problems[firstBad]}`
                : dirty
                  ? zh
                    ? "合計 100%。有未儲存的變更。"
                    : "Adds up to 100%. Unsaved changes."
                  : zh
                    ? "合計 100%"
                    : "Adds up to 100%"}
          </p>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={isDefault || saving}
              onClick={() => setDraft(toDraft(settings.default_levels))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:border-zinc-900 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-700 text-xs font-medium cursor-pointer transition-colors"
            >
              <RotateCcw size={12} />
              <span>{zh ? "全部還原預設" : "Reset all to default"}</span>
            </button>
            <button
              type="button"
              disabled={!dirty || firstBad >= 0 || saving}
              onClick={() =>
                void save(
                  draft.map((r, i) => ({
                    level: i,
                    weights: Object.fromEntries(QUESTION_TYPE_META.map((t) => [t.id, parsePercent(r[t.id]) ?? 0])),
                  })),
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
            >
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
              <span>{zh ? "儲存比例" : "Save"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
