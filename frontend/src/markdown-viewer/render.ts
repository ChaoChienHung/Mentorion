/** Syntax tree → HTML string. Every value from the document goes through `tag` or `esc`. */
import { parseInline, parseMarkdown, plainText, type Block, type Inline, type ParseOptions } from './parse.ts';
import { languageLabel, tokenLines } from './highlight.ts';

export interface Labels {
  copy: string; copied: string; zoom: string; close: string; zoomIn: string; zoomOut: string;
  table: string; imageFailed: string; loadImage: string; done: string; notDone: string; badMath: string; diagram: string;
  /** What `renderSummary` shows instead of a picture, a table or a code block. */
  summaryImage: string; summaryTable: string; summaryCode: string;
}

export const DEFAULT_LABELS: Labels = {
  copy: 'Copy code', copied: 'Copied', zoom: 'Enlarge', close: 'Close', zoomIn: 'Zoom in', zoomOut: 'Zoom out',
  table: 'Table, scrolls sideways', imageFailed: 'Image failed to load', loadImage: 'Load image', done: 'Completed', notDone: 'Not completed', badMath: 'Formula error', diagram: 'Diagram',
  summaryImage: 'Image', summaryTable: 'Table', summaryCode: 'Code',
};

export interface WikiTarget { target: string; section: string; alias: string; embed: boolean; raw: string }
export interface WikiLink {
  label: string;
  href?: string;
  /** Extra attributes for the link, such as `data-*` or `class`. Values are escaped. */
  attributes?: Record<string, string>;
  /** Finished HTML from the host, used for embeds (`![[...]]`). The host must have escaped it. */
  trustedHtml?: string;
}

export interface RenderOptions extends ParseOptions {
  /** Absolute URL that relative links and images start from. */
  baseUrl?: string;
  /** Host rewrite for links and images; undefined keeps the default. The result is still checked. */
  resolveUrl?: (url: string, kind: 'link' | 'image') => string | undefined;
  /** Formula → HTML, or null when it cannot be rendered. Use `katexMath`. */
  renderMath?: (tex: string, display: boolean) => string | null;
  /** Turns on `[[links]]` (O3). null means the target does not exist. */
  resolveWikiLink?: (link: WikiTarget) => WikiLink | null;
  /** Extra attributes for a link that stays on this site, such as `target` for a PDF. */
  linkAttributes?: (url: string) => Record<string, string>;
  headingAttributes?: (text: string, level: number) => Record<string, string>;
  allowRemoteImages?: boolean;
  /** Enlarge with a small button on the picture, so a click on the picture itself reaches the host's button around it. */
  cornerZoom?: boolean;
  /** Show single line breaks as line breaks instead of spaces. */
  breaks?: boolean;
  /** Number the headings (1., 1.1.) without changing the text. Numbers the author wrote are kept. */
  numberHeadings?: boolean;
  /** Letter ordered lists under a numbered heading, so "1." is not used twice. */
  letterListsUnderNumberedHeadings?: boolean;
  labels?: Partial<Labels>;
}

type Attributes = Record<string, string | number | boolean | undefined>;

export const esc = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function tag(name: string, attributes: Attributes, inner?: string): string {
  let head = `<${name}`;
  for (const [key, value] of Object.entries(attributes)) {
    if (value === true) head += ` ${key}`;
    else if (value !== undefined && value !== false) head += ` ${key}="${esc(String(value))}"`;
  }
  return inner === undefined ? `${head}>` : `${head}>${inner}</${name}>`;
}

// ---------------------------------------------------------------- URLs

export interface CheckedUrl { url: string; external: boolean }

/** The only gate for URLs from a document. Returns null when the URL must not be used. */
export function checkUrl(raw: string, kind: 'link' | 'image', options: RenderOptions = {}): CheckedUrl | null {
  const value = (options.resolveUrl?.(raw, kind) ?? raw).trim();
  let parsed: URL | null = null;
  try {
    parsed = new URL(/^[\\/]{2}/.test(value) ? `https:${value}` : value);
  } catch { /* relative */ }
  if (!parsed) {
    if (!options.baseUrl || value.startsWith('#')) return { url: value, external: false };
    try {
      return { url: new URL(value, options.baseUrl).href, external: false };
    } catch { return null; }
  }
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return { url: parsed.href, external: true };
  if (kind === 'link' && parsed.protocol === 'mailto:') return { url: parsed.href, external: false };
  if (kind === 'image' && /^data:image\/(?:png|jpeg|gif|webp)[;,]/i.test(parsed.href)) return { url: parsed.href, external: false };
  return null;
}

