/** Source code → tokens. Joining every token gives back the exact text. */
export type Token = [type: string, text: string];

interface Language { keywords: Set<string>; rules: [string, RegExp][]; calls?: boolean }

const words = (list: string) => new Set(list.split(' '));
const NUMBER: [string, RegExp] = ['number', /(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/y];
const QUOTED: [string, RegExp] = ['string', /"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?/y];
const WORD: [string, RegExp] = ['word', /[\p{L}_$][\p{L}\p{N}_$]*/yu];
const SLASHES: [string, RegExp] = ['comment', /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y];

const LANGUAGES: Record<string, Language> = {
  python: {
    calls: true,
    keywords: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None'),
    rules: [
      ['comment', /#[^\n]*/y],
      ['string', /[rRbBuUfF]{0,2}(?:"""(?:\\[\s\S]|[^\\])*?(?:"""|$)|'''(?:\\[\s\S]|[^\\])*?(?:'''|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?)/y],
      ['name', /@[\w.]+/y], NUMBER, WORD,
    ],
  },
  javascript: {
    calls: true,
    keywords: words('as async await break case catch class const continue default delete do else enum export extends finally for from function if implements import in instanceof interface let new of return static super switch this throw try type typeof var void while yield true false null undefined'),
    rules: [SLASHES, ['string', /`(?:\\[\s\S]|[^`\\])*`?/y], QUOTED, NUMBER, WORD],
  },
  c: {
    calls: true,
    keywords: words('auto bool break case char class const constexpr continue default delete do double else enum extends extern false final float fn for func go if implements import include inline int interface let long match mut namespace new nil null nullptr operator override package private protected public pub return short signed sizeof static std string struct switch template this throw throws trait true try typedef typename union unsigned use using var virtual void while'),
    rules: [SLASHES, ['keyword', /#\s*\w+/y], QUOTED, NUMBER, WORD],
  },
  bash: {
    keywords: words('if then else elif fi for while until do done case esac in function return export local readonly set unset source echo cd exit sudo'),
    rules: [['comment', /(?<![^\s;])#[^\n]*/y], ['string', /"(?:\\[\s\S]|[^"\\])*"?|'[^']*'?/y], ['name', /\$(?:\{[^}\n]*\}|\w+)|(?<=\s)--?[\w-]+/y], ['word', /[\w./-]+/y]],
  },
  sql: {
    keywords: words('select from where and or not in is null as join left right inner outer on group by order having limit offset insert into values update set delete create table alter drop index primary key foreign references distinct union all case when then else end with asc desc'),
    rules: [['comment', /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y], QUOTED, NUMBER, WORD],
  },
  json: { keywords: words('true false null'), rules: [['name', /"(?:\\.|[^"\\\n])*"(?=\s*:)/y], QUOTED, NUMBER, WORD] },
  yaml: {
    keywords: words('true false null yes no'),
    rules: [['comment', /(?<![^\s])#[^\n]*/y], ['name', /(?<=^[ \t]*(?:- +)*)[\w.-]+(?=:(?:\s|$))/my], QUOTED, NUMBER, WORD],
  },
  html: {
    keywords: new Set(),
    rules: [['comment', /<!--[\s\S]*?(?:-->|$)/y], ['keyword', /<\/?[a-zA-Z][\w:-]*|\/?>/y], ['name', /[\w:-]+(?==)/y], ['string', /"[^"]*"|'[^'\n]*'/y]],
  },
  css: {
    keywords: new Set(),
    rules: [['comment', /\/\*[\s\S]*?(?:\*\/|$)/y], ['keyword', /@[\w-]+/y], ['name', /[\w-]+(?=\s*:)/y], QUOTED, ['number', /#[\da-fA-F]{3,8}\b|\d+(?:\.\d+)?[a-z%]*/y], ['word', /[\w-]+/y]],
  },
  tex: { keywords: new Set(), rules: [['keyword', /\\(?:[a-zA-Z@]+\*?|[\s\S])/y], ['comment', /%[^\n]*/y], ['string', /\$[^$\n]+\$/y]] },
};

/** Fence name → [display name, grammar]. */
const NAMES: Record<string, [string, string]> = {
  py: ['Python', 'python'], python: ['Python', 'python'],
  js: ['JavaScript', 'javascript'], javascript: ['JavaScript', 'javascript'], jsx: ['JSX', 'javascript'],
  ts: ['TypeScript', 'javascript'], typescript: ['TypeScript', 'javascript'], tsx: ['TSX', 'javascript'],
  c: ['C', 'c'], cpp: ['C++', 'c'], 'c++': ['C++', 'c'], java: ['Java', 'c'], go: ['Go', 'c'], rust: ['Rust', 'c'], swift: ['Swift', 'c'], kotlin: ['Kotlin', 'c'],
  sh: ['Shell', 'bash'], bash: ['Bash', 'bash'], shell: ['Shell', 'bash'], zsh: ['Zsh', 'bash'],
  sql: ['SQL', 'sql'], json: ['JSON', 'json'], yaml: ['YAML', 'yaml'], yml: ['YAML', 'yaml'],
  html: ['HTML', 'html'], xml: ['XML', 'html'], svg: ['SVG', 'html'], css: ['CSS', 'css'], tex: ['TeX', 'tex'], latex: ['LaTeX', 'tex'],
};
const nameOf = (fence: string) => (Object.hasOwn(NAMES, fence) ? NAMES[fence] : undefined);

export const languageLabel = (fence: string): string => nameOf(fence)?.[0] ?? fence;

export function tokenize(source: string, fence: string): Token[] {
  const language = LANGUAGES[nameOf(fence)?.[1] ?? ''];
  if (!language) return source ? [['', source]] : [];
  const out: Token[] = [];
  let plain = '';
  const push = (type: string, text: string) => {
    if (!type) { plain += text; return; }
    if (plain) out.push(['', plain]);
    plain = '';
    out.push([type, text]);
  };
  for (let at = 0; at < source.length;) {
    let type = '';
    let text = source[at];
    for (const [rule, pattern] of language.rules) {
      pattern.lastIndex = at;
      const m = pattern.exec(source);
      if (m?.[0]) { type = rule; text = m[0]; break; }
    }
    at += text.length;
    if (type !== 'word') push(type, text);
    else if (language.keywords.has(fence === 'sql' ? text.toLowerCase() : text)) push('keyword', text);
    else push(language.calls && source[at] === '(' ? 'name' : '', text);
  }
  if (plain) out.push(['', plain]);
  return out;
}

/** Tokens grouped by line; every line but the last keeps its line break. */
export function tokenLines(source: string, fence: string): Token[][] {
  const lines: Token[][] = [[]];
  for (const [type, text] of tokenize(source, fence)) {
    for (const part of text.split(/(?<=\n)/)) {
      lines[lines.length - 1].push([type, part]);
      if (part.endsWith('\n')) lines.push([]);
    }
  }
  return lines;
}
