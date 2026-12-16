import katex from "katex";
import "katex/dist/katex.min.css";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatWikiLink(rawInner: string): string {
  // Supports Nexus [[concept.foo_bar]] / [[doc.foo_bar]] and Obsidian [[Target|Alias]]
  if (rawInner.includes("|")) {
    const alias = rawInner.split("|")[1].trim();
    return `<span class="inline-block px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-800 text-[0.9em] font-medium">${escapeHtml(alias)}</span>`;
  }
  const cleaned = rawInner
    .replace(/^(concept|doc)\./, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return `<span class="inline-block px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-800 text-[0.9em] font-medium">${escapeHtml(cleaned)}</span>`;
}

function countPrecedingBackslashes(text: string, idx: number): number {
  let count = 0;
  for (let j = idx - 1; j >= 0 && text[j] === "\\"; j -= 1) {
    count += 1;
  }
  return count;
}

function replaceInlineMath(text: string, onMath: (expr: string) => string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "$" && countPrecedingBackslashes(text, i) % 2 === 0) {
      const next = text[i + 1];
      if (next === "$") {
        let matchedBlock = false;
        for (let j = i + 2; j < text.length - 1; j += 1) {
          if (text[j] === "\n") {
            break;
          }
          if (
            text[j] === "$" &&
            text[j + 1] === "$" &&
            countPrecedingBackslashes(text, j) % 2 === 0
          ) {
            const expr = text.slice(i + 2, j).trim();
            if (expr) {
              out += onMath(expr);
              i = j + 1;
              matchedBlock = true;
            }
            break;
          }
        }
        if (!matchedBlock) {
          out += "$$";
          i += 1;
        }
        continue;
      }
      if (next === undefined || next === "\n" || next === " " || next === "\t") {
        out += "$";
        continue;
      }

      let matched = false;
      for (let j = i + 1; j < text.length; j += 1) {
        if (text[j] === "\n") {
          break;
        }
        if (text[j] === "$" && countPrecedingBackslashes(text, j) % 2 === 0) {
          if (text[j - 1] !== " " && text[j - 1] !== "\t") {
            const expr = text.slice(i + 1, j).trim();
            if (expr) {
              out += onMath(expr);
              i = j;
              matched = true;
            }
          }
          break;
        }
      }

      if (!matched) {
        out += "$";
      }
      continue;
    }

    out += text[i];
  }
  return out;
}

/** Inline Mentorion Markdown (KaTeX `$...$`, code, emphasis, links, wikilinks) for one line of text. */
// A fill-in blank (`___`) inside math is invalid LaTeX (`_` is a subscript, and not allowed in \text{}),
// so KaTeX would show the raw source in red. Draw it as an underlined gap instead.
const MATH_BLANK = "\\underline{\\hspace{2.5em}}";
export function mathBlanks(expr: string): string {
  return expr
    .replace(/\\(?:text|textrm|mathrm|textit)\{\s*_{3,}\s*\}/g, MATH_BLANK)
    .replace(/_{3,}/g, MATH_BLANK);
}

export function renderInlineMarkdown(text: string): string {
  const placeholders: string[] = [];

  let working = text.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = placeholders.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `@@PH_${idx}@@`;
  });

  working = replaceInlineMath(working, (expr) => {
    const rendered = katex.renderToString(mathBlanks(expr), {
      displayMode: false,
      throwOnError: false,
    });
    const idx = placeholders.push(rendered) - 1;
    return `@@PH_${idx}@@`;
  });

  working = working.replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) => {
    const idx = placeholders.push(formatWikiLink(inner)) - 1;
    return `@@PH_${idx}@@`;
  });

  let html = escapeHtml(working)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
      '<a href="$2" target="_blank" rel="noreferrer" class="underline text-zinc-900">$1</a>',
    )
    .replace(/\\\$/g, "$");

  html = html.replace(/@@PH_(\d+)@@/g, (_m, i) => placeholders[Number(i)] ?? "");
  return html;
}

function hasClosingInlineMathDollar(text: string, openIdx: number): boolean {
  for (let k = openIdx + 1; k < text.length; k += 1) {
    if (text[k] === "$" && countPrecedingBackslashes(text, k) % 2 === 0) {
      const prev = text[k - 1];
      return prev !== " " && prev !== "\t";
    }
  }
  return false;
}