const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };

function urlParts(url: string): { host: string; path: string } {
  const parsed = new URL(url);
  let path = parsed.pathname + parsed.search + parsed.hash;
  try { path = decodeURI(path); } catch { /* keep the encoded form */ }
  return { host: parsed.host.replace(/^www\./, ''), path: path === '/' ? '' : path };
}

const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// ---------------------------------------------------------------- figures

/** Blocks every request and script; added in front of the document's own markup. */
const FRAME_POLICY = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">';

export const frameHtml = (html: string, title: string): string =>
  tag('iframe', { class: 'mdv-frame', sandbox: '', srcdoc: `<!doctype html>${FRAME_POLICY}<meta charset="utf-8">${html}`, title, loading: 'lazy', referrerpolicy: 'no-referrer' }, '');

const ZOOM_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>';

/** The button sits beside the picture, not around it. */
export const cornerZoom = (image: string, label: string): string =>
  tag('span', { class: 'mdv-corner' }, image + tag('button', { type: 'button', class: 'mdv-zoom mdv-zoom-corner', 'aria-label': label }, ZOOM_ICON));

const figure = (body: string, caption: string) =>
  tag('figure', { class: 'mdv-figure' }, body + (caption ? tag('figcaption', {}, esc(caption)) : ''));

function svgSource(text: string): string {
  // An SVG file needs a namespace; the same markup inside a page does not, so notes often lack it.
  const svg = /<svg\b[^>]*\sxmlns=/.test(text) ? text : text.replace(/<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

// ---------------------------------------------------------------- renderer

export function renderMarkdown(source: string, options: RenderOptions = {}): string {
  const blocks = parseMarkdown(source, options);
  return new Renderer(options, options.numberHeadings ? headingNumbers(blocks) : undefined).blocks(blocks);
}

/** Inline formatting only, without a surrounding paragraph; for labels and short answers. */
export function renderInlineMarkdown(source: string, options: RenderOptions = {}): string {
  return new Renderer(options).inline(parseInline(source));
}

/** One line for lists: text and formulas stay, anything that needs room becomes a word such as [Image]. Has no links or buttons. */
export function renderSummary(source: string, options: RenderOptions = {}): string {
  const labels = { ...DEFAULT_LABELS, ...options.labels };
  const word = (label: string, name = ''): Inline => ({ type: 'text', text: `[${name ? `${label}: ${name}` : label}]` });
  const flatten = (nodes: Inline[]): Inline[] => nodes.map((n) => {
    switch (n.type) {
      case 'br': case 'softbreak': return { type: 'text', text: ' ' };
      case 'image': return word(labels.summaryImage, n.alt);
      case 'math': return { ...n, display: false };
      case 'strong': case 'em': case 'del': case 'mark': case 'link': return { ...n, children: flatten(n.children) };
      default: return n;
    }
  });
  const collect = (blocks: Block[]): Inline[][] => blocks.flatMap((block) => {
    switch (block.type) {
      case 'heading': case 'paragraph': return [flatten(block.children)];
      case 'quote': return collect(block.children);
      case 'list': return block.items.flatMap((item) => collect(item.children));
      case 'math': return [[{ type: 'math', tex: block.tex, raw: block.raw, display: false } satisfies Inline]];
      case 'table': return [[word(labels.summaryTable)]];
      case 'code': return [[word(block.preview && /^(?:svg|html)$/.test(block.language) ? labels.summaryImage : labels.summaryCode)]];
      case 'hr': return [];
    }
  });
  const renderer = new Renderer(options);
  return collect(parseMarkdown(source, options)).map((nodes) => renderer.inline(nodes, true)).join(' ');
}

// ---------------------------------------------------------------- heading numbers

type Heading = Extract<Block, { type: 'heading' }>;
/** `joined`: the author wrote only the last part ("1. Setup"), so the number goes right in front of it. */
interface HeadingNumber { text: string; joined: boolean }

const OWN_NUMBER = /^(?:(\d+(?:\.\d+)+)[.)、．:：]?|(\d+)[.)、．:：])(?!\d)/;
const OTHER_NUMBER = /^(?:[一二三四五六七八九十]+[、.．]|第\s*[\d一二三四五六七八九十]+\s*[章節部步]|[(（](?:\d+|[一二三四五六七八九十]+)[)）]|(?:[A-Z]|[IVX]+)[.)]\s|(?:step|part|phase|chapter)\s*\d)/i;

