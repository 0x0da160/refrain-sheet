// SPDX-License-Identifier: MIT
/**
 * The text a Markdown document shows when it is formatted, and changes to
 * that text written back into the source. Find works on it in the formatted
 * view (見たまま): what is searched is what the reader sees, so `**bold** text`
 * is found as `bold text`, and a `*`, `#` or link address that is not shown is
 * neither found nor replaced.
 *
 * Shown text is one line for each line of a heading, paragraph, list item
 * and code block, and one for each table row, its cells separated by a tab.
 * The frontmatter's YAML comes first. The formatted editor reads the same
 * text off the page (`src/ui/markdown/formatted-find.ts`), so an offset means the
 * same place in both.
 *
 * Each piece of shown text knows which source characters it stands for, so a
 * replacement changes only those: list bullets, numbering, nesting and
 * everything else in the source stays as it was written.
 */
import {
  matchesInValue,
  replacementOf,
  type CompiledQuery,
  type ReplaceValueResult,
  type ValueMatch,
} from '../search';
import { frontmatterOf } from './frontmatter';
import type { MarkdownInline } from './index';

/**
 * Told each line of text a document shows, in order, with where that text
 * starts in the source (after its `#`, bullet, quote marks or indent), so the
 * shown text can be mapped back to the source. A horizontal rule shows no text
 * and is not told.
 */
export interface MarkdownLineSink {
  /** A line of a heading, paragraph or list item. */
  text(nodes: MarkdownInline[], at: number): void;
  /** A table cell; `first` in its row, whose line starts at `row`. `raw` is its source text, with `\|` for a pipe. */
  cell(nodes: MarkdownInline[], raw: string, at: number, first: boolean, row: number): void;
  /** A line of a code block. */
  code(text: string, at: number): void;
}

/** The parser as this module needs it: it tells `sink` each line the body `lines` shows. `starts` is where each of them starts in the source. */
type LineTracer = (lines: string[], starts: readonly number[], sink: MarkdownLineSink) => void;

/** Source characters, from `at` on. */
interface SourceSpan {
  readonly at: number;
  readonly size: number;
}

/**
 * A run of shown text that stands for one stretch of source. Its characters
 * are the source's own, one for one, unless `size` differs from the text's
 * length: then the text is a single character written another way (a line
 * break for a `<br>` tag, a pipe for `\|`).
 */
interface ShownPiece extends SourceSpan {
  /** Where the piece starts in the shown text. */
  readonly from: number;
  readonly text: string;
  /** The mark or link the piece is all the text of, markup included: it goes when the text does. */
  readonly whole?: SourceSpan;
  /** For a piece in a table cell, where a pipe has to be escaped: where its row starts, after the quote marks. */
  readonly row?: number;
}

export interface ShownMarkdown {
  readonly text: string;
  /** The source, with `\n` line endings. */
  readonly source: string;
  readonly pieces: readonly ShownPiece[];
}

/** Some shown text and what goes in its place. */
interface ShownEdit {
  readonly start: number;
  readonly end: number;
  readonly insert: string;
}

/** Builds the shown text line by line as the parser reads the source. */
class ShownTextBuilder {
  text = '';
  readonly pieces: ShownPiece[] = [];
  private started = false;

  constructor(private readonly source: string) {}

  /** Start the next line, or the next cell of a table row. */
  begin(separator: '\n' | '\t'): void {
    if (this.started) {
      this.text += separator;
    }
    this.started = true;
  }

  add(text: string, at: number, size = text.length, whole?: SourceSpan, row?: number): void {
    this.pieces.push({ from: this.text.length, text, at, size, row, ...(whole ? { whole } : {}) });
    this.text += text;
  }

  /**
   * The inline content that starts at source offset `at`. The parser takes
   * every character of it in order, so each node starts where the one before
   * it ends. `add` places a node's text, which starts `offset` characters in.
   */
  inline(
    nodes: readonly MarkdownInline[],
    charAt: (offset: number) => string | undefined,
    add: (text: string, offset: number, size: number, whole?: { offset: number; size: number }) => void,
  ): void {
    let offset = 0;
    if (nodes.length === 0) {
      add('', 0, 0);
    }
    for (const node of nodes) {
      switch (node.type) {
        case 'text':
          add(node.text, offset, node.text.length);
          offset += node.text.length;
          break;
        case 'code':
        case 'strong':
        case 'em': {
          const text = node.type === 'code' ? node.text : textOf(node.children);
          const mark = node.type === 'strong' ? 2 : 1;
          const size = text.length + 2 * mark;
          add(text, offset + mark, text.length, { offset, size });
          offset += size;
          break;
        }
        case 'link': {
          const text = textOf(node.children);
          // `[](address)` shows its address, which is then the text to find and change.
          const unnamed = charAt(offset + 1) === ']';
          const size = (unnamed ? 0 : text.length) + node.href.length + 4;
          add(text, offset + (unnamed ? 3 : 1), text.length, { offset, size });
          offset += size;
          break;
        }
        case 'htmlBreak':
          add('\n', offset, node.raw.length);
          offset += node.raw.length;
          break;
        case 'break':
          break; // a paragraph's lines come one at a time
      }
    }
  }

