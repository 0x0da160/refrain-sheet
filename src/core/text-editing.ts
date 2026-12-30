// SPDX-License-Identifier: MIT

/**
 * Pure text-editing operations for the source editors of the Markdown, JSON,
 * YAML and plain-text worksheets (`src/ui/source/code-editor.ts`): indenting
 * and outdenting whole lines, and carrying a line's indentation onto a new
 * line. DOM-free so they are unit-testable; the UI applies each
 * {@link TextEdit} to its editor.
 */

/** One replacement of `text.slice(from, to)` by `insert`, and the selection to leave afterwards. */
export interface TextEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

/** Offset of the first character of the line containing `offset`. */
function lineStartOf(text: string, offset: number): number {
  return text.lastIndexOf('\n', offset - 1) + 1;
}

/** Offset just past the last character (before its `\n`) of the line containing `offset`. */
function lineEndOf(text: string, offset: number): number {
  const end = text.indexOf('\n', offset);
  return end === -1 ? text.length : end;
}

/**
 * The line block a selection covers. A selection that ends exactly at the
 * start of a line (a whole-line selection made by dragging or Shift+Down)
 * does not include that last, untouched line — the same rule code editors use.
 */
function selectedBlock(text: string, start: number, end: number): { from: number; to: number } {
  const from = lineStartOf(text, start);
  const lastOffset = end > start && lineStartOf(text, end) === end ? end - 1 : end;
  return { from, to: lineEndOf(text, lastOffset) };
}

/** True when the selection reaches past a line break, so Tab indents lines instead of typing. */
export function selectionSpansLines(text: string, start: number, end: number): boolean {
  return text.slice(start, end).includes('\n');
}

/** Replace the selection with `insert` (the caret lands after it). */
export function insertAtSelection(start: number, end: number, insert: string): TextEdit {
  const caret = start + insert.length;
  return { from: start, to: end, insert, selectionStart: caret, selectionEnd: caret };
}

/** Prefix every line the selection covers with `unit`, keeping the same lines selected. */
export function indentLines(text: string, start: number, end: number, unit: string): TextEdit {
  const block = selectedBlock(text, start, end);
  const lines = text.slice(block.from, block.to).split('\n');
  const insert = lines.map((line) => unit + line).join('\n');
  return {
    from: block.from,
    to: block.to,
    insert,
    selectionStart: start + unit.length,
    selectionEnd: end + unit.length * lines.length,
  };
}

/** How many leading characters one outdent step, `width` columns, removes from `line`. */
function outdentWidth(line: string, width: number): number {
  if (line.startsWith('\t')) {
    return 1;
  }
  let n = 0;
  while (n < width && line[n] === ' ') {
    n += 1;
  }
  return n;
}

/**
 * Remove one indent step (a tab, or up to `width` spaces) from the start of
 * every line the selection covers. Returns null when no line is
 * indented, so the caller can leave the text (and its undo history) alone.
 */
export function outdentLines(text: string, start: number, end: number, width: number): TextEdit | null {
  const block = selectedBlock(text, start, end);
  const lines = text.slice(block.from, block.to).split('\n');
  const widths = lines.map((line) => outdentWidth(line, width));
  if (widths.every((w) => w === 0)) {
    return null;
  }
  const insert = lines.map((line, i) => line.slice(widths[i])).join('\n');
  // Map an offset in the old block to the new one: every line before it
  // loses its whole width, and its own line loses at most up to the offset.
  const mapOffset = (offset: number): number => {
    let lineFrom = block.from;
    let removed = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const lineTo = lineFrom + lines[i].length;
      if (offset <= lineTo) {
        return offset - removed - Math.min(widths[i], offset - lineFrom);
      }
      removed += widths[i];
      lineFrom = lineTo + 1;
    }
    return offset - removed;
  };
  return {
    from: block.from,
    to: block.to,
    insert,
    selectionStart: mapOffset(start),
    selectionEnd: mapOffset(end),
  };
}

/**
 * How many characters Backspace takes back at once behind `before`, the line's
 * text before the caret: a whole indent step of the spaces it starts with, up
 * to `width`. 0 where anything else is before the caret.
 */
