/** Whether the note opens with its own title as a heading, so a page that shows the title can leave that one out. */
export function opensWithTitle(content: string | null | undefined, title: string): boolean {
  const body = (content ?? "").replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trimStart();
  return /^#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(body)?.[1].trim() === title.trim();
}