  textLine(nodes: readonly MarkdownInline[], at: number): void {
    this.begin('\n');
    this.inline(
      nodes,
      (offset) => this.source[at + offset],
      (text, offset, size, whole) =>
        this.add(text, at + offset, size, whole && { at: at + whole.offset, size: whole.size }),
    );
  }

  /** A table cell: its offsets count each `\|` of `raw` as the one character it stands for. */
  cell(nodes: readonly MarkdownInline[], raw: string, at: number, first: boolean, row: number): void {
    this.begin(first ? '\n' : '\t');
    const places: number[] = [];
    for (let i = 0; i < raw.length; i++) {
      places.push(at + i);
      if (raw[i] === '\\' && raw[i + 1] === '|') {
        i++;
      }
    }
    const place = (offset: number): number => places[offset] ?? at + raw.length;
    this.inline(
      nodes,
      (offset) => this.source[place(offset)],
      (text, offset, size, inner) => {
        const whole = inner && {
          at: place(inner.offset),
          size: place(inner.offset + inner.size) - place(inner.offset),
        };
        if (size !== text.length) {
          this.add(text, place(offset), size, whole, row);
          return;
        }
        // Every pipe a cell shows is an escaped one: a piece of its own, between the plain text.
        const parts = text === '' ? [''] : text.split(/(\|)/).filter((part) => part !== '');
        let done = offset;
        for (const part of parts) {
          const start = place(done);
          done += part.length;
          this.add(part, start, place(done) - start, parts.length === 1 ? whole : undefined, row);
        }
      },
    );
  }

  codeLine(text: string, at: number): void {
    this.begin('\n');
    this.add(text, at);
  }
}

/** The text of a mark's or link's children, which the parser only ever makes plain. */
function textOf(nodes: readonly MarkdownInline[]): string {
  return nodes.map((node) => ('text' in node ? node.text : '')).join('');
}

/** What `source` shows, as `trace` tells it; `shownMarkdown` in `index.ts` is this with the parser. */
export function shownTextOf(source: string, trace: LineTracer): ShownMarkdown {
  const normalized = source.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const builder = new ShownTextBuilder(normalized);
  const frontmatter = frontmatterOf(lines);
  if (frontmatter && frontmatter.yaml !== '') {
    frontmatter.yaml.split('\n').forEach((line, i) => builder.codeLine(line, starts[i + 1]));
  }
  const body = frontmatter?.end ?? 0;
  trace(lines.slice(body), starts.slice(body), {
    text: (nodes, start) => builder.textLine(nodes, start),
    cell: (nodes, raw, start, first, row) => builder.cell(nodes, raw, start, first, row),
    code: (text, start) => builder.codeLine(text, start),
  });
  return { text: builder.text, source: normalized, pieces: builder.pieces };
}

/** A part of a piece's text and what goes in its place. */
interface PieceCut {
  readonly start: number;
  readonly end: number;
  readonly insert: string;
}

