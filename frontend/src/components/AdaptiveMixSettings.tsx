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

/** 設定頁的「Adaptive 配題」：開關立即儲存；各熟練度的比例按「儲存比例」才生效。 */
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

  const put = async (body: { enabled: boolean; levels?: QuizMixLevel[] }, message: string) => {
    setSaving(true);
    try {
      const res = await fetch("/api/quiz/adaptive-mix", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(readApiError(data, zh ? "儲存失敗" : "Failed to save").message);
      const next = data as QuizMixSettings;
      setSettings(next);
      if (body.levels) setDraft(toDraft(next.levels));
      notifySuccess(message);
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const enabled = settings?.enabled ?? false;
  const problems = draft.map((row) => levelProblem(row, zh));
  const firstBad = problems.findIndex(Boolean);
  const dirty = settings !== null && JSON.stringify(draft) !== JSON.stringify(toDraft(settings.levels));
  const isDefault = settings !== null && JSON.stringify(draft) === JSON.stringify(toDraft(settings.default_levels));
  const row = draft[level];

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          <SlidersHorizontal size={16} className="text-zinc-900 shrink-0 mt-1" />
          <div>
            <div className="text-[15px] font-medium text-zinc-950">{zh ? "Adaptive 配題" : "Adaptive question mix"}</div>
            <div className="text-xs text-zinc-500 leading-relaxed">
              {zh
                ? "AI 為筆記出題時，依筆記的熟練度分配題型：不熟時多出選擇題，越熟越多要自己寫出答案的題目。"
                : "When AI writes questions for a note, its mastery decides the types: more choice questions early on, more written answers as you improve."}
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={zh ? "Adaptive 配題" : "Adaptive question mix"}
          disabled={!settings || saving}
          onClick={() =>
            void put(
              { enabled: !enabled },
              !enabled ? (zh ? "已開啟 Adaptive 配題" : "Adaptive mix on") : zh ? "已關閉 Adaptive 配題" : "Adaptive mix off",
            )
          }
          className={`relative mt-1 h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer disabled:opacity-40 ${
            enabled ? "bg-zinc-950" : "bg-zinc-300"
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
              enabled ? "translate-x-5" : ""
            }`}
          />
        </button>
      </div>

      {loadFailed && (
        <p className="text-xs text-rose-600">
          {zh ? "讀取配題設定失敗，請重新開啟設定。" : "Could not load the mix settings. Reopen Settings to retry."}
        </p>
      )}

      {settings && row && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 text-xs font-medium text-zinc-700 hover:text-zinc-950 cursor-pointer"
        >
          <ChevronDown size={14} className={`transition-transform ${expanded ? "rotate-180" : ""}`} />
          {zh ? "調整各熟練度的比例" : "Adjust percentages by mastery"}
        </button>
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
                void put(
                  {
                    enabled,
                    levels: draft.map((r, i) => ({
                      level: i,
                      weights: Object.fromEntries(QUESTION_TYPE_META.map((t) => [t.id, parsePercent(r[t.id]) ?? 0])),
                    })),
                  },
                  zh ? "已儲存配題比例" : "Mix saved",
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
