import { BarChart3 } from "lucide-react";
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { MENTORION_COPY, type MentorionLang } from "../i18n";
import type { StatsResponse } from "../types";
import { ActivityHeatmap } from "./ActivityHeatmap";
import { GenreFilterDropdown } from "./GenreFilterDropdown";

export interface StatsViewProps {
  stats: StatsResponse | null;
  filteredStats: StatsResponse | null;
  selectedGenres: string[];
  onSelectedGenresChange: (genres: string[]) => void;
  showGenreBreakdown: boolean;
  onToggleGenreBreakdown: () => void;
  lang: MentorionLang;
}

const CATEGORY_COLORS: Record<string, string> = {
  English: "#3b82f6",
  Math: "#ec4899",
  Coding: "#8b5cf6",
  Biology: "#10b981",
  History: "#f59e0b",
  Other: "#64748b",
};
const DEFAULT_COLOR = "#64748b";

const CATEGORY_LABELS: Record<string, string> = {
  English: "English",
  Math: "數學",
  Coding: "資訊學科",
  Biology: "生物學科",
  History: "歷史學科",
  Other: "其他",
};

export function StatsView({
  stats,
  filteredStats,
  selectedGenres,
  onSelectedGenresChange,
  showGenreBreakdown,
  onToggleGenreBreakdown,
  lang,
}: StatsViewProps) {
  const t = MENTORION_COPY[lang];
  const displayStats = selectedGenres.length > 0 ? (filteredStats ?? stats) : stats;

  const taskData = (displayStats?.categories || [])
    .map((cat) => ({
      name: CATEGORY_LABELS[cat.category] || cat.category,
      value: cat.total,
      color: CATEGORY_COLORS[cat.category] || DEFAULT_COLOR,
    }))
    .filter((d) => d.value > 0);

  const timeData = (displayStats?.categories || [])
    .map((cat) => ({
      name: CATEGORY_LABELS[cat.category] || cat.category,
      value: cat.timeSpentMinutes || 0,
      color: CATEGORY_COLORS[cat.category] || DEFAULT_COLOR,
    }))
    .filter((d) => d.value > 0);

  const genreStatsList = displayStats?.genreStats || [];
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
              ? "依領域篩選累積筆記、完成系列與作答表現。"
              : "Filter notes, completed series, and attempts by genre."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleGenreBreakdown}
            aria-expanded={showGenreBreakdown}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              showGenreBreakdown
                ? "bg-zinc-950 border-zinc-950 text-white"
                : "bg-white border-zinc-200 hover:border-zinc-900 text-zinc-800"
            }`}
          >
            <BarChart3 size={13} />
            <span>{lang === "zh-Hant" ? "領域分佈" : "Genre Breakdown"}</span>
          </button>
          <GenreFilterDropdown
            availableGenres={stats?.availableGenres || []}
            selectedGenres={selectedGenres}
            lang={lang}
            onChange={onSelectedGenresChange}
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
            {lang === "zh-Hant" ? "已完成系列" : "Completed Series"}
          </span>
          <p className="text-4xl font-semibold font-mono text-zinc-950">
            {displayStats?.completedSeries || 0}
          </p>
          <span className="text-xs text-zinc-400 block">
            {lang === "zh-Hant" ? "已達 365 天門檻" : "Graduated ≥ 365d"}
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

      {/* Per-Genre Breakdown Table */}
      {showGenreBreakdown && genreStatsList.length > 0 && (
        <div className="bg-white rounded-2xl p-6 border border-zinc-200/75 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4 text-left">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-500">
              {lang === "zh-Hant" ? "各領域完整分佈" : "Full Distribution by Genre"}
            </span>
            <span className="text-xs font-mono text-zinc-400">
              {genreStatsList.length} {lang === "zh-Hant" ? "個領域" : "genres"}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-400 font-medium">
                  <th className="py-2 pr-4 font-medium">{lang === "zh-Hant" ? "領域" : "Genre"}</th>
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
                {genreStatsList.map((row) => (
                  <tr key={row.genre} className="hover:bg-zinc-50/80 transition-colors">
                    <td className="py-2.5 pr-4 font-medium text-zinc-900">{row.genre}</td>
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

      {/* TWO PIE CHARTS FOR CATEGORIES AND TIME SPENT */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Pie Chart 1: Tasks */}
        <div className="bg-white rounded-3xl border border-zinc-200/75 p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] text-left flex flex-col justify-between">
          <div>
            <h4 className="font-bold text-zinc-900 text-sm font-display">學科規劃任務分佈 (任務數量)</h4>
            <p className="text-[10px] text-zinc-400 uppercase font-semibold tracking-wider">Total Tasks Scheduled per Category</p>
          </div>
          <div className="h-64 flex items-center justify-center mt-4">
            {taskData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={taskData}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={75}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {taskData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: any) => [`${value} 個任務`, "規劃數量"]}
                    contentStyle={{ background: "#18181b", borderRadius: "12px", border: "none", color: "#fff", fontSize: "11px" }}
                  />
                  <Legend verticalAlign="bottom" height={36} iconSize={10} iconType="circle" wrapperStyle={{ fontSize: "11px" }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-zinc-400 text-xs py-10">尚無學科分類任務數據</div>
            )}
          </div>
        </div>

        {/* Pie Chart 2: Time spent */}
        <div className="bg-white rounded-3xl border border-zinc-200/75 p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] text-left flex flex-col justify-between">
          <div>
            <h4 className="font-bold text-zinc-900 text-sm font-display">實際學習時間投入比例</h4>
            <p className="text-[10px] text-zinc-400 uppercase font-semibold tracking-wider">Time Investment (Minutes Spent per Category)</p>
          </div>
          <div className="h-64 flex items-center justify-center mt-4">
            {timeData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={timeData}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={75}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {timeData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: any) => [`${value} 分鐘`, "時間投入"]}
                    contentStyle={{ background: "#18181b", borderRadius: "12px", border: "none", color: "#fff", fontSize: "11px" }}
                  />
                  <Legend verticalAlign="bottom" height={36} iconSize={10} iconType="circle" wrapperStyle={{ fontSize: "11px" }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-zinc-400 text-xs py-10">尚無已完成任務的時間統計</div>
            )}
          </div>
        </div>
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
