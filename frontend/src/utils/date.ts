/**
 * Format a Date as a local calendar date string (`YYYY-MM-DD`) using the
 * user's local timezone rather than UTC (`toISOString()`), preventing
 * off-by-one-day shifts around midnight.
 */
export function toLocalDateStr(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatQuizDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

/** "2 小時 5 分" / "2 h 5 min", for totals where seconds do not matter. */
export function formatMinutes(totalSeconds: number, lang: "zh-Hant" | "en"): string {
  const minutes = Math.round(Math.max(0, totalSeconds) / 60);
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  const [h, m] = lang === "zh-Hant" ? ["小時", "分"] : ["h", "min"];
  return hours > 0 ? `${hours} ${h}${rest ? ` ${rest} ${m}` : ""}` : `${rest} ${m}`;
}
