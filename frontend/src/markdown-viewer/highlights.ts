/** Reader highlights (O1). They are stored apart from the document and never change it. */
export interface Highlight { id: string; quote: string; prefix: string; suffix: string; color: string }

export interface HighlightLabels { colors: Record<string, string>; remove: string; toolbar: string }

export const HIGHLIGHT_LABELS: HighlightLabels = {
  colors: { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink' },
  remove: 'Delete highlight',
  toolbar: 'Highlight',
};

export interface HighlightOptions {
  highlights: Highlight[];
  /** All highlights after a change, plus those whose text can no longer be found. */
  onHighlightsChange: (highlights: Highlight[], lost: Highlight[]) => void;
  labels?: Partial<HighlightLabels>;
}

const CONTEXT = 32;

/** Start of the highlight in `text`, or -1. Surrounding text decides between equal quotes. */
export function locate(text: string, highlight: Pick<Highlight, 'quote' | 'prefix' | 'suffix'>): number {
  const { quote, prefix, suffix } = highlight;
  if (!quote) return -1;
  const found: { at: number; score: number }[] = [];
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    let score = 0;
    while (score < prefix.length && text[at - 1 - score] === prefix[prefix.length - 1 - score]) score += 1;
    let after = 0;
    while (after < suffix.length && text[at + quote.length + after] === suffix[after]) after += 1;
    found.push({ at, score: score + after });
  }
  if (!found.length) return -1;
  found.sort((a, b) => b.score - a.score || a.at - b.at);
  // Several equal quotes and no matching surroundings: any choice would be a guess.
  return found.length > 1 && !found[0].score && prefix + suffix ? -1 : found[0].at;
}

function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

export function attachHighlights(root: HTMLElement, options: HighlightOptions) {
  const labels = { ...HIGHLIGHT_LABELS, ...options.labels };
  let highlights = [...options.highlights];
  let lost: Highlight[] = [];
  let toolbar: HTMLElement | null = null;
  const abort = new AbortController();
  const { signal } = abort;

  const clear = () => {
    root.querySelectorAll('mark[data-mdv-highlight]').forEach((mark) => mark.replaceWith(...mark.childNodes));
    root.normalize();
  };

  const draw = () => {
    clear();
    lost = [];
    for (const highlight of highlights) {
      const nodes = textNodes(root);
      const start = locate(nodes.map((n) => n.data).join(''), highlight);
      if (start < 0) { lost.push(highlight); continue; }
      const end = start + highlight.quote.length;
      let at = 0;
      for (const node of nodes) {
        const from = Math.max(0, start - at);
        const to = Math.min(node.length, end - at);
        at += node.length;
        if (from >= to) continue;
        if (to < node.length) node.splitText(to);
        const part = from ? node.splitText(from) : node;
        const mark = document.createElement('mark');
        mark.dataset.mdvHighlight = highlight.id;
        mark.dataset.color = highlight.color;
        part.replaceWith(mark);
        mark.append(part);
      }
    }
  };

  const commit = (next: Highlight[]) => {
    highlights = next;
    closeToolbar();
    draw();
    options.onHighlightsChange([...highlights], [...lost]);
  };

  const closeToolbar = () => { toolbar?.remove(); toolbar = null; };

  const openToolbar = (box: DOMRect, choose: (color: string) => void, remove?: () => void) => {
    closeToolbar();
    const bar = document.createElement('div');
    bar.className = 'mdv-highlight-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', labels.toolbar);
    // Keep the selection when a button is pressed.
    bar.addEventListener('pointerdown', (e) => e.preventDefault());
    for (const [color, name] of Object.entries(labels.colors)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.color = color;
      b.title = name;
      b.setAttribute('aria-label', name);
      b.addEventListener('click', () => choose(color));
      bar.append(b);
    }
    if (remove) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mdv-highlight-remove';
      b.title = labels.remove;
      b.setAttribute('aria-label', labels.remove);
      b.textContent = '×';
      b.addEventListener('click', remove);
      bar.append(b);
    }
    document.body.append(bar);
    // Below the selection: phones show their own menu above it.
    const { offsetWidth: w, offsetHeight: h } = bar;
    const top = box.bottom + 10 + h > innerHeight ? box.top - h - 10 : box.bottom + 10;
    bar.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, box.left + box.width / 2 - w / 2))}px`;
    bar.style.top = `${Math.max(8, top)}px`;
    toolbar = bar;
  };

  const fromSelection = () => {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    const before = document.createRange();
    before.selectNodeContents(root);
    before.setEnd(range.startContainer, range.startOffset);
    const text = textNodes(root).map((n) => n.data).join('');
    const picked = range.toString();
    const quote = picked.trim();
    if (!quote) return;
    const start = before.toString().length + picked.indexOf(quote);
    const end = start + quote.length;
    openToolbar(range.getBoundingClientRect(), (color) => {
      selection.removeAllRanges();
      commit([...highlights, {
        id: crypto.randomUUID?.() ?? `h${Date.now()}${Math.random().toString(36).slice(2, 8)}`,
        quote, color,
        prefix: text.slice(Math.max(0, start - CONTEXT), start),
        suffix: text.slice(end, end + CONTEXT),
      }]);
    });
  };

  let timer = 0;
  document.addEventListener('selectionchange', () => {
    clearTimeout(timer);
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed) return;
    // Wait until the finger or mouse has stopped moving the selection.
    timer = window.setTimeout(fromSelection, 350);
  }, { signal });
  root.addEventListener('click', (e) => {
    const mark = (e.target as Element).closest<HTMLElement>('mark[data-mdv-highlight]');
    if (!mark || (e.target as Element).closest('a, button') || !document.getSelection()?.isCollapsed) return;
    const id = mark.dataset.mdvHighlight;
    openToolbar(mark.getBoundingClientRect(),
      (color) => commit(highlights.map((h) => (h.id === id ? { ...h, color } : h))),
      () => commit(highlights.filter((h) => h.id !== id)));
  }, { signal });
  document.addEventListener('pointerdown', (e) => {
    if (toolbar && !toolbar.contains(e.target as Node)) closeToolbar();
  }, { signal });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeToolbar(); }, { signal });
  document.addEventListener('scroll', closeToolbar, { capture: true, passive: true, signal });

  draw();
  return {
    /** Highlights whose text is missing right now. They are kept, not deleted. */
    lost: () => [...lost],
    /** Call after the document was rendered again, or with highlights loaded later. */
    update(next: Highlight[] = highlights) { highlights = [...next]; draw(); return [...lost]; },
    detach() { abort.abort(); clearTimeout(timer); closeToolbar(); clear(); },
  };
}
