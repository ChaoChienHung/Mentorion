import { useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import type { MentorionLang } from "../i18n";
import { useActionNotify } from "../hooks/useActionNotify";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"];
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

interface NoteTextareaProps {
  value: string;
  onChange: (value: string) => void;
  /** Keeps the pictures and returns their paths for the text. */
  onAddImages: (files: File[], content: string) => Promise<string[]>;
  lang: MentorionLang;
  rows: number;
  placeholder?: string;
  ariaLabel: string;
}

/** Blank line after text; directly below another picture, so the two share a row. */
function separatorBefore(before: string): string {
  if (!before.trim()) return "";
  const lines = before.split("\n");
  const line = lines[lines.length - 1].trim() ? lines[lines.length - 1] : lines[lines.length - 2];
  const wanted = line.trim() === "" ? 0 : /^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(line) ? 1 : 2;
  const present = before.length - before.replace(/\n+$/, "").length;
  return "\n".repeat(Math.max(0, wanted - present));
}

/** Markdown field that takes pictures by paste, drop or file picker. */
export function NoteTextarea({ value, onChange, onAddImages, lang, rows, placeholder, ariaLabel }: NoteTextareaProps) {
  const zh = lang === "zh-Hant";
  const { notifyError } = useActionNotify();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const insertImages = async (files: File[]) => {
    const usable = files.filter((f) => IMAGE_TYPES.includes(f.type) && f.size <= MAX_IMAGE_BYTES);
    if (usable.length < files.length) {
      notifyError(
        zh ? "只能加入 20 MB 以內的 PNG、JPEG、GIF、WebP 或 SVG 圖片。" : "Pictures must be PNG, JPEG, GIF, WebP or SVG, up to 20 MB.",
      );
    }
    const field = fieldRef.current;
    if (!field || usable.length === 0) return;
    try {
      const paths = await onAddImages(usable, field.value);
      const before = field.value.slice(0, field.selectionStart);
      const text = `${separatorBefore(before)}${paths.map((path) => `![](${path})`).join("\n")}\n`;
      field.focus();
      // execCommand keeps the browser's undo history; setRangeText is the fallback.
      if (!document.execCommand("insertText", false, text)) {
        field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
        onChange(field.value);
      }
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err));
    }
  };

  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

  return (
    <div className="space-y-1.5">
      <textarea
        ref={fieldRef}
        rows={rows}
        value={value}
        aria-label={ariaLabel}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
          // Spreadsheets and documents put a picture beside the copied text; the text is what was meant.
          if (files.length === 0 || e.clipboardData.getData("text/plain").trim()) return;
          e.preventDefault();
          void insertImages(files);
        }}
        onDragOver={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          setDragging(false);
          if (!hasFiles(e)) return;
          e.preventDefault();
          void insertImages([...e.dataTransfer.files]);
        }}
        className={`w-full px-4 py-3 rounded-xl border bg-zinc-50 focus:bg-white focus:border-zinc-900 focus:outline-none text-sm font-mono leading-relaxed ${
          dragging ? "border-zinc-900 border-dashed bg-white" : "border-zinc-200"
        }`}
      />
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
        <button
          type="button"
          onClick={() => pickerRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:border-zinc-400 text-xs font-medium text-zinc-700 cursor-pointer"
        >
          <ImagePlus size={13} />
          <span>{zh ? "加入圖片" : "Add pictures"}</span>
        </button>
        <span>{zh ? "也可以直接貼上或拖進來；相鄰的圖會並排。" : "Or paste or drop them; neighbouring pictures share a row."}</span>
        <input
          ref={pickerRef}
          type="file"
          multiple
          hidden
          accept={IMAGE_TYPES.join(",")}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void insertImages(files);
          }}
        />
      </div>
    </div>
  );
}
