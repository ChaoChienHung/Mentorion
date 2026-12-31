import { BarChart3 } from "lucide-react";
import { MENTORION_COPY, type MentorionLang } from "../i18n";
import type { StatsResponse, TagTimeStat } from "../types";
import { ActivityHeatmap } from "./ActivityHeatmap";
import { TagBarChart } from "./TagBarChart";
import { StatsTagFilter } from "./StatsTagFilter";
import { formatMinutes } from "../utils/date";
import { estimateAnswerSeconds } from "../utils/quizSelection";
import { tagLabel } from "../utils/tags";

export interface StatsViewProps {
  stats: StatsResponse | null;
  filteredStats: StatsResponse | null;
  selectedTags: string[];
  onSelectedTagsChange: (tags: string[]) => void;
  showTagBreakdown: boolean;
  onToggleTagBreakdown: () => void;
  lang: MentorionLang;
}

export function StatsView({
  stats,
  filteredStats,
  selectedTags,
  onSelectedTagsChange,
  showTagBreakdown,
  onToggleTagBreakdown,
  lang,
}: StatsViewProps) {
  const t = MENTORION_COPY[lang];
  const displayStats = selectedTags.length > 0 ? (filteredStats ?? stats) : stats;

  const tagBars = (value: (item: TagTimeStat) => number) =>
    (displayStats?.timeByTag || []).map((item) => ({ name: tagLabel(item.tag, lang), value: value(item) }));

  const overlapNote =
    lang === "zh-Hant"
      ? "一篇筆記可有多個標籤，每個標籤都計入，加總會大於總數"
      : "A note counts under each of its tags, so rows can add up to more than the total";
  const tagStatsList = displayStats?.tagStats || [];
  const diffMap = displayStats?.questionsByDifficulty || { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
  const starCounts = [1, 2, 3, 4, 5].map((s) => ({
    star: s,
    count: Number(diffMap[String(s)] || 0),
  }));
  const maxStarCount = Math.max(1, ...starCounts.map((item) => item.count));

  return (
    <div className="max-w-5xl mx-auto space-y-8 mentorion-view-enter" id="view-stats">
      {/* Stats Filter Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-left">
        <div>
          <h2 className="text-xl font-bold font-display text-zinc-950">
            {lang === "zh-Hant" ? "統計數據" : "Statistics"}
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            {lang === "zh-Hant"
              ? "依標籤篩選累積筆記、完成系列與作答表現。"
              : "Filter notes, completed series, and attempts by tag."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleTagBreakdown}
            aria-expanded={showTagBreakdown}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              showTagBreakdown
                ? "bg-zinc-950 border-zinc-950 text-white"
                : "bg-white border-zinc-200 hover:border-zinc-900 text-zinc-800"
            }`}
          >
            <BarChart3 size={13} />
            <span>{lang === "zh-Hant" ? "標籤分佈" : "Tag Breakdown"}</span>
          </button>
          <StatsTagFilter
            availableTags={stats?.availableTags || []}
            selectedTags={selectedTags}
            lang={lang}
            onChange={onSelectedTagsChange}
          />
        </div>
      </div>

      {/* Stats Main Hero Grid (Monochrome, Generous Scale) */}
      <div className="grid grid-cols-3 lg:grid-cols-6 gap-4 max-md:gap-y-6 text-left">
        <div className="phone-plain bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {lang === "zh-Hant" ? "總筆記數" : "Total Notes"}
          </span>
          <p className="text-2xl md:text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.totalNotes || 0}
          </p>
          <span className="text-xs text-zinc-400 block">
            {lang === "zh-Hant" ? "已收錄筆記" : "Tracked notes"}
          </span>
        </div>

        <div className="phone-plain bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {lang === "zh-Hant" ? "已熟練筆記" : "Learned Notes"}
          </span>
          <p className="text-2xl md:text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.completedSeries || 0}
          </p>
          <span className="text-xs text-zinc-400 block">
            {lang === "zh-Hant" ? "熟練度 6／6（含舊制畢業）" : "Mastery 6/6 (incl. legacy graduated)"}
          </span>
        </div>

        <div className="phone-plain bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {t.metricNew}
          </span>
          <p className="text-2xl md:text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.totalCompletedNew || 0}
          </p>
          <span className="text-xs text-zinc-400 block">2 pt</span>
        </div>

        <div className="phone-plain bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {lang === "zh-Hant" ? "已複習次數" : "Revisions"}
          </span>
          <p className="text-2xl md:text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.totalCompletedRevision || 0}
          </p>
          <span className="text-xs text-zinc-400 block">1 pt</span>
        </div>

        <div className="phone-plain bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {lang === "zh-Hant" ? "練習次數" : "Practice"}
          </span>
          <p className="text-2xl md:text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.totalCompletedPractice || 0}
          </p>
          <span className="text-xs text-zinc-400 block">1 pt</span>
        </div>

        <div className="phone-plain bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {t.overdue}
          </span>
          <p className="text-2xl md:text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.overdueCount || 0}
          </p>
          <span className="text-xs text-zinc-400 block">
            {lang === "zh-Hant" ? "待補進度" : "Past due"}
          </span>
        </div>
      </div>

      {/* Per-Tag Breakdown Table */}
      {showTagBreakdown && tagStatsList.length > 0 && (
        <div className="bg-white rounded-2xl p-6 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4 text-left">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold text-zinc-500 block">
                {lang === "zh-Hant" ? "各標籤完整分佈" : "Full Distribution by Tag"}
              </span>
              <span className="text-[11px] text-zinc-400 block mt-0.5">{overlapNote}</span>
            </div>
            <span className="text-xs font-mono text-zinc-400 shrink-0">
              {tagStatsList.length} {lang === "zh-Hant" ? "個標籤" : "tags"}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-400 font-medium">
                  <th className="py-2 pr-4 font-medium">{lang === "zh-Hant" ? "標籤" : "Tag"}</th>
                  <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "總筆記" : "Notes"}</th>
                  <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "已完成系列" : "Series"}</th>
                  <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "已學習" : "New"}</th>
                  <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "已複習" : "Revisions"}</th>
                  <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "練習次數" : "Practice"}</th>
                  <th className="py-2 px-3 font-medium text-right">{lang === "zh-Hant" ? "逾期" : "Overdue"}</th>
                  <th className="py-2 pl-3 font-medium text-right">{lang === "zh-Hant" ? "答題數" : "Questions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {tagStatsList.map((row) => (
                  <tr key={row.tag} className="hover:bg-zinc-50/80 transition-colors">
                    <td className="py-2.5 pr-4 font-medium text-zinc-900">{tagLabel(row.tag, lang)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-zinc-700">{row.totalNotes}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-zinc-950">{row.completedSeries}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-zinc-700">{row.completedNew ?? 0}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-zinc-700">{row.completedRevision ?? 0}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-zinc-700">{row.completedPractice ?? 0}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-zinc-700">{row.overdueCount ?? 0}</td>
                    <td className="py-2.5 pl-3 text-right font-mono text-zinc-700">{row.questionsAnswered}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Question Completion & 1-5 Star Difficulty Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-left">
        <div className="phone-plain bg-white rounded-2xl p-7 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2 flex flex-col justify-between">
          <div>
            <span className="text-xs text-zinc-500 font-semibold block">
              {lang === "zh-Hant" ? "總完成題目數" : "Questions Answered"}
            </span>
            <p className="text-2xl md:text-4xl font-semibold font-mono text-zinc-950 mt-2">
              {displayStats?.totalQuestionsAnswered || 0}
            </p>
          </div>
          <div>
            <span className="text-xs text-zinc-500 font-semibold block">
              {lang === "zh-Hant" ? "總做題時間（估計）" : "Time on questions (estimate)"}
            </span>
            <p className="text-2xl font-semibold text-zinc-950 mt-1">
              {formatMinutes(estimateAnswerSeconds(displayStats?.questionsByType ?? {}), lang)}
            </p>
            <span className="text-xs text-zinc-500 block mt-1">
              {lang === "zh-Hant" ? "依設定裡各題型的每題秒數計算" : "From the seconds per question type in Settings"}
            </span>
          </div>
        </div>

        <div className="phone-plain md:col-span-2 bg-white rounded-2xl p-7 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-zinc-500 font-semibold">
              {lang === "zh-Hant"
                ? "各難度完成題數"
                : "Completed Questions by Difficulty"}
            </span>
            <span className="text-xs font-mono text-zinc-400">
              {starCounts.reduce((acc, item) => acc + item.count, 0)}{" "}
              {lang === "zh-Hant" ? "題" : "rated"}
            </span>
          </div>
          <div className="space-y-2.5">
            {starCounts.map(({ star, count }) => {
              const pct = count > 0 ? Math.max(6, Math.round((count / maxStarCount) * 100)) : 0;
              return (
                <div key={star} className="flex items-center gap-3 text-xs">
                  <span className="w-20 font-mono text-zinc-800 shrink-0">
                    {"★".repeat(star)}
                    <span className="text-zinc-300">{"★".repeat(5 - star)}</span>
                  </span>
                  <div className="flex-1 h-2.5 rounded-full bg-zinc-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-zinc-950 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono font-semibold text-zinc-900">
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Tasks and study time per tag */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <TagBarChart
          title={lang === "zh-Hant" ? "各標籤的任務數量" : "Tasks by Tag"}
          note={overlapNote}
          data={tagBars((item) => item.total)}
          formatValue={(v) => (lang === "zh-Hant" ? `${v} 個` : `${v}`)}
          emptyText={lang === "zh-Hant" ? "尚無任務資料" : "No task data yet"}
        />
        <TagBarChart
          title={lang === "zh-Hant" ? "各標籤的學習時間" : "Study Time by Tag"}
          note={overlapNote}
          data={tagBars((item) => item.timeSpentMinutes || 0)}
          formatValue={(v) => (lang === "zh-Hant" ? `${v} 分鐘` : `${v} min`)}
          emptyText={
            lang === "zh-Hant"
              ? "尚無已完成任務的時間統計"
              : "No completed task time recorded yet"
          }
        />
      </div>

      {/* Monochrome LeetCode / GitHub Style Activity Calendar */}
      <ActivityHeatmap
        activityHeatmap={displayStats?.activityHeatmap || {}}
        activeDays={displayStats?.activeDays || 0}
        currentStreak={displayStats?.currentStreak || 0}
        maxStreak={displayStats?.maxStreak || 0}
        lang={lang}
      />
    </div>
  );
}
