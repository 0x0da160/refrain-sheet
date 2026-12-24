// SPDX-License-Identifier: MIT
/**
 * A hand-written, dependency-free Markdown parser for the in-workbook
 * Markdown worksheet (#433, `src/ui/markdown-sheet.ts`). It parses a scoped
 * subset — headings, paragraphs, bold/italic, inline code, fenced and
 * indented code blocks, links, unordered/ordered lists (with GFM task items, `- [ ]` and
 * `- [x]`), blockquotes, horizontal rules —
 * into a typed AST, never an HTML string. The one HTML it keeps is a `<br>`
 * tag, read as a line break (`htmlBreak`). `src/ui/markdown-render.ts`
 * renders that AST into DOM nodes via `el()`/`textContent` (see
 * `src/ui/dom.ts`), the same convention every other surface in this app
 * uses to render untrusted content, so any other HTML in the source can only
 * ever appear as literal displayed text: safety comes from
 * never building an HTML string, not from escaping one, and this module
 * does not need to escape anything itself.
 *
 * A YAML frontmatter block at the top of the source (`---` … `---`) is
 * metadata, not body text, so it is left out of the blocks; see
 * `markdown-frontmatter.ts`.
 *
 * This is deliberately not a full CommonMark/GFM implementation: no nested
 * emphasis (`**a *b* c**`), no images, no footnotes, no setext (`===`/`---`
 * underline) headings. A single newline inside a paragraph is treated as a
 * line break rather than requiring a blank line or GFM's two-trailing-spaces
 * rule, which better matches a live-preview text area where a user expects
 * the preview to track what they typed line by line. GFM-style pipe tables
 * are supported (#486) since they are common in real-world Markdown notes
 * and have an unambiguous line-oriented grammar that fits this parser's
 * design; fenced code blocks additionally get client-side syntax
 * highlighting at render time (`src/core/syntax-highlight.ts`), not here —
 * this module only ever produces plain block/inline AST nodes.
 */
import { frontmatterOf } from './markdown-frontmatter';

export type MarkdownInline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: MarkdownInline[] }
  | { type: 'em'; children: MarkdownInline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: MarkdownInline[] }
  | { type: 'break' }
  /** A `<br>` tag as typed (any case, `<br/>` or `<br />`): a line break, written back exactly as `raw`. */
  | { type: 'htmlBreak'; raw: string };

export type MarkdownTableAlign = 'left' | 'center' | 'right' | null;

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: MarkdownInline[] }
  | { type: 'paragraph'; children: MarkdownInline[] }
  | { type: 'blockquote'; children: MarkdownBlock[] }
  | {
      type: 'list';
      ordered: boolean;
      items: MarkdownInline[][];
      /**
       * Each item's checkbox, for a checklist (`- [ ] a`, `- [x] b`): true
       * ticked, false not, null an item with none. Absent when no item has one.
       */
      tasks?: Array<boolean | null>;
    }
  | { type: 'codeBlock'; text: string; lang: string | null }
  | { type: 'hr' }
  | {
      type: 'table';
      align: MarkdownTableAlign[];
      header: MarkdownInline[][];
      rows: MarkdownInline[][][];
    };

// Every pattern below reads its line in time proportional to the line's
// length, whatever the line is: two neighbouring parts never match the same
// characters, so a long run of spaces, dashes or backticks is not tried in
// every possible split (tests/core/markdown.test.ts, "hostile input").

