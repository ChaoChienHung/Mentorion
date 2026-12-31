import type { Note } from "../types";

/** Wiki = one source summed up; Synthesis = several combined. Same words in both languages, as in Nexus. */
export function NoteKindLabel({ kind = "wiki" }: { kind?: Note["kind"] }) {
  const synthesis = kind === "synthesis";
  return (
    <span
      className={`shrink-0 rounded-md px-1.5 py-0.5 font-sans text-[11px] font-medium ${
        synthesis ? "bg-violet-100 text-violet-800" : "bg-zinc-100 text-zinc-600"
      }`}
    >
      {synthesis ? "Synthesis" : "Wiki"}
    </span>
  );
}
