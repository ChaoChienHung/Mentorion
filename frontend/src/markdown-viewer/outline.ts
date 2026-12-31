/** Outline (O4): the headings of one article, behind a handle at the right edge of the screen. */

export interface OutlineOptions {
  /** Title of the list and name of the handle. */
  label?: string;
  /** Fewer headings than this need no outline. */
  minimum?: number;
}

const HEADINGS = 'h1, h2, h3, h4, h5, h6';
const HANDLE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M8 12h12M12 18h8"/></svg>';

/** Scrolls to a heading or any other part of the article. Blocks laid out late (`content-visibility: auto`) move it once they appear, so it is checked again. */
export function jumpTo(target: HTMLElement, block: ScrollLogicalPosition = 'start', checks = 4): void {
  target.scrollIntoView({ behavior: 'instant', block });
  if (checks) requestAnimationFrame(() => jumpTo(target, block, checks - 1));
}

/** Call after the article is on the page; the returned function removes the outline. */
export function attachOutline(article: HTMLElement, { label = 'Contents', minimum = 2 }: OutlineOptions = {}): () => void {
  // Read again each time it opens, because the host may have replaced the content.
  const headings = () => [...article.querySelectorAll<HTMLElement>(HEADINGS)].filter((h) => h.textContent?.trim());
  if (headings().length < minimum) return () => {};

  const abort = new AbortController();
  const { signal } = abort;
  const root = document.createElement('nav');
  root.className = 'mdv-outline';
  root.setAttribute('aria-label', label);
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'mdv-outline-handle';
  handle.setAttribute('aria-label', label);
  handle.setAttribute('aria-expanded', 'false');
  handle.innerHTML = HANDLE_ICON;
  const panel = document.createElement('div');
  panel.className = 'mdv-outline-panel';
  root.append(handle, panel);

  const isOpen = () => root.hasAttribute('data-open');
  const close = () => {
    root.removeAttribute('data-open');
    handle.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    if (isOpen()) return;
    const found = headings();
    const top = Math.min(...found.map((h) => Number(h.tagName[1])));
    // The last heading above the upper third of the screen is the one being read.
    const current = found.filter((h) => h.getBoundingClientRect().top < window.innerHeight / 3).pop() ?? found[0];
    const title = document.createElement('p');
    title.className = 'mdv-outline-title';
    title.textContent = label;
    panel.replaceChildren(title, ...found.map((heading) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.style.setProperty('--mdv-depth', String(Number(heading.tagName[1]) - top));
      // KaTeX keeps a second, hidden copy of each formula for screen readers.
      const copy = heading.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('.katex-mathml').forEach((hidden) => hidden.remove());
      const { mdvNumber = '', mdvJoined } = heading.dataset;
      item.textContent = mdvNumber + (mdvNumber && mdvJoined === undefined ? ' ' : '') + copy.textContent!.trim();
      if (heading === current) item.setAttribute('aria-current', 'true');
      item.addEventListener('click', () => {
        jumpTo(heading);
        close();
      });
      return item;
    }));
    root.setAttribute('data-open', '');
    handle.setAttribute('aria-expanded', 'true');
    panel.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  };

  handle.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') open(); });
  handle.addEventListener('click', (e) => {
    open();
    // Opened by keyboard: the handle disappears, so move on to the list.
    if (e.detail === 0) panel.querySelector<HTMLElement>('[aria-current]')?.focus();
  });
  root.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') close(); });
  root.addEventListener('focusout', (e) => {
    if (e.relatedTarget instanceof Node && !root.contains(e.relatedTarget)) close();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen()) return;
    e.stopPropagation();
    close();
    handle.focus();
  });
  document.addEventListener('pointerdown', (e) => { if (!root.contains(e.target as Node)) close(); }, { signal });

  document.body.append(root);
  return () => { abort.abort(); root.remove(); };
}
