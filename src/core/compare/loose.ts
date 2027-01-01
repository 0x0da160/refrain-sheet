// SPDX-License-Identifier: MIT
/**
 * Values that mean the same but are written differently. Two files that came
 * from different programs differ in many cells that nobody changed: a
 * thousands separator, a date with slashes, a full-width digit, a space at the
 * end. The comparison tells these apart from a changed value, and says which
 * kind of writing it was.
 *
 * Nothing here changes a document: a loose form is only ever compared.
 */

/**
 * How two unequal cells differ: the value, only its writing, or only zeros in
 * front of digits. A code without its zeros is another code, so that one is a
 * change too, and has its own name to be told by.
 */
export type CellDifference = 'value' | 'style' | 'zeros';

/** What about the writing differs. */
export const STYLE_REASONS = [
  'spaces',
  'invisible',
  'width',
  'case',
  'date',
  'separators',
  'fraction',
] as const;
export type StyleReason = (typeof STYLE_REASONS)[number];

const PLAIN_NUMBER = /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$|^[-+]?\d+(\.\d+)?$/;

/** Soft hyphen, zero-width characters, direction marks and the byte order mark. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/**
 * A date that begins with its year, maybe with a time. One like 12/8 is left
 * as it is: which part is the month depends on the country.
 */
const YEAR_FIRST = /^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?:[ t]([\d:.+z-]{1,40}))?$/;

/** Already in its loose form, and not a date: most cells of most files. */
const NOTHING_TO_LOOSEN = /^(?!\d{4}-)[a-z\d_-]*$/;

/** More digits than a computed fraction keeps exactly (0.1 + 0.2). */
const EXACT_DIGITS = 15;

const pad = (part: string): string => part.padStart(2, '0');

function looseNumber(text: string): string {
  const digits = text.replaceAll(',', '');
  if (!digits.includes('.')) {
    return digits;
  }
  const kept =
    digits.replace(/\D/g, '').length > EXACT_DIGITS
      ? String(Number(Number(digits).toPrecision(EXACT_DIGITS - 1)))
      : digits;
  if (!kept.includes('.') || kept.includes('e')) {
    return kept;
  }
  let end = kept.length;
  while (kept[end - 1] === '0') {
    end--;
  }
  return kept.slice(0, kept[end - 1] === '.' ? end - 1 : end);
}

/** `value` without what is only writing. Digits after a zero (a product code) stay as they are. */
export function looseText(value: string): string {
  if (NOTHING_TO_LOOSEN.test(value)) {
    return value;
  }
  const text = value.normalize('NFKC').replace(INVISIBLE, '').trim().toLowerCase();
  const date = YEAR_FIRST.exec(text);
  if (date && Number(date[2]) <= 12 && Number(date[3]) <= 31) {
    return `${date[1]}-${pad(date[2])}-${pad(date[3])}${date[4] ? ` ${date[4]}` : ''}`;
  }
  return PLAIN_NUMBER.test(text) && !/^[-+]?0\d/.test(text) ? looseNumber(text) : text;
}

/** Digits without the zeros in front of them, which a spreadsheet program drops (0012 → 12). */
export function withoutLeadingZeros(text: string): string {
  return /^0+\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text;
}

/** How `left` and `right` differ, or null when they are the same text. */
export function cellDifference(left: string, right: string): CellDifference | null {
  if (left === right) {
    return null;
  }
  const a = looseText(left);
  const b = looseText(right);
  if (a === b) {
    return 'style';
  }
  return withoutLeadingZeros(a) === withoutLeadingZeros(b) ? 'zeros' : 'value';
}

/** What about the writing of two cells differs, for a pair {@link cellDifference} calls `style`. */
export function styleReason(left: string, right: string): StyleReason {
  if (left.trim() === right.trim()) {
    return 'spaces';
  }
  const bare = (text: string): string => text.replace(INVISIBLE, '').trim();
  if (bare(left) === bare(right)) {
    return 'invisible';
  }
  const a = bare(left.normalize('NFKC'));
  const b = bare(right.normalize('NFKC'));
  if (a === b) {
    return 'width';
  }
  if (a.toLowerCase() === b.toLowerCase()) {
    return 'case';
  }
  if (YEAR_FIRST.test(a.toLowerCase()) || YEAR_FIRST.test(b.toLowerCase())) {
    return 'date';
  }
  return a.replaceAll(',', '') === b.replaceAll(',', '') ? 'separators' : 'fraction';
}

/** Whether `value` reads as a number or a date. */
export function looksNumeric(value: string): boolean {
  const text = value.trim();
  return PLAIN_NUMBER.test(text) || YEAR_FIRST.test(text);
}

/** `value` as a number, or NaN. Digits after a zero are a code, not a number. */
function amount(value: string): number {
  const text = value.trim();
  return PLAIN_NUMBER.test(text) && !/^[-+]?0\d/.test(text) ? Number(text.replaceAll(',', '')) : Number.NaN;
}

/** Whether `value` is a number to count with: not a date, nor a code such as 0123. */
export const isAmount = (value: string): boolean => !Number.isNaN(amount(value));

/** How much `right` is above `left` when both are numbers and differ, or null. */
export function numericChange(left: string, right: string): number | null {
  const change = Number((amount(right) - amount(left)).toPrecision(12));
  return Number.isFinite(change) && change !== 0 ? change : null;
}

/** `value` with each invisible character written out as its code: ⟨200B⟩. */
export function withInvisibleShown(value: string): string {
  return value.replace(
    INVISIBLE,
    (char) => `⟨${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`,
  );
}

const SPACES = ' \u3000\u00a0';

/** As {@link withInvisibleShown}, with the spaces at either end drawn too. */
export function withSpacesShown(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && SPACES.includes(value[start])) start++;
  while (end > start && SPACES.includes(value[end - 1])) end--;
  return '␣'.repeat(start) + withInvisibleShown(value.slice(start, end)) + '␣'.repeat(value.length - end);
}
