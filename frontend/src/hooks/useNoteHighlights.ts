import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { MentorionLang } from "../i18n";
import { attachHighlights, type Highlight } from "../markdown-viewer/highlights.ts";
import { HIGHLIGHT_LABELS_ZH } from "../utils/viewerLabels";
import { useActionNotify } from "./useActionNotify";

// The same note can be on screen more than once (reader, review card, beside a quiz): one list, shared.
const known = new Map<number, Highlight[]>();
const views = new Set<(noteId: number) => void>();

function share(noteId: number, highlights: Highlight[]) {
  known.set(noteId, highlights);
  views.forEach((redraw) => redraw(noteId));
}

const urlOf = (noteId: number, id = "") => `/api/library/notes/${noteId}/highlights${id && `/${encodeURIComponent(id)}`}`;

async function request(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

async function load(noteId: number) {
  const before = known.get(noteId);
  const highlights = (await (await request(urlOf(noteId))).json()) as Highlight[];
  // Something was marked while this was on its way: keep the newer list.
  if (known.get(noteId) === before) share(noteId, highlights);
}

/** Saves only what changed, so another open page does not lose its highlights. */
async function save(noteId: number, before: Highlight[], after: Highlight[]) {
  const old = new Map(before.map((h) => [h.id, h]));
  const kept = new Set(after.map((h) => h.id));
  await Promise.all([
    ...after
      .filter((h) => old.get(h.id)?.color !== h.color)
      .map(({ id, ...body }) =>
        request(urlOf(noteId, id), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
    ...before.filter((h) => !kept.has(h.id)).map((h) => request(urlOf(noteId, h.id), { method: "DELETE" })),
  ]);
}

/** Lets the reader mark text of a note shown in `ref`. Returns the highlights whose text is gone. */
export function useNoteHighlights(ref: RefObject<HTMLElement | null>, noteId: number, html: string, lang: MentorionLang) {
  const zh = lang === "zh-Hant";
  const { notifyError } = useActionNotify();
  const notify = useRef(notifyError);
  useEffect(() => {
    notify.current = notifyError;
  }, [notifyError]);
  const [lost, setLost] = useState<Highlight[]>([]);

  const change = useCallback(
    (next: Highlight[]) => {
      const before = known.get(noteId) ?? [];
      share(noteId, next);
      save(noteId, before, next).catch(() => {
        notify.current(zh ? "標記沒有存成功" : "Highlight not saved");
        // Show what is really stored.
        load(noteId).catch(() => share(noteId, before));
      });
    },
    [noteId, zh],
  );

  useEffect(() => {
    if (!ref.current || !html) return;
    const drawn = attachHighlights(ref.current, {
      highlights: known.get(noteId) ?? [],
      onHighlightsChange: change,
      labels: zh ? HIGHLIGHT_LABELS_ZH : undefined,
    });
    const redraw = (id: number) => {
      if (id === noteId) setLost(drawn.update(known.get(noteId)));
    };
    views.add(redraw);
    load(noteId).catch(() => notify.current(zh ? "標記載入失敗" : "Could not load highlights"));
    return () => {
      views.delete(redraw);
      drawn.detach();
    };
  }, [ref, noteId, html, zh, change]);

  const remove = (id: string) => change((known.get(noteId) ?? []).filter((h) => h.id !== id));
  return { lost, remove };
}