const HEADING_RE = /^(#{1,6})(?=\s)\s*(\S.*|)$/;
/** A fence opener: up to three spaces of indent, three or more backticks or tildes, then an optional language. */
const FENCE_OPEN_RE = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))\s*(?:(\S+)\s*)?$/;
/** One line of an indented code block: four columns of indent, or a tab. */
const CODE_INDENT_RE = /^(?: {4}|\t)/;
const HR_RE = /^ {0,3}([-*_])(?: *\1){2,}\s*$/;
const BLOCKQUOTE_RE = /^ {0,3}>/;
const BLOCKQUOTE_STRIP_RE = /^ {0,3}> ?/;
const LIST_ITEM_RE = /^ {0,3}([-*+]|\d+[.)])(?=\s)\s*(\S.*|)$/;
/** A GFM task item's box at the start of a list item's text: `[ ]`, `[x]` or `[X]`, then a space or the end. */
const TASK_RE = /^\[([ xX])\](?:[ \t]+|$)/;
/** A GFM table delimiter row, e.g. `| --- | :-: | --: |` (alignment colons optional on either side). */
const TABLE_DELIMITER_ROW_RE = /^ {0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*(?:\|\s*)?$/;
const TABLE_DELIMITER_CELL_RE = /^:?-+:?$/;

/** Schemes a rendered link's `href` may use; anything else degrades to literal text. */
const SAFE_URL_SCHEME_RE = /^https?:|^mailto:/i;
const HAS_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
/** What a browser ignores in front of a URL (control characters and spaces), and any other leading whitespace. */
// eslint-disable-next-line no-control-regex -- the control characters are what it finds
const IGNORED_URL_START_RE = /^[\s\u0000-\u001f]+/;

/**
 * True for a relative/anchor path or an allow-listed scheme (never
 * `javascript:`, `data:`, etc.); an empty href is not a link. The scheme is
 * read the way a browser reads it: tabs and line breaks anywhere, and control
 * characters and spaces in front, are not part of the URL, so none of them
 * can hide a scheme.
 */
export function isSafeMarkdownUrl(href: string): boolean {
  const trimmed = href
    .replace(/[\t\n\r]/g, '')
    .replace(IGNORED_URL_START_RE, '')
    .trimEnd();
  if (trimmed === '') {
    return false;
  }
  if (!HAS_SCHEME_RE.test(trimmed)) {
    return true; // relative path or `#anchor`
  }
  return SAFE_URL_SCHEME_RE.test(trimmed);
}

/**
 * How deep quotes may nest. Real notes stay in single figures; a line of
 * thousands of `>` would otherwise exhaust the stack here and again when the
 * blocks are drawn. Deeper quote lines are shown as plain text.
 */
export const MAX_QUOTE_DEPTH = 100;

/**
 * Parse Markdown source into a block AST. Never throws; malformed input degrades to plain paragraphs.
 * A frontmatter block at the top of the source is not part of the result.
 */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  return parseBlocks(lines.slice(frontmatterOf(lines)?.end ?? 0));
}

/** One top-level block and the source lines it came from (`start` inclusive, `end` exclusive). */
export interface MarkdownBlockRange {
  block: MarkdownBlock;
  start: number;
  end: number;
}

/**
 * {@link parseMarkdown}, plus where each top-level block sits in the source
 * (line indices after splitting on `\n`), so an editor can rewrite one
 * block and leave every other line exactly as it was.
 */
export function parseMarkdownRanges(source: string): MarkdownBlockRange[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  // The body starts after any frontmatter, so the ranges are offset to count lines from the top of the source.
  const offset = frontmatterOf(lines)?.end ?? 0;
  const ranges: Array<{ start: number; end: number }> = [];
  const blocks = parseBlocks(lines.slice(offset), ranges);
  return blocks.map((block, i) => ({
    block,
    start: ranges[i].start + offset,
    end: ranges[i].end + offset,
  }));
}

