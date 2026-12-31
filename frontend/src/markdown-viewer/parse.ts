/** Markdown → syntax tree. Pure: no DOM, no network, no framework. */

export type Align = 'left' | 'center' | 'right' | null;

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'br' }
  | { type: 'softbreak'; indent?: number }
  | { type: 'strong' | 'em' | 'del' | 'mark'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'math'; tex: string; display: boolean; raw: string }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'url'; href: string }
  | { type: 'image'; src: string; alt: string }
  | { type: 'wiki'; target: string; section: string; alias: string; embed: boolean; raw: string };

export interface ListItem { checked: boolean | null; children: Block[] }

export type Block =
  | { type: 'heading'; level: number; children: Inline[] }
  /** `indent`: how many steps the author moved the paragraph to the right with spaces. */
  | { type: 'paragraph'; children: Inline[]; indent?: number }
  | { type: 'quote'; children: Block[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { type: 'code'; language: string; preview: boolean; text: string }
  | { type: 'math'; tex: string; raw: string }
  | { type: 'table'; align: Align[]; header: Inline[][]; rows: Inline[][][] }
  | { type: 'hr' };

/** Deeper nesting is kept as plain text, so hostile input cannot exhaust the stack. */
const MAX_DEPTH = 24;

// ---------------------------------------------------------------- inline

// Finished pieces are swapped for \ue000<index>\ue001 so emphasis never looks inside them.
const HOLE = /\ue000(\d+)\ue001/g;
const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;
const URL_START = /https?:\/\/[^\s<>"`\ue000\ue001，。！？；：、（）「」『』【】《》]+/y;
const KINDS = { '**': 'strong', __: 'strong', '~~': 'del', '==': 'mark', '*': 'em', _: 'em' } as const;

/** End index of an inline formula that starts at `at`, or -1. `$5 to $10` is not a formula. */
function mathEnd(s: string, at: number): number {
  const size = s[at + 1] === '$' ? 2 : 1;
  const first = s[at + size];
  if (first === undefined || first === '$' || (size === 1 && /\s/.test(first))) return -1;
  for (let i = at + size; i < s.length; i += 1) {
    if (s[i] === '\\') i += 1;
    else if (size === 1 && s[i] === '\n') return -1;
    else if (s[i] === '$') {
      if (size === 2) {
        if (s[i + 1] === '$') return s.slice(at + 2, i).trim() ? i + 2 : -1;
      } else return /\s/.test(s[i - 1]) || /\d/.test(s[i + 1] ?? '') ? -1 : i + 1;
    }
  }
  return -1;
}

/** Index of the bracket that closes the one at `at`, or -1. */
function closing(s: string, at: number, open: string, close: string, limit = 4000): number {
  let depth = 0;
  for (let i = at; i < s.length && i < at + limit; i += 1) {
    if (s[i] === '\\') i += 1;
    else if (s[i] === open) depth += 1;
    else if (s[i] === close && (depth -= 1) === 0) return i;
  }
  return -1;
}

/** `[label](target "title")` starting at the `[`. Image files often have spaces in their name, so those may stay. */
function linkAt(s: string, at: number, image: boolean): { label: string; target: string; end: number } | null {
  const labelEnd = closing(s, at, '[', ']');
  if (labelEnd < 0 || s[labelEnd + 1] !== '(') return null;
  const end = closing(s, labelEnd + 1, '(', ')');
  if (end < 0) return null;
  const inside = s.slice(labelEnd + 2, end).trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, '');
  const target = /^<[^<>\n]*>$/.test(inside) ? inside.slice(1, -1) : inside;
  if (!target || (target === inside && (image ? /\n/ : /\s/).test(target))) return null;
  return { label: s.slice(at + 1, labelEnd), target, end: end + 1 };
}

export function parseInline(source: string, depth = 0): Inline[] {
  if (depth > MAX_DEPTH) return source ? [{ type: 'text', text: source }] : [];
  const s = depth ? source : source.replace(/[\ue000\ue001]/g, '\ufffd');
  const pieces: Inline[] = [];
  let masked = '';
  let noTicks = false;
  let brackets = 0; // failed `[` lookups; stop looking once a text is clearly full of them
  const hold = (node: Inline) => { masked += `\ue000${pieces.push(node) - 1}\ue001`; };

  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      if (s[i + 1] === '\n') hold({ type: 'br' });
      else if (PUNCTUATION.test(s[i + 1])) hold({ type: 'text', text: s[i + 1] });
      else { masked += c; i += 1; continue; }
      i += 2;
      continue;
    }
    if (c === '`') {
      const ticks = /`+/y;
      ticks.lastIndex = i;
      const run = ticks.exec(s)![0];
      let end = -1;
      if (!noTicks) {
        for (let at = s.indexOf('`', i + run.length); at >= 0;) {
          let stop = at;
          while (s[stop] === '`') stop += 1;
          if (stop - at === run.length) { end = at; break; }
          at = s.indexOf('`', stop);
        }
        if (end < 0 && run.length === 1) noTicks = true;
      }
      if (end >= 0) {
        const text = s.slice(i + run.length, end).replace(/\n/g, ' ');
        hold({ type: 'code', text: /^ .*[^ ].* $/.test(text) ? text.slice(1, -1) : text });
        i = end + run.length;
      } else { masked += run; i += run.length; }
      continue;
    }
    if (c === '$') {
      const end = mathEnd(s, i);
      if (end > 0) {
        const raw = s.slice(i, end);
        const display = raw.startsWith('$$');
        hold({ type: 'math', tex: raw.slice(display ? 2 : 1, display ? -2 : -1).trim(), display, raw });
        i = end;
        continue;
      }
    }
    if ((c === '[' || (c === '!' && s[i + 1] === '[')) && brackets < 500) {
      const embed = c === '!';
      const open = embed ? i + 1 : i;
      if (s[open + 1] === '[') {
        const wiki = /\[\[([^[\]|#\n]+)(?:#([^[\]|\n]+))?(?:\|([^[\]\n]+))?\]\]/y;
        wiki.lastIndex = open;
        const m = wiki.exec(s);
        if (m) {
          hold({ type: 'wiki', target: m[1].trim(), section: (m[2] ?? '').trim(), alias: (m[3] ?? '').trim(), embed, raw: s.slice(i, wiki.lastIndex) });
          i = wiki.lastIndex;
          continue;
        }
      }
      const link = linkAt(s, open, embed);
      if (link) {
        hold(embed
          ? { type: 'image', src: link.target, alt: link.label.replace(/\\([!-/:-@[-`{-~])/g, '$1') }
          : { type: 'link', href: link.target, children: parseInline(link.label, depth + 1) });
        i = link.end;
        continue;
      }
      brackets += 1;
    }
    if (c === '<') {
      const auto = /<(https?:\/\/[^\s<>]+)>/y;
      auto.lastIndex = i;
      const m = auto.exec(s);
      if (m) { hold({ type: 'url', href: m[1] }); i = auto.lastIndex; continue; }
    }
    if (c === 'h' && !/[a-z0-9]/i.test(s[i - 1] ?? '')) {
      URL_START.lastIndex = i;
      const m = URL_START.exec(s);
      if (m) {
        let href = m[0].replace(/(?:\*\*|__|~~|==)+$/, '').replace(/[.,;:!?'*_~]+$/, '');
        while (href.endsWith(')') && href.split(')').length > href.split('(').length) href = href.slice(0, -1).replace(/[.,;:!?]+$/, '');
        hold({ type: 'url', href });
        i += href.length;
        continue;
      }
    }
    if (c === '\n') {
      const hard = / {2,}$/.test(masked);
      masked = masked.replace(/ +$/, '');
      i += 1;
      const lineStart = i;
      while (s[i] === ' ') i += 1;
      const indent = indentSteps(i - lineStart);
      hold(hard ? { type: 'br' } : { type: 'softbreak', ...(indent && { indent }) });
      continue;
    }
    masked += c;
    i += 1;
  }
  return emphasis(masked, pieces, depth);
}

function emphasis(s: string, pieces: Inline[], depth: number): Inline[] {
  const out: Inline[] = [];
  const text = (value: string) => {
    let from = 0;
    const add = (t: string) => {
      if (!t) return;
      const last = out[out.length - 1];
      if (last?.type === 'text') last.text += t;
      else out.push({ type: 'text', text: t });
    };
    for (const m of value.matchAll(HOLE)) {
      add(value.slice(from, m.index));
      const node = pieces[Number(m[1])];
      if (node.type === 'text') add(node.text);
      else out.push(node);
      from = m.index + m[0].length;
    }
    add(value.slice(from));
  };
  const missing = new Set<string>();
  const RUN = /\*+|_+|~+|=+/g;
  let from = 0;
  for (let m = RUN.exec(s); m; m = RUN.exec(s)) {
    const at = m.index;
    const c = m[0][0];
    const mark = (m[0].length >= 2 ? c + c : c) as keyof typeof KINDS;
    const next = s[at + mark.length];
    if (depth > MAX_DEPTH || missing.has(mark) || next === undefined || /\s/.test(next)) continue;
    if (!(mark in KINDS) || (c === '=' && (m[0].length > 2 || /[\w)\]!<>]/.test(s[at - 1] ?? '')))) continue; // x==1 is code
    if (c === '_' && m[0].length > 2) continue; // ___ is a blank to fill in
    if (c === '_' && WORD.test(s[at - 1] ?? '')) continue;
    const end = closer(s, at + mark.length, mark);
    if (end < 0) { missing.add(mark); continue; }
    text(s.slice(from, at));
    out.push({ type: KINDS[mark], children: emphasis(s.slice(at + mark.length, end), pieces, depth + 1) });
    from = end + mark.length;
    RUN.lastIndex = from;
  }
  text(s.slice(from));
  return out;
}

function closer(s: string, start: number, mark: string): number {
  const c = mark[0];
  for (let at = s.indexOf(c, start + 1); at >= 0;) {
    let stop = at;
    while (s[stop] === c) stop += 1;
    const run = stop - at;
    const fits = c === '_' || c === '=' ? run === mark.length : mark.length === 2 ? run >= 2 : run === 1 || run === 3;
    if (c === '=' && /\w/.test(s[stop] ?? '')) { at = s.indexOf(c, stop); continue; }
    if (fits && !/\s/.test(s[at - 1]) && !(c === '_' && WORD.test(s[stop] ?? ''))) return stop - mark.length;
    at = s.indexOf(c, stop);
  }
  return -1;
}

// ---------------------------------------------------------------- blocks

const FENCE = /^\s*(`{3,}|~{3,})\s*(.*?)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s*>/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:(\s+)(.*))?$/;

const width = (space: string) => space.replace(/\t/g, '    ').replace(/\u3000/g, '  ').length;
/** Two to four spaces are one step; a single space is usually a slip. */
const indentSteps = (spaces: number) => (spaces < 2 ? 0 : Math.min(6, Math.ceil(spaces / 4)));
const indentOf = (line: string) => width(/^\s*/.exec(line)![0]);
const dedent = (line: string, by: number) => {
  let i = 0;
  for (let seen = 0; seen < by && /\s/.test(line[i] ?? ''); i += 1) seen += line[i] === '\t' ? 4 : 1;
  return line.slice(i);
};
const openFence = (line: string) => {
  const m = FENCE.exec(line);
  return m && !(m[1][0] === '`' && m[2].includes('`')) ? m : null;
};

export interface ParseOptions {
  /**
   * In a table, GitHub reads `\|` as `|` even inside a formula, so `$\|w\|$` is an absolute value there.
   * Set this when the notes mean the norm `\|`, as they would outside a table.
   */
  keepEscapedPipesInTableMath?: boolean;
  /** Quotes with only blank lines between them become one quote. Standard Markdown keeps them apart. */
  joinQuotes?: boolean;
}

/** Cells of a table row; pipes inside code, formulas, wiki links or after a backslash do not split. */
function splitRow(line: string, options: ParseOptions = {}): string[] {
  const s = line.trim().replace(/^\|/, '');
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    let end = -1;
    if (c === '\\') {
      cell += s[i + 1] === '|' ? '|' : s.slice(i, i + 2);
      i += 1;
      continue;
    }
    if (c === '`') end = s.indexOf('`', i + 1) + 1 || -1;
    else if (c === '$') end = mathEnd(s, i);
    else if (c === '[' && s[i + 1] === '[') end = s.indexOf(']]', i) + 2 > 1 ? s.indexOf(']]', i) + 2 : -1;
    if (end > i) {
      const piece = s.slice(i, end);
      cell += c === '$' && options.keepEscapedPipesInTableMath ? piece : piece.replace(/\\\|/g, '|');
      i = end - 1;
      continue;
    }
    if (c === '|') { cells.push(cell.trim()); cell = ''; } else cell += c;
  }
  if (cell.trim() || !cells.length) cells.push(cell.trim());
  return cells;
}

function tableAlign(lines: string[], at: number): Align[] | null {
  if (!lines[at].includes('|') || !/^[\s|:-]+$/.test(lines[at + 1] ?? '') || !lines[at + 1].includes('-')) return null;
  const cells = splitRow(lines[at + 1]);
  if (!cells.every((c) => /^:?-+:?$/.test(c)) || splitRow(lines[at]).length !== cells.length) return null;
  return cells.map((c) => (c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : c.startsWith(':') ? 'left' : null));
}

/** Last line of a `$$` block that starts at `at`, or -1. */
function mathBlockEnd(lines: string[], at: number): number {
  const first = lines[at].trim();
  if (!first.startsWith('$$')) return -1;
  if (first.length > 4 && first.endsWith('$$')) return first.slice(2, -2).includes('$$') ? -1 : at;
  if (first.slice(2).includes('$$')) return -1;
  for (let i = at + 1; i < lines.length; i += 1) if (lines[i].trim().endsWith('$$')) return i;
  return -1;
}

function startsBlock(lines: string[], at: number): boolean {
  const line = lines[at];
  return !!openFence(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)
    || !!ITEM.exec(line)?.[4] || (line.trim().startsWith('$$') && mathBlockEnd(lines, at) >= 0) || !!tableAlign(lines, at);
}

export function parseMarkdown(source: string, options: ParseOptions = {}): Block[] {
  return parseBlocks(source.replace(/\r\n?/g, '\n').split('\n'), 0, options);
}

/** `slack`: spaces in front of a paragraph that are not meant as an indent. */
function parseBlocks(lines: string[], depth: number, options: ParseOptions, slack = 0): Block[] {
  const out: Block[] = [];
  if (depth > MAX_DEPTH) {
    const text = lines.join('\n').trim();
    return text ? [{ type: 'paragraph', children: [{ type: 'text', text }] }] : [];
  }
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const fence = openFence(line);
    if (fence) {
      const by = indentOf(line);
      const body: string[] = [];
      i += 1;
      for (; i < lines.length; i += 1) {
        const m = FENCE.exec(lines[i]);
        if (m && !m[2] && m[1][0] === fence[1][0] && m[1].length >= fence[1].length) { i += 1; break; }
        body.push(dedent(lines[i], by));
      }
      const [language = '', ...flags] = fence[2].split(/\s+/);
      out.push({ type: 'code', language: language.toLowerCase(), preview: flags.includes('preview'), text: body.join('\n') });
      continue;
    }

    const mathEndLine = mathBlockEnd(lines, i);
    if (mathEndLine >= 0) {
      const raw = lines.slice(i, mathEndLine + 1).join('\n').trim();
      out.push({ type: 'math', tex: raw.slice(2, -2).trim(), raw });
      i = mathEndLine + 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      out.push({ type: 'heading', level: heading[1].length, children: parseInline(heading[2] ?? '') });
      i += 1;
      continue;
    }
    if (RULE.test(line)) { out.push({ type: 'hr' }); i += 1; continue; }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      let fenceOpen = false;
      while (i < lines.length) {
        if (QUOTE.test(lines[i])) {
          const own = lines[i].replace(/^\s*> ?/, '');
          if (openFence(own)) fenceOpen = !fenceOpen;
          body.push(own);
          i += 1;
        } else if (lines[i].trim()) {
          // A line without `>` continues the quoted paragraph, unless something else starts there.
          const last = body[body.length - 1];
          if (fenceOpen || !last.trim() || openFence(last) || HEADING.test(last) || RULE.test(last) || last.includes('|') || last.trim().endsWith('$$') || startsBlock(lines, i)) break;
          body.push(lines[i].trimStart());
          i += 1;
        } else {
          let next = i + 1;
          while (next < lines.length && !lines[next].trim()) next += 1;
          if (!options.joinQuotes || fenceOpen || !QUOTE.test(lines[next] ?? '')) break;
          body.push('');
          i = next;
        }
      }
      out.push({ type: 'quote', children: parseBlocks(body, depth + 1, options) });
      continue;
    }

    if (ITEM.test(line)) {
      const [list, next] = parseList(lines, i, depth, options);
      out.push(list);
      i = next;
      continue;
    }

    const align = tableAlign(lines, i);
    if (align) {
      const row = (cells: string[]) => align.map((_, c) => parseInline(cells[c] ?? ''));
      const header = row(splitRow(line, options));
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i += 1) rows.push(row(splitRow(lines[i], options)));
      out.push({ type: 'table', align, header, rows });
      continue;
    }

    const by = indentOf(line);
    const text = [line.trimStart()];
    for (i += 1; i < lines.length && lines[i].trim() && !startsBlock(lines, i); i += 1) {
      text.push(' '.repeat(Math.max(0, indentOf(lines[i]) - by)) + lines[i].trimStart());
    }
    const indent = indentSteps(by - slack);
    out.push({ type: 'paragraph', children: parseInline(text.join('\n').trimEnd()), ...(indent && { indent }) });
  }
  return out;
}

function parseList(lines: string[], start: number, depth: number, options: ParseOptions): [Block, number] {
  const first = ITEM.exec(lines[start])!;
  const base = width(first[1]);
  const kind = first[2].slice(-1);
  const ordered = /\d/.test(first[2]);
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || width(m[1]) < base || width(m[1]) > base + 1 || m[2].slice(-1) !== kind || RULE.test(lines[i])) break;
    const content = base + m[2].length + Math.min(width(m[3] ?? ' '), 4);
    let text = m[4] ?? '';
    const task = /^\[([ xX])\](?:\s+(.*))?$/.exec(text);
    if (task) text = task[2] ?? '';
    const body = [text];
    let fenceOpen = openFence(text);
    for (i += 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.trim()) {
        let next = i + 1;
        while (next < lines.length && !lines[next].trim()) next += 1;
        if (next >= lines.length || indentOf(lines[next]) <= base) break;
        body.push('');
        continue;
      }
      const inside = indentOf(line) > base;
      // An unindented line continues the item's paragraph, unless something else starts there.
      if (!inside && (fenceOpen || !lines[i - 1].trim() || startsBlock(lines, i))) break;
      const own = dedent(line, Math.min(content, indentOf(line)));
      const mark = openFence(own);
      if (mark) fenceOpen = fenceOpen ? null : mark;
      body.push(own);
    }
    items.push({ checked: task ? task[1] !== ' ' : null, children: parseBlocks(body, depth + 1, options, 2) });
    // Blank lines between two items of the same list do not end it.
    let next = i;
    while (next < lines.length && !lines[next].trim()) next += 1;
    const following = ITEM.exec(lines[next] ?? '');
    if (next > i && following && Math.abs(width(following[1]) - base) <= 1 && following[2].slice(-1) === kind) i = next;
  }
  return [{ type: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items }, i];
}

/** The text a reader sees, without any markup. */
export function plainText(nodes: Inline[]): string {
  return nodes.map((n) => {
    switch (n.type) {
      case 'text': case 'code': return n.text;
      case 'br': case 'softbreak': return ' ';
      case 'math': return n.tex;
      case 'url': return n.href;
      case 'image': return n.alt;
      case 'wiki': return n.alias || n.target;
      default: return plainText(n.children);
    }
  }).join('');
}