/**
 * Splits a GFM Markdown table row into trimmed cells without splitting on
 * pipes inside inline LaTeX ($...$), inline code (`...`), [[wikilinks]], or
 * GFM escaped pipes (\|).
 */
export function parseTableCells(rowLine: string): string[] {
  let s = rowLine.trim();
  if (s.startsWith("|")) {
    s = s.slice(1);
  }
  if (s.endsWith("|") && countPrecedingBackslashes(s, s.length - 1) % 2 === 0) {
    s = s.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  let inCode = false;
  let inMath = false;
  let inWiki = false;

  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    const next = s[i + 1];

    if (ch === "\\" && next === "|" && countPrecedingBackslashes(s, i) % 2 === 0) {
      current += "|";
      i += 1;
      continue;
    }

    if (!inMath && !inWiki && ch === "`") {
      if (inCode) {
        inCode = false;
      } else if (s.indexOf("`", i + 1) !== -1) {
        inCode = true;
      }
      current += ch;
      continue;
    }

    if (!inCode && !inMath) {
      if (!inWiki && ch === "[" && next === "[" && s.indexOf("]]", i + 2) !== -1) {
        inWiki = true;
        current += "[[";
        i += 1;
        continue;
      }
      if (inWiki && ch === "]" && next === "]") {
        inWiki = false;
        current += "]]";
        i += 1;
        continue;
      }
    }

    if (!inCode && !inWiki && ch === "$" && countPrecedingBackslashes(s, i) % 2 === 0) {
      if (inMath) {
        inMath = false;
      } else if (
        next !== undefined &&
        next !== "$" &&
        next !== " " &&
        next !== "\t" &&
        hasClosingInlineMathDollar(s, i)
      ) {
        inMath = true;
      }
      current += ch;
      continue;
    }

    if (ch === "|" && !inCode && !inMath && !inWiki) {
      cells.push(current.trim());
      current = "";
      continue;
    }

    current += ch;
  }

  cells.push(current.trim());
  return cells;
}

/**
 * Unified Mentorion Markdown + KaTeX + [[wikilink]] renderer shared by Library
 * Reading Mode and the Calendar Revision Card so both views render identically.
 */