/** A fenced code block opened by `match` at line `i`; `next` is the line after its closing fence. */
function readFencedCode(
  lines: string[],
  i: number,
  match: RegExpExecArray,
): { block: MarkdownBlock; next: number } {
  const fenceChar = match[1][0];
  const fenceLen = match[1].length;
  const lang = match[2] || null;
  // A fence may be indented up to three spaces, and its content loses that much indent.
  const indent = lines[i].length - lines[i].trimStart().length;
  const stripIndent = new RegExp(`^ {0,${indent}}`);
  const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`);
  const codeLines: string[] = [];
  let next = i + 1;
  while (next < lines.length && !closeRe.test(lines[next])) {
    codeLines.push(lines[next].replace(stripIndent, ''));
    next++;
  }
  if (next < lines.length) {
    next++; // consume the closing fence
  }
  return { block: { type: 'codeBlock', text: codeLines.join('\n'), lang }, next };
}

/**
 * Whether the indented line at `i` opens an indented code block, given the
 * block before it. An indented line that continues a paragraph never gets
 * here (the paragraph loop takes it). After a list it is that list's
 * continuation, so it is not code; after a quote or a table it must follow a
 * blank line.
 */
function canOpenIndentedCode(lines: string[], i: number, previous: MarkdownBlock | undefined): boolean {
  if (i === 0 || lines[i - 1].trim() === '') {
    return previous?.type !== 'list';
  }
  return previous?.type === 'heading' || previous?.type === 'hr' || previous?.type === 'codeBlock';
}

/**
 * An indented code block starting at line `i`: each of its lines loses four
 * columns of indent (a tab counts as four), blank lines inside it stay blank,
 * and it ends at its last indented line, so any blank lines after that are
 * left to the caller.
 */
function readIndentedCode(lines: string[], i: number): { block: MarkdownBlock; next: number } {
  const codeLines: string[] = [];
  let end = i;
  for (let next = i; next < lines.length; next++) {
    const line = lines[next];
    if (line.trim() === '') {
      codeLines.push('');
    } else if (CODE_INDENT_RE.test(line)) {
      codeLines.push(line.replace(CODE_INDENT_RE, ''));
      end = next + 1;
    } else {
      break;
    }
  }
  const text = codeLines.slice(0, end - i).join('\n');
  return { block: { type: 'codeBlock', text, lang: null }, next: end };
}

/** A pipe table starting at line `i` (header row + delimiter row), or null when there is none. */
function readTable(lines: string[], i: number): { block: MarkdownBlock; next: number } | null {
  const line = lines[i];
  if (!line.includes('|') || i + 1 >= lines.length || !TABLE_DELIMITER_ROW_RE.test(lines[i + 1])) {
    return null;
  }
  const delimiterCells = splitTableRow(lines[i + 1]);
  if (delimiterCells.length === 0 || !delimiterCells.every((cell) => TABLE_DELIMITER_CELL_RE.test(cell))) {
    return null;
  }
  const header = splitTableRow(line).map((cell) => parseInline(cell));
  const align = delimiterCells.map(tableCellAlign);
  let next = i + 2;
  const rows: MarkdownInline[][][] = [];
  while (next < lines.length && lines[next].trim() !== '' && lines[next].includes('|')) {
    rows.push(splitTableRow(lines[next]).map((cell) => parseInline(cell)));
    next++;
  }
  return { block: { type: 'table', align, header, rows }, next };
}

/** True when `line` continues a paragraph rather than starting another block. */
function continuesParagraph(line: string): boolean {
  return (
    line.trim() !== '' &&
    !HEADING_RE.test(line) &&
    !FENCE_OPEN_RE.test(line) &&
    !HR_RE.test(line) &&
    !BLOCKQUOTE_RE.test(line) &&
    !LIST_ITEM_RE.test(line)
  );
}

function parseBlocks(
  lines: string[],
  ranges?: Array<{ start: number; end: number }>,
  quoteDepth = 0,
): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  let start = 0;
  // Records the source lines of every block pushed since the last check.
  const mark = (): void => {
    if (ranges && ranges.length < blocks.length) {
      ranges.push({ start, end: i });
    }
  };
  while (i < lines.length) {
    mark();
    start = i;
    const line = lines[i];

    if (line.trim() === '') {
      i++;
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const fence = readFencedCode(lines, i, fenceMatch);
      blocks.push(fence.block);
      i = fence.next;
      continue;
    }

    if (CODE_INDENT_RE.test(line) && canOpenIndentedCode(lines, i, blocks[blocks.length - 1])) {
      const indented = readIndentedCode(lines, i);
      blocks.push(indented.block);
      i = indented.next;
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ type: 'heading', level, children: parseInline(headingMatch[2].trim()) });
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && BLOCKQUOTE_RE.test(lines[i])) {
        quoteLines.push(lines[i]);
        i++;
      }
      blocks.push(
        quoteDepth < MAX_QUOTE_DEPTH
          ? {
              type: 'blockquote',
              children: parseBlocks(
                quoteLines.map((quoted) => quoted.replace(BLOCKQUOTE_STRIP_RE, '')),
                undefined,
                quoteDepth + 1,
              ),
            }
          : { type: 'paragraph', children: parseInlineLines(quoteLines) },
      );
      continue;
    }

    const table = readTable(lines, i);
    if (table) {
      blocks.push(table.block);
      i = table.next;
      continue;
    }

    const firstItemMatch = LIST_ITEM_RE.exec(line);
    if (firstItemMatch) {
      const ordered = /^\d/.test(firstItemMatch[1]);
      const items: MarkdownInline[][] = [];
      const tasks: Array<boolean | null> = [];
      while (i < lines.length) {
        const itemMatch = LIST_ITEM_RE.exec(lines[i]);
        if (!itemMatch || /^\d/.test(itemMatch[1]) !== ordered) {
          break;
        }
        const task = TASK_RE.exec(itemMatch[2]);
        tasks.push(task ? task[1] !== ' ' : null);
        items.push(parseInline(task ? itemMatch[2].slice(task[0].length) : itemMatch[2]));
        i++;
      }
      blocks.push({ type: 'list', ordered, items, ...(tasks.some((box) => box !== null) ? { tasks } : {}) });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length && continuesParagraph(lines[i])) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'paragraph', children: parseInlineLines(paraLines) });
  }
  mark();
  return blocks;
}

/** Split a table row on unescaped `|`, trimming a leading/trailing delimiter and each cell's whitespace. */
function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

/** Alignment implied by a table delimiter cell's colons, e.g. `:-:` → `center`. */
function tableCellAlign(cell: string): MarkdownTableAlign {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return null;
}

function parseInlineLines(lines: string[]): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  lines.forEach((line, index) => {
    if (index > 0) {
      out.push({ type: 'break' });
    }
    out.push(...parseInline(line));
  });
  return out;
}

// Alternatives tried left-to-right; each captures its delimited content in
// one numbered group so the winning alternative is identified by which
// group is defined. Emphasis/code content excludes its own delimiter
// character so a run of `**`/`*`/`_`/`` ` `` never spans past the intended
// closing delimiter. Then a `<br>` tag, the one piece of HTML the subset
// keeps; it captures the whole tag. The last alternative is only the `[` a
// link starts with: `LinkEnds` reads the rest of it.
const INLINE_TOKEN_RE = /\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_|`([^`]+)`|(<[bB][rR]\s*\/?>)|\[/g;

/** What closes a link's text and gives its address, `](address)`; the address may hold one level of parentheses. */
const LINK_TARGET_RE = /\]\((?!\))([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/y;

/**
 * Where the links of one text end. A link's text runs from its `[` to the
 * next `]`, so every `[` before the same `]` has the same end: it is looked
 * for once, not once for each `[` in a long run of them.
 */
class LinkEnds {
  private close = -1;
  private target: { href: string; end: number } | null = null;

  constructor(private readonly text: string) {}

  /** The link whose text starts after the `[` at `open`, or null when that `[` starts none. */
  after(open: number): { text: string; href: string; end: number } | null {
    if (this.close <= open) {
      const close = this.text.indexOf(']', open + 1);
      this.close = close < 0 ? this.text.length : close;
      LINK_TARGET_RE.lastIndex = this.close;
      const match = LINK_TARGET_RE.exec(this.text);
      this.target = match ? { href: match[1], end: LINK_TARGET_RE.lastIndex } : null;
    }
    return this.target && { text: this.text.slice(open + 1, this.close), ...this.target };
  }
}

function parseInline(text: string): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  const links = new LinkEnds(text);
  // Where the text not yet given to `out` starts.
  let from = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  for (let match = INLINE_TOKEN_RE.exec(text); match; match = INLINE_TOKEN_RE.exec(text)) {
    const [whole, strongA, strongB, emA, emB, code, breakTag] = match;
    let end = match.index + whole.length;
    let token: MarkdownInline;
    if (strongA !== undefined || strongB !== undefined) {
      token = { type: 'strong', children: [{ type: 'text', text: (strongA ?? strongB)! }] };
    } else if (emA !== undefined || emB !== undefined) {
      token = { type: 'em', children: [{ type: 'text', text: (emA ?? emB)! }] };
    } else if (code !== undefined) {
      token = { type: 'code', text: code };
    } else if (breakTag !== undefined) {
      token = { type: 'htmlBreak', raw: breakTag };
    } else {
      const link = links.after(match.index);
      if (!link) {
        continue; // a plain `[`
      }
      end = link.end;
      token = isSafeMarkdownUrl(link.href)
        ? { type: 'link', href: link.href, children: [{ type: 'text', text: link.text || link.href }] }
        : { type: 'text', text: text.slice(match.index, end) };
    }
    if (match.index > from) {
      out.push({ type: 'text', text: text.slice(from, match.index) });
    }
    out.push(token);
    from = end;
    INLINE_TOKEN_RE.lastIndex = end;
  }
  if (from < text.length) {
    out.push({ type: 'text', text: text.slice(from) });
  }
  return out;
}