export function headingNumbers(blocks: Block[]): Map<Block, HeadingNumber> {
  const numbers = new Map<Block, HeadingNumber>();
  const headings = blocks.filter((b): b is Heading => b.type === 'heading');
  const top = Math.min(...headings.map((h) => h.level));
  // One top heading at the start is the title of the document.
  const titled = headings[0]?.level === top && headings.filter((h) => h.level === top).length === 1;

  interface Section { level: number; heading?: Heading; children: Section[] }
  const root: Section = { level: 0, children: [] };
  const open = [root];
  for (const heading of headings.slice(titled ? 1 : 0)) {
    while (open[open.length - 1].level >= heading.level) open.pop();
    const section: Section = { level: heading.level, heading, children: [] };
    open[open.length - 1].children.push(section);
    open.push(section);
  }

  // `prefix` is the parent's number, or null when the parent has none to continue.
  const number = (sections: Section[], prefix: string | null) => {
    const texts = sections.map((s) => plainText(s.heading!.children).trim());
    const byHand = texts.some((t) => OWN_NUMBER.test(t) || OTHER_NUMBER.test(t));
    sections.forEach((section, i) => {
      const own = OWN_NUMBER.exec(texts[i]);
      let mine: string | null = null;
      if (own) {
        mine = own[1] ? `${own[1]}.` : `${prefix ?? ''}${own[2]}.`;
        if (own[2] && prefix) numbers.set(section.heading!, { text: prefix, joined: true });
      } else if (!byHand && prefix !== null) {
        mine = `${prefix}${i + 1}.`;
        numbers.set(section.heading!, { text: mine, joined: false });
      }
      number(section.children, mine);
    });
  };
  if (headings.length > (titled ? 2 : 1)) number(root.children, '');
  return numbers;
}

/** Two or more pictures with nothing else in the paragraph are shown side by side. */
const isImageRow = (nodes: Inline[]): boolean =>
  nodes.filter((n) => n.type === 'image').length > 1
  && nodes.every((n) => n.type === 'image' || n.type === 'br' || n.type === 'softbreak' || (n.type === 'text' && !n.text.trim()));

class Renderer {
  private options: RenderOptions;
  private labels: Labels;
  private numbered = false;
  private numbers?: Map<Block, HeadingNumber>;

  constructor(options: RenderOptions, numbers?: Map<Block, HeadingNumber>) {
    this.options = options;
    this.numbers = numbers;
    this.labels = { ...DEFAULT_LABELS, ...options.labels };
  }

  blocks(blocks: Block[], listDepth = 0): string {
    return blocks.map((block) => this.block(block, listDepth)).join('\n');
  }

