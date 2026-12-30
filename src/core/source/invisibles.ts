// SPDX-License-Identifier: MIT
/**
 * The characters of a text that show as nothing, or as a gap that does not
 * tell what makes it (View > Show Invisible Characters): tabs, full-width
 * spaces, the blanks at the end of a line, and those an editor cannot show,
 * such as a no-break or a zero-width space. The spaces between words stay
 * unmarked: marking every one hides the few that matter.
 */
import { isInvisible } from '../csv/char-check';

export type InvisibleKind = 'tab' | 'fullwidth' | 'trailing' | 'other';

/** One such character of a line, at `from` (in UTF-16 code units). Every one is a single code unit. */
export interface Invisible {
  readonly from: number;
  readonly kind: InvisibleKind;
}

const FULL_WIDTH_SPACE = '\u3000';

/** Blanks of other widths, from a web page or a word processor: they pass for a plain space. */
const OTHER_BLANKS = /[\u1680\u2000-\u200a\u205f]/;

/** The names people know these by; any other is shown by its code. */
const NAMES: Readonly<Record<string, string>> = {
  '\0': 'NUL',
  '\x1b': 'ESC',
  '\xa0': 'NBSP',
  '\xad': 'SHY',
  '\u200b': 'ZWSP',
  '\u200c': 'ZWNJ',
  '\u200d': 'ZWJ',
  '\u200e': 'LRM',
  '\u200f': 'RLM',
  '\u202f': 'NNBSP',
  '\u2060': 'WJ',
  '\ufeff': 'BOM',
};

/** A character's code, as in `U+200B`. */
export function codePointLabel(char: string): string {
  return `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** What stands in the text for a character nothing else can show: its short name, or its code. */
export function invisibleLabel(char: string): string {
  return NAMES[char] ?? codePointLabel(char);
}

/**
 * The invisible characters of `line`, or of a part of one: `atEnd` says
 * whether the line ends with it, and so whether its last blanks are trailing.
 */
export function invisiblesIn(line: string, atEnd = true): Invisible[] {
  const textEnd = atEnd ? lengthWithoutBlanks(line) : line.length;
  const found: Invisible[] = [];
  for (let i = 0; i < line.length; i += 1) {
    const kind = kindAt(line, i, textEnd);
    if (kind) {
      found.push({ from: i, kind });
    }
  }
  return found;
}

/** How long `line` is up to the blanks it ends with: spaces, tabs and full-width spaces. */
export function lengthWithoutBlanks(line: string): number {
  let end = line.length;
  while (end > 0 && isBlank(line[end - 1])) {
    end -= 1;
  }
  return end;
}

function isBlank(char: string): boolean {
  return char === ' ' || char === '\t' || char === FULL_WIDTH_SPACE;
}

function kindAt(line: string, i: number, textEnd: number): InvisibleKind | null {
  const char = line[i];
  if (char === ' ') {
    return i >= textEnd ? 'trailing' : null;
  }
  if (char === '\t') {
    return 'tab';
  }
  if (char === FULL_WIDTH_SPACE) {
    return 'fullwidth';
  }
  if (!OTHER_BLANKS.test(char) && !isInvisible(char.charCodeAt(0))) {
    return null;
  }
  return char === '\u200d' && joinsEmoji(line, i) ? null : 'other';
}

/** A joiner between two emoji makes one of them (a family, a flag): it is seen, and taking it apart would break it. */
function joinsEmoji(line: string, i: number): boolean {
  return (
    /\p{Extended_Pictographic}(\ufe0f|\p{Emoji_Modifier})?$/u.test(line.slice(Math.max(0, i - 4), i)) &&
    /^\p{Extended_Pictographic}/u.test(line.slice(i + 1, i + 3))
  );
}