export function renderMentorionMarkdown(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let inMath = false;
  let mathLines: string[] = [];
  let headingNumbered = false;

  type ListFrame = {
    type: "ul" | "ol";
    indent: number;
    olDepth: number;
    hasOpenLi: boolean;
  };
  const listStack: ListFrame[] = [];

  const closeTopList = () => {
    const frame = listStack.pop();
    if (!frame) return;
    if (frame.hasOpenLi) {
      out.push("</li>");
    }
    out.push(`</${frame.type}>`);
  };

  const closeAllLists = () => {
    while (listStack.length > 0) {
      closeTopList();
    }
  };

  const openListItem = (
    type: "ul" | "ol",
    rawIndent: number,
    itemHtml: string,
    startNum = 1,
  ) => {
    while (listStack.length > 0 && listStack[listStack.length - 1].indent > rawIndent) {
      closeTopList();
    }
    if (
      listStack.length > 0 &&
      listStack[listStack.length - 1].indent === rawIndent &&
      listStack[listStack.length - 1].type !== type
    ) {
      closeTopList();
    }

    if (listStack.length === 0 || listStack[listStack.length - 1].indent < rawIndent) {
      const parentOlCount = listStack.filter((f) => f.type === "ol").length;
      if (type === "ol") {
        const olDepth = parentOlCount + (headingNumbered ? 1 : 0);
        const styleType = olDepth % 2 === 1 ? "lower-alpha" : "decimal";
        const startAttr = startNum !== 1 ? ` start="${startNum}"` : "";
        out.push(`<ol style="list-style-type:${styleType}"${startAttr}>`);
        listStack.push({ type: "ol", indent: rawIndent, olDepth, hasOpenLi: false });
      } else {
        const ulDepth = listStack.length;
        const styleAttr =
          ulDepth === 1
            ? ' style="list-style-type:circle"'
            : ulDepth >= 2
              ? ' style="list-style-type:square"'
              : "";
        out.push(`<ul${styleAttr}>`);
        listStack.push({ type: "ul", indent: rawIndent, olDepth: parentOlCount, hasOpenLi: false });
      }
    } else if (listStack[listStack.length - 1].hasOpenLi) {
      out.push("</li>");
      listStack[listStack.length - 1].hasOpenLi = false;
    }

    out.push(`<li>${itemHtml}`);
    listStack[listStack.length - 1].hasOpenLi = true;
  };

  const isTableSeparator = (rowLine: string): boolean => {
    const trimmedRow = rowLine.trim();
    if (!trimmedRow.includes("|")) return false;
    const cells = parseTableCells(trimmedRow);
    return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      closeAllLists();
      if (inCode) {
        out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
      closeAllLists();
      const expr = trimmed.slice(2, -2).trim();
      out.push(
        `<div class="my-4 overflow-x-auto">${katex.renderToString(mathBlanks(expr), { displayMode: true, throwOnError: false })}</div>`,
      );
      continue;
    }
    if (trimmed === "$$") {
      closeAllLists();
      if (inMath) {
        out.push(
          `<div class="my-4 overflow-x-auto">${katex.renderToString(mathBlanks(mathLines.join("\n")), { displayMode: true, throwOnError: false })}</div>`,
        );
        mathLines = [];
        inMath = false;
      } else {
        inMath = true;
      }
      continue;
    }
    if (inMath) {
      mathLines.push(line);
      continue;
    }

    if (!trimmed) {
      closeAllLists();
      continue;
    }

    // GFM Pipe Table (header row + separator row + body rows) wrapped in Lark-style scroll window
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      closeAllLists();
      const headers = parseTableCells(trimmed);
      const sepCells = parseTableCells(lines[i + 1]);
      const aligns = sepCells.map((c) => {
        if (c.startsWith(":") && c.endsWith(":")) return "center";
        if (c.endsWith(":")) return "right";
        return "left";
      });
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const r = lines[i].trim();
        if (!r || !r.includes("|")) {
          i -= 1;
          break;
        }
        bodyRows.push(parseTableCells(r));
        i += 1;
      }
      const theadHtml =
        "<thead><tr>" +
        headers
          .map(
            (h, idx) =>
              `<th style="text-align:${aligns[idx] || "left"}">${renderInlineMarkdown(h)}</th>`,
          )
          .join("") +
        "</tr></thead>";
      const tbodyHtml =
        "<tbody>" +
        bodyRows
          .map(
            (row) =>
              "<tr>" +
              headers
                .map(
                  (_h, idx) =>
                    `<td style="text-align:${aligns[idx] || "left"}">${renderInlineMarkdown(row[idx] ?? "")}</td>`,
                )
                .join("") +
              "</tr>",
          )
          .join("") +
        "</tbody>";
      out.push(`<div class="md-table-wrap"><table>${theadHtml}${tbodyHtml}</table></div>`);
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeAllLists();
      headingNumbered = /^\d+[.)、]\s*/.test(hMatch[2].trim());
      const level = hMatch[1].length;
      out.push(`<h${level}>${renderInlineMarkdown(hMatch[2])}</h${level}>`);
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed)) {
      closeAllLists();
      headingNumbered = false;
      out.push("<hr />");
      continue;
    }

    if (trimmed.startsWith("> ")) {
      closeAllLists();
      out.push(`<blockquote>${renderInlineMarkdown(trimmed.slice(2))}</blockquote>`);
      continue;
    }

    const ulMatch = line.match(/^(\s*)[-*+]\s+(.+)$/);
    if (ulMatch) {
      openListItem("ul", ulMatch[1].length, renderInlineMarkdown(ulMatch[2]));
      continue;
    }

    const olMatch = line.match(/^(\s*)(\d+)\.\s+(.+)$/);
    if (olMatch) {
      openListItem("ol", olMatch[1].length, renderInlineMarkdown(olMatch[3]), Number(olMatch[2]));
      continue;
    }

    // Indented continuation line inside an active list item (e.g., FAQ answer line under "1. Question")
    if (listStack.length > 0 && /^\s{2,}/.test(line) && listStack[listStack.length - 1].hasOpenLi) {
      out.push(`<div class="mt-1.5 font-normal text-zinc-600">${renderInlineMarkdown(trimmed)}</div>`);
      continue;
    }

    closeAllLists();
    out.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
  }

  closeAllLists();
  if (inCode && codeLines.length > 0) {
    out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  if (inMath && mathLines.length > 0) {
    out.push(
      `<div class="my-4 overflow-x-auto">${katex.renderToString(mathBlanks(mathLines.join("\n")), { displayMode: true, throwOnError: false })}</div>`,
    );
  }
  return out.join("\n");
}
