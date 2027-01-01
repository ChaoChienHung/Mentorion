import { memo } from "react";
import { Archive, ArchiveRestore, Link2, Pencil, Trash2, Unlink } from "lucide-react";
import type { MentorionLang } from "../i18n";
import type { QuestionBankEntry } from "../types";
import { getMasteryDotMeta, getQuestionTypeLabel } from "../utils/questionMeta";
import { QuestionNoteContext, questionNoteId } from "../utils/questionNote";
import { tagLabel, tagText, UNTAGGED_KEY } from "../utils/tags";
import { CopyIdButton } from "./CopyIdButton";
import { MathText } from "./MathText";
import { QuestionContentViewer } from "./QuestionContentViewer";

/** One question of a bank list: two lines until opened. */
export const QuestionRow = memo(function QuestionRow({
  entry,
  lang,
  phone,
  selecting,
  selected,
  expanded,
  onToggleSelected,
  onToggleExpanded,
  onEdit,
  onLinks,
  onDelete,
  onToggleArchive,
  onFilterNote,
  showNotes = true,
}: {
  entry: QuestionBankEntry;
  lang: MentorionLang;
  phone: boolean;
  /** Checkboxes; on a phone only after "Select" */
  selecting: boolean;
  selected: boolean;
  expanded: boolean;
  onToggleSelected: (id: string) => void;
  onToggleExpanded: (id: string) => void;
  onEdit: (entry: QuestionBankEntry) => void;
  onLinks: (entry: QuestionBankEntry) => void;
  onDelete: (entry: QuestionBankEntry) => void;
  onToggleArchive?: (entry: QuestionBankEntry) => void;
  onFilterNote?: (noteId: number) => void;
  /** Off in the bank of a single note, where it would repeat the same title. */
  showNotes?: boolean;
}) {
  const zh = lang === "zh-Hant";
  const q = entry.question;
  const id = q.id || "";
  const mastery = getMasteryDotMeta(entry.mastery_score ?? undefined, lang);
  const difficulty = typeof q.difficulty === "number" && q.difficulty >= 1 ? q.difficulty : null;
  const archived = q.status === "archived";
  if (phone) {
    const action = "flex min-h-11 flex-1 items-center justify-center gap-1.5 text-[13px] font-medium";
    return (
      <li className="flex items-start gap-3 py-3.5">
        {selecting && (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => id && onToggleSelected(id)}
            aria-label={zh ? "選取題目" : "Select question"}
            className="mt-1 size-5 shrink-0 accent-zinc-950"
          />
        )}
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => id && (selecting ? onToggleSelected(id) : onToggleExpanded(id))}
            aria-expanded={expanded}
            className="w-full text-left"
          >
            <QuestionNoteContext value={questionNoteId(q)}>
            <MathText
              text={q.prompt}
              as={expanded ? "full" : "summary"}
              className={expanded ? "block text-base font-semibold leading-relaxed text-zinc-950" : "line-clamp-2 text-[15px] font-semibold leading-relaxed text-zinc-950"}
            />
            </QuestionNoteContext>
            <span className="mt-2 flex items-center gap-2 overflow-hidden whitespace-nowrap text-xs text-zinc-500">
              <span>{getQuestionTypeLabel(q.type, lang)}</span>
              {difficulty && <span>{difficulty} ★</span>}
              <span className={mastery.textClass}>{mastery.label}</span>
              {archived && <span>{zh ? "封存" : "Archived"}</span>}
              {showNotes && <span className="truncate">{entry.linked_notes[0]?.title ?? (zh ? "未連結" : "Unlinked")}</span>}
            </span>
          </button>
          {expanded && (
            <div className="mt-4">
              <QuestionContentViewer question={q} lang={lang} hidePrompt />
              <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                {entry.attempts > 0 && (
                  <span>{zh ? `答對 ${entry.correct_count} / ${entry.attempts} 次` : `${entry.correct_count} of ${entry.attempts} correct`}</span>
                )}
                {entry.next_review_date && <span>{zh ? `下次 ${entry.next_review_date}` : `Next ${entry.next_review_date}`}</span>}
                <CopyIdButton id={q.id} lang={lang} />
              </p>
              <div className="mt-3 flex divide-x divide-zinc-200 rounded-xl bg-zinc-100 text-zinc-800">
                <button type="button" onClick={() => onEdit(entry)} className={action}>
                  <Pencil size={14} />
                  {zh ? "編輯" : "Edit"}
                </button>
                <button type="button" onClick={() => onLinks(entry)} className={action}>
                  <Link2 size={14} />
                  {zh ? "連結" : "Links"}
                </button>
                {onToggleArchive && (
                  <button type="button" onClick={() => onToggleArchive(entry)} className={action}>
                    {archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                    {archived ? (zh ? "取消封存" : "Restore") : zh ? "封存" : "Archive"}
                  </button>
                )}
                <button type="button" onClick={() => onDelete(entry)} className={`${action} text-rose-700`}>
                  <Trash2 size={14} />
                  {zh ? "刪除" : "Delete"}
                </button>
              </div>
            </div>
          )}
        </div>
      </li>
    );
  }

  const actions = (
    <>
      <IconButton label={zh ? "編輯" : "Edit"} onClick={() => onEdit(entry)} icon={<Pencil size={14} />} />
      <IconButton label={zh ? "筆記連結" : "Links"} onClick={() => onLinks(entry)} icon={<Link2 size={14} />} />
      {onToggleArchive && (
      <IconButton
        label={archived ? (zh ? "取消封存" : "Unarchive") : zh ? "封存" : "Archive"}
        onClick={() => onToggleArchive(entry)}
        icon={archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
      />
      )}
      <IconButton label={zh ? "刪除" : "Delete"} onClick={() => onDelete(entry)} icon={<Trash2 size={14} />} danger />
    </>
  );

  return (
    <li
      className={`rounded-2xl border bg-white transition-colors ${
        selected ? "border-zinc-950 ring-1 ring-zinc-950" : "border-zinc-200"
      }`}
    >
      <div className="flex items-start gap-3 p-4">
        {selecting && (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => id && onToggleSelected(id)}
            aria-label={zh ? "選取題目" : "Select question"}
            className="mt-1 w-4 h-4 shrink-0 accent-zinc-950 cursor-pointer"
          />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <button
            type="button"
            onClick={() => id && onToggleExpanded(id)}
            aria-expanded={expanded}
            className="w-full text-left cursor-pointer"
          >
            <QuestionNoteContext value={questionNoteId(q)}>
            <MathText
              text={q.prompt}
              as={expanded ? "full" : "summary"}
              className={`text-sm font-semibold text-zinc-950 leading-relaxed ${expanded ? "" : "line-clamp-2"}`}
            />
            </QuestionNoteContext>
          </button>
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-medium">
              {getQuestionTypeLabel(q.type, lang)}
            </span>
            <span className="px-1.5 py-0.5 rounded border border-zinc-200 text-zinc-600 font-mono">
              {tagText(q.tags, lang, tagLabel(UNTAGGED_KEY, lang))}
            </span>
            {q.variables && Object.keys(q.variables).length > 0 && (
              <span
                className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 font-mono"
                title={zh ? "每次練習隨機帶入數字" : "Numbers change every practice"}
              >
                {zh ? "變數" : "vars"} · {Object.keys(q.variables).join(", ")}
              </span>
            )}
            {difficulty && (
              <span className="px-1.5 py-0.5 rounded bg-zinc-50 text-zinc-500 font-mono">{"★".repeat(difficulty)}</span>
            )}
            <span className={`inline-flex items-center gap-1 ${mastery.textClass}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${mastery.dotClass}`} />
              {mastery.label}
            </span>
            {archived && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700 font-medium">
                <Archive size={10} />
                {zh ? "封存" : "Archived"}
              </span>
            )}
            {entry.linked_notes.length > 0 ? (
              entry.linked_notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onFilterNote?.(n.id)}
                  title={zh ? "只看這篇筆記的題目" : "Filter by this note"}
                  className="inline-flex items-center gap-1 max-w-[14rem] px-1.5 py-0.5 rounded bg-zinc-950/5 text-zinc-700 hover:bg-zinc-950/10 cursor-pointer"
                >
                  <Link2 size={10} className="shrink-0" />
                  <span className="truncate">{n.title}</span>
                </button>
              ))
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800">
                <Unlink size={10} />
                <span className="truncate max-w-[14rem]">
                  {q.former_note_title
                    ? zh
                      ? `未連結 · 原屬「${q.former_note_title}」`
                      : `Unlinked · was "${q.former_note_title}"`
                    : zh
                      ? "未連結"
                      : "Unlinked"}
                </span>
              </span>
            )}
            <CopyIdButton id={q.id} lang={lang} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">{actions}</div>
      </div>
      {expanded && (
        <div className="border-t border-zinc-100 px-4 sm:px-5 py-4 bg-zinc-50/60 rounded-b-2xl">
          <QuestionContentViewer question={q} lang={lang} compact hidePrompt />
          {entry.attempts > 0 && (
            <p className="mt-3 text-[11px] font-mono text-zinc-400">
              {zh
                ? `作答 ${entry.attempts} 次 · 答對 ${entry.correct_count} 次`
                : `${entry.attempts} attempts · ${entry.correct_count} correct`}
              {entry.next_review_date
                ? zh
                  ? ` · 下次複習 ${entry.next_review_date}`
                  : ` · next review ${entry.next_review_date}`
                : ""}
            </p>
          )}
        </div>
      )}
    </li>
  );
});

function IconButton({
  label,
  icon,
  onClick,
  danger = false,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`p-2 rounded-lg cursor-pointer transition-colors ${
        danger ? "text-zinc-400 hover:text-rose-600 hover:bg-rose-50" : "text-zinc-400 hover:text-zinc-950 hover:bg-zinc-100"
      }`}
    >
      {icon}
    </button>
  );
}

