// SPDX-License-Identifier: MIT
/**
 * What a formula that is being typed asks for: the function names that
 * complete a word, and the argument the caret is in.
 */
import { FUNCTION_INFOS, type FunctionInfo } from './functions';
import { MAX_FORMULA_LENGTH } from './value';

/**
 * The functions people reach for most, in the order completion offers them
 * ahead of the rest: `=SU` lists SUM and SUMIF before SUBSTITUTE.
 */
export const COMMON_FUNCTIONS: readonly string[] = [
  'SUM',
  'AVERAGE',
  'IF',
  'COUNT',
  'COUNTA',
  'MAX',
  'MIN',
  'ROUND',
  'VLOOKUP',
  'XLOOKUP',
  'SUMIF',
  'COUNTIF',
  'IFERROR',
  'AND',
  'OR',
  'TODAY',
  'DATE',
  'TEXT',
  'CONCAT',
  'LEFT',
  'RIGHT',
  'LEN',
  'INDEX',
  'MATCH',
];
const COMMON_RANK = new Map(COMMON_FUNCTIONS.map((name, rank) => [name, rank]));

/**
 * Autocomplete matches for a formula being edited: the function names whose
 * start matches the identifier word immediately before the caret. Returns an
 * empty list unless the text is a formula (`=…`) and the caret sits at the end
 * of a bare identifier word (not a cell reference, not after `(`/a digit).
 *
 * The word typed in full comes first, then the {@link COMMON_FUNCTIONS} in
 * their order, then the rest by name, and the older names of functions last.
 *
 * A `.` counts as part of the word so the dotted names (`MODE.SNGL`,
 * `STDEV.S`, `RANK.EQ`) complete from any prefix, including after the dot, and
 * so do digits (`LOG10`), although such a word also reads as a cell.
 */
export function functionCompletions(text: string, caret: number): { word: string; matches: FunctionInfo[] } {
  const empty = { word: '', matches: [] as FunctionInfo[] };
  if (!text.startsWith('=') || caret < 1 || caret > text.length) {
    return empty;
  }
  // The identifier word ending at the caret.
  let start = caret;
  while (start > 0 && /[A-Za-z0-9.]/.test(text[start - 1])) {
    start -= 1;
  }
  if (start === caret || /[0-9]/.test(text[start])) {
    return empty; // no word before the caret, or a number
  }
  // A word is only a function prefix when it is not part of a cell reference
  // (letters immediately followed by digits, e.g. A1, or preceded by a `$`
  // absolute marker).
  if (start > 0 && text[start - 1] === '$') {
    return empty;
  }
  if (caret < text.length && /[0-9(]/.test(text[caret])) {
    return empty; // already a cell ref (A1) or an opened call
  }
  const word = text.slice(start, caret);
  if (word.startsWith('.')) {
    return empty; // a bare dot is a decimal point, not a function prefix
  }
  const upper = word.toUpperCase();
  const rank = (f: FunctionInfo): number =>
    f.name === upper
      ? -1
      : (COMMON_RANK.get(f.name) ?? COMMON_FUNCTIONS.length + (f.olderNameOf === undefined ? 0 : 1));
  // FUNCTION_INFOS is sorted by name, and the sort is stable, so equal ranks stay in name order.
  const matches = FUNCTION_INFOS.filter((f) => f.name.startsWith(upper)).sort((a, b) => rank(a) - rank(b));
  return { word, matches };
}

const INFO_BY_NAME = new Map(FUNCTION_INFOS.map((info) => [info.name, info]));

/**
 * The function call the caret is typing an argument of, and which argument
 * (from 0): in `=IF(A1>0, "yes", |` it is IF's third. The innermost call
 * wins (`=ROUND(SUM(A1, |` is SUM's second); a bracket that is not a call
 * (`=SUM((A1+|`) belongs to the call around it. Null outside any call, inside
 * a string or a quoted sheet name, or for a name that is not a function.
 *
 * A plain scan of the text before the caret, so it works on a formula that is
 * half typed and would not parse yet. Bounded by the formula's length.
 */
export function callAtCaret(text: string, caret: number): { info: FunctionInfo; argIndex: number } | null {
  if (!text.startsWith('=') || caret < 1 || caret > text.length || caret > MAX_FORMULA_LENGTH) {
    return null;
  }
  const open: Array<{ info: FunctionInfo | null; argIndex: number }> = [];
  for (let i = 1; i < caret; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = closingQuote(text, i, caret);
      if (i >= caret) {
        return null; // the caret is inside the string or the sheet name
      }
    } else if (ch === '(') {
      let start = i;
      while (start > 1 && /[A-Za-z0-9._]/.test(text[start - 1])) {
        start -= 1;
      }
      open.push({ info: INFO_BY_NAME.get(text.slice(start, i).toUpperCase()) ?? null, argIndex: 0 });
    } else if (ch === '{') {
      open.push({ info: null, argIndex: 0 }); // a comma in an array ends no argument
    } else if (ch === ')' || ch === '}') {
      open.pop();
    } else if (ch === ',' && open.length > 0) {
      open[open.length - 1]!.argIndex += 1;
    }
  }
  for (let k = open.length - 1; k >= 0; k--) {
    const { info, argIndex } = open[k]!;
    if (info) {
      return { info, argIndex };
    }
  }
  return null;
}

/** The index of the quote closing the one at `i` (a doubled quote is part of the text), or `limit` when none is before it. */
function closingQuote(text: string, i: number, limit: number): number {
  const quote = text[i];
  for (let j = i + 1; j < limit; j++) {
    if (text[j] === quote) {
      if (text[j + 1] === quote) {
        j += 1;
        continue;
      }
      return j;
    }
  }
  return limit;
}

/**
 * Where argument `argIndex` (from 0) sits in a function's signature, as the
 * `[start, end)` of its name: `col_index` for VLOOKUP's third. Past the named
 * parameters of a function that takes more (`…`), the arguments repeat its
 * last group: the parameters numbered 1 (`range1, criterion1`), else the
 * optional ones at the end (`[sort_index], [sort_order]`), else the last
 * one (`value`). Null for a function without parameters, or past the last
 * argument of one that takes no more.
 */
export function signatureParameter(
  signature: string,
  argIndex: number,
): { start: number; end: number } | null {
  const open = signature.indexOf('(');
  const close = signature.lastIndexOf(')');
  if (open < 0 || close <= open + 1 || argIndex < 0) {
    return null;
  }
  const params: Array<{ start: number; end: number; text: string }> = [];
  let start = open + 1;
  for (const text of signature.slice(open + 1, close).split(', ')) {
    params.push({ start, end: start + text.length, text });
    start += text.length + 2;
  }
  const more = params[params.length - 1]!.text === '…';
  const named = more ? params.slice(0, -1) : params;
  if (argIndex < named.length) {
    return named[argIndex]!;
  }
  if (!more || named.length === 0) {
    return null;
  }
  const trailing = (test: (text: string) => boolean): number => {
    let n = 0;
    while (n < named.length && test(named[named.length - 1 - n]!.text)) n++;
    return n;
  };
  const group = trailing((p) => /1\]?$/.test(p)) || trailing((p) => p.startsWith('[')) || 1;
  return named[named.length - group + ((argIndex - named.length) % group)]!;
}
