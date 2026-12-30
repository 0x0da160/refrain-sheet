// SPDX-License-Identifier: MIT
/**
 * The columns of a line, as a font of fixed width shows them and as files with
 * fixed columns count them: a full-width character takes two, a tab goes on to
 * the next stop, and an accent takes none. A rectangle selected in a text
 * (`src/ui/source/rectangle.ts`) is the same columns of every line.
 */

/**
 * Characters two columns wide: Chinese, Japanese and Korean ones, emoji, and
 * the signs, arrows, frames, Greek and Cyrillic that Japanese fonts draw as wide.
 */
const WIDE =
  /[\u1100-\u115f\u2010-\u2027\u2030-\u205e\u2100-\u2bff\u2e80-\ua4cf\ua960-\ua97c\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u0370-\u052f§¨°±´¶×÷\u{1f000}-\u{1faff}\u{20000}-\u{3ffff}]/u;
/** Those that take no column of their own: accents, and what joins or varies an emoji. */
const NO_WIDTH = /[\p{M}\p{Emoji_Modifier}\u200b-\u200d\u2060\ufeff]/u;
const JOINER = '\u200d';

/** Whether each character takes one column, as in most logs: there is nothing to count then. */
const isPlain = (line: string): boolean => /^[ -~]*$/.test(line);

interface Cell {
  /** Where the character starts in the line, and the first column it takes. */
  readonly offset: number;
  readonly column: number;
}

/** Each character's place, and that of the line's end. What takes no column belongs to the character before it. */
function* cellsOf(line: string, tabWidth: number): Generator<Cell> {
  let column = 0;
  let before = '';
  for (let offset = 0; offset < line.length; offset += before.length) {
    const char = String.fromCodePoint(line.codePointAt(offset)!);
    const joined = offset > 0 && (before === JOINER || NO_WIDTH.test(char));
    if (!joined) {
      yield { offset, column };
      column += char === '\t' ? tabWidth - (column % tabWidth) : WIDE.test(char) ? 2 : 1;
    }
    before = char;
  }
  yield { offset: line.length, column };
}

/** The column, from 0, at which the character at `offset` starts. */
export function columnAt(line: string, offset: number, tabWidth: number): number {
  if (isPlain(line)) {
    return Math.min(offset, line.length);
  }
  let last = 0;
  for (const cell of cellsOf(line, tabWidth)) {
    if (cell.offset > offset) break;
    last = cell.column;
  }
  return last;
}

/**
 * The place between two characters nearest to `column`, the first of two that
 * are as near; null when the line ends before it. A wide character that
 * `column` cuts through is thus on the same side of it for whoever asks.
 */
export function offsetAt(line: string, column: number, tabWidth: number): number | null {
  if (isPlain(line)) {
    return column <= line.length ? column : null;
  }
  let before: Cell = { offset: 0, column: 0 };
  for (const cell of cellsOf(line, tabWidth)) {
    if (cell.column >= column) {
      return column - before.column <= cell.column - column ? before.offset : cell.offset;
    }
    before = cell;
  }
  return null;
}