  private block(block: Block, listDepth: number): string {
    switch (block.type) {
      case 'heading': {
        const text = plainText(block.children).trim();
        this.numbered = /^\d+[.)、]\s*/.test(text);
        const number = this.numbers?.get(block);
        // Drawn by CSS, so copying, highlights and links to a heading only see the author's text.
        return tag(`h${block.level}`, {
          ...this.options.headingAttributes?.(text, block.level),
          'data-mdv-number': number?.text, 'data-mdv-joined': number?.joined,
        }, this.inline(block.children));
      }
      case 'paragraph': return this.paragraph(block.children, block.indent);
      case 'quote': return tag('blockquote', {}, this.blocks(block.children, listDepth));
      case 'hr': return '<hr>';
      case 'math': return this.math(block.tex, true, block.raw, true);
      case 'code': return this.code(block);
      case 'list': return this.list(block, listDepth);
      case 'table': {
        const cell = (name: string, nodes: Inline[], column: number) =>
          tag(name, { style: block.align[column] ? `text-align:${block.align[column]}` : undefined }, this.inline(nodes));
        const head = `<thead><tr>${block.header.map((c, i) => cell('th', c, i)).join('')}</tr></thead>`;
        const body = block.rows.map((row) => `<tr>${row.map((c, i) => cell('td', c, i)).join('')}</tr>`).join('');
        return tag('div', { class: 'mdv-table', tabindex: 0, role: 'region', 'aria-label': this.labels.table }, `<table>${head}<tbody>${body}</tbody></table>`);
      }
    }
  }

  private paragraph(nodes: Inline[], indent?: number): string {
    if (isImageRow(nodes)) {
      return tag('div', { class: 'mdv-row' }, nodes.map((n) => (n.type === 'image' ? this.image(n.src, n.alt, true) : '')).join(''));
    }
    if (nodes.length === 1) {
      const [only] = nodes;
      if (only.type === 'image') return this.image(only.src, only.alt, true);
      if (only.type === 'url') return this.card(only.href);
    }
    const html = this.inline(nodes);
    // Embeds hold block elements, which a <p> cannot contain.
    return nodes.some((n) => n.type === 'wiki' && n.embed) ? tag('div', { class: 'mdv-block' }, html)
      : tag('p', indent ? { class: 'mdv-indent', style: `--mdv-steps:${indent}` } : {}, html);
  }

  private list(list: Extract<Block, { type: 'list' }>, depth: number): string {
    const lettered = list.ordered && depth === 0 && this.numbered && this.options.letterListsUnderNumberedHeadings;
    const items = list.items.map((item) => {
      const [first, ...rest] = item.children;
      const lead = first?.type === 'paragraph' && !(first.children.length === 1 && first.children[0].type === 'image') && !isImageRow(first.children)
        ? this.inline(first.children)
        : first ? this.block(first, depth + 1) : '';
      const box = item.checked === null ? '' : tag('input', {
        type: 'checkbox', disabled: true, checked: item.checked, 'aria-label': item.checked ? this.labels.done : this.labels.notDone,
      });
      return tag('li', { class: box ? 'mdv-task' : undefined }, box + lead + (rest.length ? `\n${this.blocks(rest, depth + 1)}` : ''));
    }).join('\n');
    return tag(list.ordered ? 'ol' : 'ul', {
      start: list.ordered && list.start !== 1 ? list.start : undefined,
      style: lettered ? 'list-style-type:lower-alpha' : undefined,
    }, items);
  }

  private code(block: Extract<Block, { type: 'code' }>): string {
    if (block.preview && block.language === 'svg') {
      return figure(this.zoomable(tag('img', { src: svgSource(block.text), alt: this.labels.diagram })), '');
    }
    if (block.preview && block.language === 'html') return this.htmlFigure(frameHtml(block.text, this.labels.diagram), '');
    const lines = tokenLines(block.text, block.language);
    const body = lines.map((line) => tag('span', { class: 'mdv-line' },
      line.map(([type, text]) => (type ? tag('span', { class: `mdv-${type}` }, esc(text)) : esc(text))).join(''))).join('');
    // The language name and line numbers come from CSS, so they are never selected or copied.
    return tag('div', { class: 'mdv-code', 'data-language': languageLabel(block.language) },
      tag('button', { type: 'button', class: 'mdv-copy', 'aria-label': this.labels.copy, 'data-copied': this.labels.copied }, '')
      + tag('pre', { tabindex: 0, style: `--mdv-digits:${String(lines.length).length}` }, `<code>${body}</code>`));
  }

  private math(tex: string, display: boolean, raw: string, alone = false): string {
    const html = this.options.renderMath?.(tex, display) ?? null;
    if (html === null) return tag(alone ? 'div' : 'span', { class: 'mdv-math-error', title: this.labels.badMath }, esc(raw));
    return alone ? tag('div', { class: 'mdv-math', tabindex: 0 }, html) : html;
  }

  private zoomable(image: string): string {
    if (this.options.cornerZoom) return cornerZoom(image, this.labels.zoom);
    return tag('button', { type: 'button', class: 'mdv-zoom', 'aria-label': this.labels.zoom }, image);
  }

  private htmlFigure(frame: string, caption: string): string {
    // The button sits outside the frame, because a frame swallows clicks.
    return figure(tag('div', { class: 'mdv-frame-box' }, frame + tag('button', { type: 'button', class: 'mdv-zoom mdv-zoom-frame', 'aria-label': this.labels.zoom }, ZOOM_ICON)), caption);
  }

  private image(src: string, alt: string, alone: boolean, linked = false): string {
    const checked = checkUrl(src, 'image', this.options);
    if (!checked) return alone ? `<p>${esc(alt)}</p>` : esc(alt);
    if (/\.html?(?:[?#]|$)/i.test(checked.url)) {
      const link = tag('a', { href: checked.url, ...NEW_TAB }, esc(alt || checked.url));
      if (checked.external || !alone) return alone ? `<p>${link}</p>` : link;
      // The controller swaps the link for a sandboxed frame when the host provides `loadText`.
      return tag('div', { class: 'mdv-html-file', 'data-mdv-src': checked.url, 'data-mdv-caption': alt, 'data-mdv-zoom-label': this.labels.zoom }, link);
    }
    const attributes: Attributes = { alt, loading: 'lazy', decoding: 'async', 'data-mdv-failed': this.labels.imageFailed, referrerpolicy: 'no-referrer' };
    if (checked.external && this.options.allowRemoteImages === false) {
      const button = tag('button', { type: 'button', class: 'mdv-remote', 'data-mdv-src': checked.url, 'data-mdv-alt': alt, 'data-mdv-zoom-label': this.labels.zoom, 'data-mdv-failed': this.labels.imageFailed, 'data-mdv-corner': this.options.cornerZoom },
        esc(`${this.labels.loadImage} (${urlParts(checked.url).host})`));
      return alone ? figure(button, alt) : button;
    }
    const image = tag('img', { src: checked.url, ...attributes });
    if (linked) return image;
    return alone ? figure(this.zoomable(image), alt) : this.zoomable(image);
  }

  private card(href: string): string {
    const checked = checkUrl(href, 'link', this.options);
    if (!checked?.external) return `<p>${esc(href)}</p>`;
    const { host, path } = urlParts(checked.url);
    return tag('a', { class: 'mdv-card', href: checked.url, title: checked.url, ...NEW_TAB },
      tag('span', { class: 'mdv-card-title' }, esc(host)) + tag('span', { class: 'mdv-card-path' }, esc(shorten(path || '/', 80))));
  }

  inline(nodes: Inline[], linked = false): string {
    return nodes.map((node) => {
      switch (node.type) {
        case 'text': return esc(node.text);
        case 'br': return '<br>';
        case 'softbreak':
          if (!this.options.breaks) return '\n';
          return node.indent ? `<br>${tag('span', { class: 'mdv-gap', style: `--mdv-steps:${node.indent}` }, '')}` : '<br>';
        case 'code': return `<code>${esc(node.text)}</code>`;
        case 'math': return this.math(node.tex, node.display, node.raw);
        case 'image': return this.image(node.src, node.alt, false, linked);
        case 'url': {
          const checked = checkUrl(node.href, 'link', this.options);
          if (!checked?.external || linked) return esc(node.href);
          const { host, path } = urlParts(checked.url);
          return tag('a', { class: 'mdv-external mdv-url', href: checked.url, title: checked.url, ...NEW_TAB }, esc(host + shorten(path, 28)));
        }
        case 'link': {
          const inner = this.inline(node.children, true);
          const checked = linked ? null : checkUrl(node.href, 'link', this.options);
          if (!checked) return inner;
          return tag('a', checked.external ? { class: 'mdv-external', href: checked.url, ...NEW_TAB } : { href: checked.url, ...this.options.linkAttributes?.(checked.url) }, inner);
        }
        case 'wiki': return this.wiki(node);
        default: return tag(node.type, {}, this.inline(node.children, linked));
      }
    }).join('');
  }

  private wiki(node: Extract<Inline, { type: 'wiki' }>): string {
    const { resolveWikiLink } = this.options;
    if (!resolveWikiLink) return esc(node.raw);
    const link = resolveWikiLink(node);
    if (!link) return tag('span', { class: 'mdv-missing' }, esc(node.alias || node.target));
    if (link.trustedHtml !== undefined) return link.trustedHtml;
    const checked = link.href === undefined ? null : checkUrl(link.href, 'link');
    return checked
      ? tag('a', { href: checked.url, ...link.attributes }, esc(link.label))
      : tag('span', { ...link.attributes }, esc(link.label));
  }
}

// ---------------------------------------------------------------- KaTeX

interface Katex { renderToString(tex: string, options: Record<string, unknown>): string }

/** `renderMath` with KaTeX's unsafe commands off and expansion limited. Pass the katex module. */
export function katexMath(katex: Katex, prepare: (tex: string) => string = (tex) => tex) {
  return (tex: string, display: boolean): string | null => {
    try {
      return katex.renderToString(prepare(tex), { displayMode: display, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 1000, maxSize: 50 });
    } catch {
      return null;
    }
  };
}
