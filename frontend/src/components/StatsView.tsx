import { BarChart3 } from "lucide-react";
import { MENTORION_COPY, type MentorionLang } from "../i18n";
import type { StatsResponse } from "../types";
import { ActivityHeatmap } from "./ActivityHeatmap";
import { TagDonutChart } from "./TagDonutChart";
import { StatsTagFilter } from "./StatsTagFilter";
import { tagLabel, UNTAGGED_KEY } from "../utils/tags";

export interface StatsViewProps {
  stats: StatsResponse | null;
  filteredStats: StatsResponse | null;
  selectedTags: string[];
  onSelectedTagsChange: (tags: string[]) => void;
  showTagBreakdown: boolean;
  onToggleTagBreakdown: () => void;
  lang: MentorionLang;
}

const TAG_PALETTE = [
  "#2563eb",
  "#0d9488",
  "#d97706",
  "#7c3aed",
  "#e11d48",
  "#059669",
  "#ea580c",
  "#0284c7",
  "#c026d3",
  "#65a30d",
  "#4f46e5",
  "#0891b2",
];
const NEUTRAL_TAG_COLOR = "#64748b";
const NEUTRAL_TAGS = new Set([UNTAGGED_KEY, "__practice__"]);

function buildTagColorMap(tags: string[]): Map<string, string> {
  const colorMap = new Map<string, string>();
  const uniqueSorted = Array.from(new Set(tags)).sort((a, b) => a.localeCompare(b));
  let paletteIdx = 0;
  for (const tag of uniqueSorted) {
    if (NEUTRAL_TAGS.has(tag)) {
      colorMap.set(tag, NEUTRAL_TAG_COLOR);
    } else {
      const color =
        paletteIdx < TAG_PALETTE.length
          ? TAG_PALETTE[paletteIdx]
          : `hsl(${Math.round((paletteIdx * 137.508) % 360)}, 62%, 46%)`;
      colorMap.set(tag, color);
      paletteIdx += 1;
    }
  }
  return colorMap;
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

  const tagColorMap = buildTagColorMap([
    ...(stats?.timeByTag || []).map((item) => item.tag),
    ...(displayStats?.timeByTag || []).map((item) => item.tag),
  ]);

  const taskData = (displayStats?.timeByTag || [])
    .map((item) => {
      const color = tagColorMap.get(item.tag) || NEUTRAL_TAG_COLOR;
      return {
        name: tagLabel(item.tag, lang),
        value: item.total,
        color,
        fill: color,
      };
    })
    .filter((d) => d.value > 0);

  const timeData = (displayStats?.timeByTag || [])
    .map((item) => {
      const color = tagColorMap.get(item.tag) || NEUTRAL_TAG_COLOR;
      return {
        name: tagLabel(item.tag, lang),
        value: item.timeSpentMinutes || 0,
        color,
        fill: color,
      };
    })
    .filter((d) => d.value > 0);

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
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-left">
        <div className="bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {lang === "zh-Hant" ? "總筆記數" : "Total Notes"}
          </span>
          <p className="text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.totalNotes || 0}
          </p>
          <span className="text-xs text-zinc-400 block">
            {lang === "zh-Hant" ? "已收錄筆記" : "Tracked notes"}
          </span>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {lang === "zh-Hant" ? "已熟練筆記" : "Learned Notes"}
          </span>
          <p className="text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.completedSeries || 0}
          </p>
          <span className="text-xs text-zinc-400 block">
            {lang === "zh-Hant" ? "熟練度 6／6（含舊制畢業）" : "Mastery 6/6 (incl. legacy graduated)"}
          </span>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {t.metricNew}
          </span>
          <p className="text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.totalCompletedNew || 0}
          </p>
          <span className="text-xs text-zinc-400 block">2 pt</span>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {lang === "zh-Hant" ? "已複習次數" : "Revisions"}
          </span>
          <p className="text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.totalCompletedRevision || 0}
          </p>
          <span className="text-xs text-zinc-400 block">1 pt</span>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {lang === "zh-Hant" ? "練習次數" : "Practice"}
          </span>
          <p className="text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.totalCompletedPractice || 0}
          </p>
          <span className="text-xs text-zinc-400 block">1 pt</span>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2">
          <span className="text-xs text-zinc-500 font-semibold block">
            {t.overdue}
          </span>
          <p className="text-4xl font-semibold font-mono text-zinc-950">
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
            <span className="text-xs font-semibold text-zinc-500">
              {lang === "zh-Hant" ? "各標籤完整分佈" : "Full Distribution by Tag"}
            </span>
            <span className="text-xs font-mono text-zinc-400">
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
        <div className="bg-white rounded-2xl p-7 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-2 flex flex-col justify-between">
          <div>
            <span className="text-xs text-zinc-500 font-semibold block">
              {lang === "zh-Hant" ? "總完成題目數" : "Questions Answered"}
            </span>
            <p className="text-4xl font-semibold font-mono text-zinc-950 mt-2">
              {displayStats?.totalQuestionsAnswered || 0}
            </p>
          </div>
          <span className="text-xs text-zinc-400 block">
            {lang === "zh-Hant"
              ? "累計作答紀錄"
              : "Total quiz & revision attempts"}
          </span>
        </div>

        <div className="md:col-span-2 bg-white rounded-2xl p-7 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4">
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

      {/* TWO PIE CHARTS FOR TAGS AND TIME SPENT */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <TagDonutChart
          title={lang === "zh-Hant" ? "各標籤的任務數量" : "Scheduled Tasks by Tag"}
          subtitle="Each task counts under its main tag"
          data={taskData}
          formatValue={(v) => (lang === "zh-Hant" ? `${v} 個任務` : `${v} tasks`)}
          emptyText={lang === "zh-Hant" ? "尚無任務資料" : "No task data yet"}
          lang={lang}
        />
        <TagDonutChart
          title={lang === "zh-Hant" ? "實際學習時間投入比例" : "Actual Study Time Distribution"}
          subtitle="Time Investment (Minutes Spent per Tag)"
          data={timeData}
          formatValue={(v) => (lang === "zh-Hant" ? `${v} 分鐘` : `${v} min`)}
          emptyText={
            lang === "zh-Hant"
              ? "尚無已完成任務的時間統計"
              : "No completed task time recorded yet"
          }
          lang={lang}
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
