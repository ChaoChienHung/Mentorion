/** Interaction for rendered Markdown: enlarge, copy, late loading. One call serves the whole page. */
import { DEFAULT_LABELS, checkUrl, cornerZoom, esc, frameHtml, type Labels } from './render.ts';

export interface ViewerOptions {
  labels?: Partial<Labels>;
  /** Reads a same-site `.html` figure. Without it the figure stays a link. */
  loadText?: (url: string) => Promise<string>;
  /** Title for a URL card. Without it the card shows only domain and path. */
  resolveLink?: (url: string) => Promise<{ title?: string } | null>;
}

const MIN = 0.5;
const MAX = 8;

export function attachViewer(root: Document | HTMLElement, options: ViewerOptions = {}): () => void {
  const labels = { ...DEFAULT_LABELS, ...options.labels };
  const abort = new AbortController();
  const { signal } = abort;

  root.addEventListener('click', (event) => {
    const target = event.target as Element;
    // Runs before the host's own handlers, so enlarging a figure inside a clickable card only enlarges it.
    if (target.closest('.mdv-copy, .mdv-remote, .mdv-zoom')) { event.stopPropagation(); event.preventDefault(); }
    const copy = target.closest<HTMLButtonElement>('.mdv-copy');
    if (copy) void copyCode(copy);
    const remote = target.closest<HTMLButtonElement>('.mdv-remote');
    if (remote) loadRemote(remote);
    const zoom = target.closest<HTMLButtonElement>('.mdv-zoom');
    if (zoom) {
      const content = zoom.querySelector('img') ?? zoom.parentElement?.querySelector<HTMLElement>('img, iframe');
      const caption = zoom.closest('figure')?.querySelector('figcaption')?.textContent ?? '';
      if (content && !content.classList.contains('mdv-failed')) openLightbox(content, caption, labels, zoom);
    }
  }, { capture: true, signal });

  // `error` does not bubble, so listen while it travels down.
  root.addEventListener('error', (event) => {
    if (event.target instanceof HTMLImageElement) markFailed(event.target);
  }, { capture: true, signal });

  // In a line of text the box is as wide as its picture, and an SVG with only a viewBox is as wide as its box: together zero.
  root.addEventListener('load', (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.closest('.mdv-zoom, .mdv-corner') || img.closest('.mdv-figure, .mdv-row')) return;
    if (!img.hasAttribute('width') && img.naturalWidth) img.width = img.naturalWidth;
  }, { capture: true, signal });

  // A formula inside a sentence cannot wrap; only one that is too wide gets its own scrolling.
  const fitFormulas = (scope: ParentNode) => {
    const wide = [...scope.querySelectorAll<HTMLElement>('.katex:not(.mdv-wide)')].filter((formula) => {
      const box = formula.closest('.mdv-math, .mdv-table') ? null : formula.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, div');
      // Measuring a formula the browser has not laid out yet would force that work now.
      if (!box || formula.checkVisibility?.({ contentVisibilityAuto: true }) === false) return false;
      const visible = formula.querySelector('.katex-html');
      return visible && visible.getBoundingClientRect().right > box.getBoundingClientRect().right + 1;
    });
    wide.forEach((formula) => {
      formula.classList.add('mdv-wide');
      formula.tabIndex = 0;
    });
  };

  const scan = (scope: ParentNode) => {
    fitFormulas(scope);
    scope.querySelectorAll<HTMLImageElement>('img[data-mdv-failed]').forEach((img) => {
      if (img.complete && !img.naturalWidth && img.currentSrc && !/\.svg(?:[?#]|$)/i.test(img.currentSrc)) markFailed(img);
    });
    if (options.loadText) scope.querySelectorAll<HTMLElement>('.mdv-html-file:not([data-mdv-seen])').forEach((box) => void loadFrame(box, options.loadText!));
    if (options.resolveLink) scope.querySelectorAll<HTMLAnchorElement>('.mdv-card:not([data-mdv-seen])').forEach((card) => {
      card.dataset.mdvSeen = '';
      options.resolveLink!(card.href).then((info) => {
        if (info?.title) card.querySelector('.mdv-card-title')!.textContent = info.title;
      }).catch(() => { /* domain and path stay */ });
    });
  };
  const scope = root instanceof Document ? root.body : root;
  scan(scope);
  let frame = 0;
  const later = (run: () => void) => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(run);
  };
  const observer = new MutationObserver((changes) => {
    if (changes.some((c) => c.addedNodes.length)) later(() => scan(scope));
  });
  observer.observe(scope, { childList: true, subtree: true });
  // Hosts may use `content-visibility: auto`; formulas are measured once they come near the screen.
  scope.addEventListener('contentvisibilityautostatechange', () => later(() => fitFormulas(scope)), { capture: true, signal });
  window.addEventListener('resize', () => later(() => scan(scope)), { signal });

  return () => { abort.abort(); observer.disconnect(); cancelAnimationFrame(frame); };
}

async function copyCode(button: HTMLButtonElement) {
  const text = button.parentElement?.querySelector('code')?.textContent ?? '';
  try {
    await navigator.clipboard.writeText(text);
  } catch { return; }
  button.classList.add('mdv-copied');
  setTimeout(() => button.classList.remove('mdv-copied'), 1500);
}

function markFailed(img: HTMLImageElement) {
  const message = img.dataset.mdvFailed;
  if (message === undefined || img.classList.contains('mdv-failed')) return;
  img.classList.add('mdv-failed');
  const note = document.createElement('span');
  note.className = 'mdv-failed-note';
  // A figure already shows the description below.
  const described = img.closest('figure')?.querySelector('figcaption');
  note.textContent = img.alt && !described ? `${img.alt} (${message})` : message;
  const zoom = img.closest('.mdv-zoom, .mdv-corner');
  img.hidden = true;
  if (zoom) zoom.replaceWith(note);
  else img.after(note);
}

function loadRemote(button: HTMLButtonElement) {
  const { mdvSrc = '', mdvAlt = '', mdvZoomLabel = '', mdvFailed = '' } = button.dataset;
  if (!checkUrl(mdvSrc, 'image')) return;
  const img = document.createElement('img');
  img.alt = mdvAlt;
  img.dataset.mdvFailed = mdvFailed;
  img.referrerPolicy = 'no-referrer';
  img.src = mdvSrc;
  if (button.dataset.mdvCorner !== undefined) {
    const holder = document.createElement('template');
    holder.innerHTML = cornerZoom('', mdvZoomLabel);
    const corner = holder.content.firstElementChild!;
    corner.prepend(img);
    button.replaceWith(corner);
    return;
  }
  const zoom = document.createElement('button');
  zoom.type = 'button';
  zoom.className = 'mdv-zoom';
  zoom.setAttribute('aria-label', mdvZoomLabel);
  zoom.append(img);
  button.replaceWith(zoom);
}

async function loadFrame(box: HTMLElement, loadText: (url: string) => Promise<string>) {
  box.dataset.mdvSeen = '';
  const { mdvSrc = '', mdvCaption = '', mdvZoomLabel = '' } = box.dataset;
  if (new URL(mdvSrc, document.baseURI).origin !== location.origin) return;
  let html: string;
  try {
    html = await loadText(mdvSrc);
  } catch { return; }
  const icon = '<span aria-hidden="true">⤢</span>';
  box.innerHTML = `<figure class="mdv-figure"><div class="mdv-frame-box">${frameHtml(html, mdvCaption)}<button type="button" class="mdv-zoom mdv-zoom-frame" aria-label="${esc(mdvZoomLabel)}">${icon}</button></div>${mdvCaption ? `<figcaption>${esc(mdvCaption)}</figcaption>` : ''}</figure>`;
}

function openLightbox(source: Element, caption: string, labels: Labels, opener: HTMLElement) {
  // A modal <dialog> already traps focus and closes on Esc.
  const dialog = document.createElement('dialog');
  dialog.className = 'mdv-lightbox';
  dialog.setAttribute('aria-label', caption || (source as HTMLImageElement).alt || labels.zoom);
  const stage = document.createElement('div');
  stage.className = 'mdv-stage';
  const content = source.cloneNode(true) as HTMLElement;
  content.removeAttribute('loading');
  content.classList.add('mdv-stage-content');
  content.setAttribute('draggable', 'false');
  stage.append(content);

  const bar = document.createElement('div');
  bar.className = 'mdv-lightbox-bar';
  const button = (label: string, symbol: string, run: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.textContent = symbol;
    b.addEventListener('click', run);
    bar.append(b);
  };
  let scale = 1;
  let x = 0;
  let y = 0;
  const draw = () => {
    content.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    // At normal size a frame can be scrolled; once enlarged, dragging moves it instead.
    if (content instanceof HTMLIFrameElement) content.style.pointerEvents = scale === 1 ? '' : 'none';
  };
  const zoomTo = (next: number, atX = 0, atY = 0) => {
    const to = Math.min(MAX, Math.max(MIN, next));
    x = atX - (atX - x) * (to / scale);
    y = atY - (atY - y) * (to / scale);
    scale = to;
    if (scale === 1 && !atX && !atY) x = y = 0;
    draw();
  };
  button(labels.zoomOut, '−', () => zoomTo(scale / 1.4));
  button(labels.zoomIn, '+', () => zoomTo(scale * 1.4));
  button(labels.close, '×', () => dialog.close());

  const fromCenter = (px: number, py: number): [number, number] => {
    const box = stage.getBoundingClientRect();
    return [px - box.left - box.width / 2, py - box.top - box.height / 2];
  };
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomTo(scale * Math.exp(-e.deltaY / 400), ...fromCenter(e.clientX, e.clientY));
  }, { passive: false });

  const pointers = new Map<number, { x: number; y: number }>();
  let moved = false;
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  stage.addEventListener('pointerdown', (e) => {
    if (!pointers.size) moved = false;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const before = pointers.size === 2 ? spread() : null;
    if (Math.hypot(e.clientX - last.x, e.clientY - last.y) > 2) moved = true;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (before) {
      const after = spread();
      x += after.x - before.x;
      y += after.y - before.y;
      zoomTo(scale * (after.distance / before.distance), ...fromCenter(after.x, after.y));
    } else if (pointers.size === 1) {
      x += e.clientX - last.x;
      y += e.clientY - last.y;
      draw();
    }
  });
  const release = (e: PointerEvent) => pointers.delete(e.pointerId);
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('click', (e) => {
    // Pointer capture makes the stage the target, so check what is under the pointer.
    if (!moved && document.elementFromPoint(e.clientX, e.clientY) === stage) dialog.close();
  });
  dialog.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
    if (step) { x += step[0]; y += step[1]; draw(); }
    else if (e.key === '+' || e.key === '=') zoomTo(scale * 1.4);
    else if (e.key === '-') zoomTo(scale / 1.4);
    else return;
    e.preventDefault();
  });
  // The host's own Esc handlers must not also close whatever is behind the dialog.
  dialog.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopPropagation(); });
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click']) {
    dialog.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  }
  dialog.addEventListener('close', () => { dialog.remove(); opener.focus(); });

  dialog.append(bar, stage);
  if (caption) {
    const text = document.createElement('p');
    text.className = 'mdv-lightbox-caption';
    text.textContent = caption;
    dialog.append(text);
  }
  document.body.append(dialog);
  dialog.showModal();
}
