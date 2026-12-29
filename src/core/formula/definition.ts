// SPDX-License-Identifier: MIT
/**
 * What a defined name stands for, as it is shown and entered.
 *
 * In the formula of a cell `A1` is a cell of its own worksheet. In a
 * definition it would be one of whichever worksheet the name is used on, which
 * is rarely meant, so it is shown as `!A1` there, as files write it, and an
 * entered `A1` is one of the worksheet that was shown.
 */
import { quoteSheetName } from './refs';
import { refRewriter } from './rewrite';
import { tokenize } from './tokenizer';

/** `formula` with a `!` before each reference that has no worksheet. */
export const markedDefinition: (formula: string) => string = refRewriter({}, { homePrefix: '!' });

/** Stands for the worksheet of a `!A1` while the others are given theirs. No worksheet can be called so. */
const ANY_SHEET = "'\u0001'!";

/** What was entered as `text`, with its `=`, while the worksheet called `sheet` was shown. */
export function enteredDefinition(text: string, sheet: string): string {
  let out = '';
  let at = 0;
  for (const start of loneMarks(text)) {
    out += text.slice(at, start) + ANY_SHEET;
    at = start + 1;
  }
  const marked = out + text.slice(at);
  return refRewriter({}, { homePrefix: `${quoteSheetName(sheet)}!` })(marked).replaceAll(ANY_SHEET, '');
}

/** The places of the `!`s in `text` that no worksheet stands before. */
function loneMarks(text: string): number[] {
  try {
    const tokens = tokenize(text.slice(1));
    return tokens.flatMap(({ type, start }, i) =>
      type === 'bang' && !['ident', 'sheetname'].includes(tokens[i - 1]?.type) ? [start + 1] : [],
    );
  } catch {
    return [];
  }
}