/** The index of the first piece that ends after `offset`, or the last piece. */
function pieceAt(pieces: readonly ShownPiece[], offset: number): number {
  let low = 0;
  let high = pieces.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (pieces[middle].from + pieces[middle].text.length > offset) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

/**
 * Where `edit` changes the pieces: the first piece it touches takes the new
 * text, and the others lose theirs. The line breaks and cell borders between
 * them stay, so a match over two paragraphs or cells never joins them.
 */
function cutsOf(pieces: readonly ShownPiece[], edit: ShownEdit): Array<[number, PieceCut]> {
  const cuts: Array<[number, PieceCut]> = [];
  let insert = edit.insert;
  for (let i = pieceAt(pieces, edit.start); i < pieces.length && pieces[i].from < edit.end; i++) {
    const { from, text } = pieces[i];
    const start = Math.max(0, edit.start - from);
    const end = Math.min(text.length, edit.end - from);
    if (end > start) {
      cuts.push([i, { start, end, insert }]);
      insert = '';
    }
  }
  if (cuts.length === 0) {
    // Nothing to take away (an empty match, or only a line break): add the text where it is.
    let i = pieceAt(pieces, edit.start);
    while (i > 0 && pieces[i].from > edit.start) {
      i--;
    }
    const place = Math.min(Math.max(edit.start - pieces[i].from, 0), pieces[i].text.length);
    cuts.push([i, { start: place, end: place, insert }]);
  }
  return cuts;
}

/**
 * `text` as it is written in a piece's place: on one line, and in a table
 * cell with its pipes escaped and in one cell. A backslash is no escape of
 * its own there (`\\|` reads as a backslash and a pipe), so it stays as it is.
 */
function written(text: string, piece: ShownPiece): string {
  return piece.row !== undefined
    ? text.replace(/[\r\n\t]+/g, ' ').replace(/\|/g, '\\|')
    : text.replace(/[\r\n]+/g, ' ');
}

/**
 * `before`, a table row up to the end of a cell just changed, so that the row
 * still has all its cells when `after` follows. A space keeps a backslash from
 * making the delimiter an escaped pipe. An outer pipe holds a first or last
 * cell that is now empty, and a row whose only pipe was in the changed text.
 * The row starts after `quoted` characters: a `>` from there on is the text of
 * a cell, not a quote mark.
 */
function withItsCells(before: string, after: string, quoted: number): string {
  if (before.endsWith('\\') && after.startsWith('|')) {
    return `${before} `;
  }
  const rest = after.trimStart();
  if (rest === '' && /(?:^|[^\\])\|\s*$/.test(before)) {
    return `${before}|`;
  }
  const start = before.length - before.slice(quoted).trimStart().length;
  const emptyFirst = start === before.length && (rest === '' || rest.startsWith('|'));
  return emptyFirst || !(before + after).includes('|')
    ? `${before.slice(0, start)}|${before.slice(start)}`
    : before;
}

/** The source with each of `edits` (in order, not overlapping) made to the text it shows. */
function editShownMarkdown(shown: ShownMarkdown, edits: readonly ShownEdit[]): string {
  const { source, pieces } = shown;
  if (pieces.length === 0) {
    return source;
  }
  const cuts = new Map<number, PieceCut[]>();
  for (const edit of edits) {
    for (const [index, cut] of cutsOf(pieces, edit)) {
      const list = cuts.get(index);
      if (list) {
        list.push(cut);
      } else {
        cuts.set(index, [cut]);
      }
    }
  }
  let out = '';
  // The line being written, which joins `out` once it is whole.
  let line = '';
  let done = 0;
  for (const [index, pieceCuts] of cuts) {
    const piece = pieces[index];
    let text = '';
    let from = 0;
    for (const cut of pieceCuts) {
      text += sourceOf(shown, piece, from, cut.start) + written(cut.insert, piece);
      from = cut.end;
    }
    text += sourceOf(shown, piece, from, piece.text.length);
    // A mark or link with no text left would show its markup, so it goes too.
    const { at, size } = text === '' && piece.whole ? piece.whole : piece;
    line += source.slice(done, at) + text;
    done = at + size;
    const start = line.lastIndexOf('\n') + 1;
    out += line.slice(0, start);
    line = line.slice(start);
    if (piece.row !== undefined) {
      const quoted = piece.row - lineStart(source, piece.row);
      line = withItsCells(line, source.slice(done, lineEnd(source, done)), quoted);
    }
  }
  return out + line + source.slice(done);
}

/** Where the line of `source` that holds `at` starts. */
function lineStart(source: string, at: number): number {
  return at === 0 ? 0 : source.lastIndexOf('\n', at - 1) + 1;
}

/** Where the line of `source` that holds `at` ends. */
function lineEnd(source: string, at: number): number {
  const end = source.indexOf('\n', at);
  return end < 0 ? source.length : end;
}

/** The source of a piece's text from `start` to `end`. */
function sourceOf({ source }: ShownMarkdown, piece: ShownPiece, start: number, end: number): string {
  if (piece.size !== piece.text.length) {
    return end > start ? source.slice(piece.at, piece.at + piece.size) : '';
  }
  return source.slice(piece.at + start, piece.at + end);
}

/** The source with one match of the shown text replaced. */
export function replaceMatchInShownMarkdown(
  shown: ShownMarkdown,
  match: ValueMatch,
  replacement: string,
): string {
  return editShownMarkdown(shown, [{ ...match, insert: replacementOf(match, replacement) }]);
}

/** The source with every match of the text it shows replaced. Throws `PatternTooSlow` when finding them takes too long. */
export function replaceAllInShownMarkdown(
  shown: ShownMarkdown,
  query: CompiledQuery,
  replacement: string,
): ReplaceValueResult {
  const matches = matchesInValue(shown.text, query);
  const edits = matches.map((match) => ({ ...match, insert: replacementOf(match, replacement) }));
  return { value: editShownMarkdown(shown, edits), count: matches.length };
}