export function indentStepBefore(before: string, width: number): number {
  return /^ +$/.test(before) ? before.length % width || width : 0;
}

/**
 * A line break that keeps the current line's leading whitespace, or null when
 * the line is not indented (the browser's own Enter is then used unchanged).
 */
export function newlineKeepingIndent(text: string, start: number, end: number): TextEdit | null {
  const lineStart = lineStartOf(text, start);
  const indent = /^[ \t]*/.exec(text.slice(lineStart, start))?.[0] ?? '';
  if (indent === '') {
    return null;
  }
  return insertAtSelection(start, end, `\n${indent}`);
}

/** The text of a YAML line before its comment (a `#` at the start or after a space), quotes aside. */
function yamlCode(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quote) {
      if (char === quote) {
        quote = null;
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Enter in a JSON or YAML worksheet: a line break whose indentation is where
 * the next line's text most likely goes, so the structure needs no spaces
 * typed by hand.
 *
 * - JSON: after `{` or `[`, one `unit` deeper; between `{` and `}` (or `[`
 *   and `]`), the closing bracket moves to its own line under the opening
 *   one, and the caret goes on the deeper line between them.
 * - YAML: after a key with no value yet (`key:`) or a block scalar header
 *   (`key: |`), one `unit` deeper than the key; inside a list item that holds
 *   a key (`- name: x`), at the key's column, so the next key stays in the
 *   same item.
 * - Otherwise the current line's indentation is kept, as in other worksheets.
 *
 * Null when the result would be a plain line break (no indentation at all):
 * the browser's own Enter is then used unchanged.
 */
export function newlineForData(
  language: 'json' | 'yaml',
  text: string,
  start: number,
  end: number,
  unit: string,
): TextEdit | null {
  const lineStart = lineStartOf(text, start);
  const before = text.slice(lineStart, start);
  const after = text.slice(end, lineEndOf(text, end));
  const indent = /^[ \t]*/.exec(before)?.[0] ?? '';
  if (language === 'json') {
    const last = before.trimEnd().slice(-1);
    if (last === '{' || last === '[') {
      const inner = `\n${indent}${unit}`;
      const closer = after.trimStart()[0];
      if ((last === '{' && closer === '}') || (last === '[' && closer === ']')) {
        // Drop the spaces between the caret and the closer: they would trail the inner line.
        const closerAt = end + (after.length - after.trimStart().length);
        const insert = `${inner}\n${indent}`;
        const caret = start + inner.length;
        return { from: start, to: closerAt, insert, selectionStart: caret, selectionEnd: caret };
      }
      return insertAtSelection(start, end, inner);
    }
    return indent === '' ? null : insertAtSelection(start, end, `\n${indent}`);
  }
  const code = yamlCode(before).trimEnd();
  // Where the line's content starts, past any sequence indicators (`- `, `- - `).
  const content = /^[ \t]*(?:-[ \t]+)*/.exec(before)?.[0].length ?? indent.length;
  if (/:$/.test(code) || /:[ \t]+[|>][-+0-9]*$/.test(code)) {
    return insertAtSelection(start, end, `\n${' '.repeat(content)}${unit}`);
  }
  // A list item that is a block scalar (`- |`): its text goes one step past the `-`.
  if (/^[ \t]*-[ \t]+[|>][-+0-9]*$/.test(code)) {
    return insertAtSelection(start, end, `\n${indent}${unit}`);
  }
  // Inside a list item that holds a key, the next line lines up with that key.
  const holdsKey = content > indent.length && /^[^#]*?:(?:[ \t]|$)/.test(before.slice(content));
  const column = holdsKey ? ' '.repeat(content) : indent;
  return column === '' ? null : insertAtSelection(start, end, `\n${column}`);
}

/** The caret's 1-based line and column (in UTF-16 code units), plus the text's line and character counts. */
export interface CaretPosition {
  readonly line: number;
  readonly col: number;
  readonly lines: number;
  readonly chars: number;
}
