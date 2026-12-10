// SPDX-License-Identifier: MIT
/**
 * How a filter reads a cell's text as a number, a date, or loosely-compared
 * text: lenient number parsing (thousands commas, a currency sign, `%`,
 * full-width digits), the date forms a filter understands, and NFKC +
 * lower-case folding. Pure and DOM-free; shared by the filter's matcher, its
 * validation, and the Filter panel.
 */
const CURRENCY_SIGNS = new Set(['¥', '$', '€', '£']);

/** True when every UTF-16 unit of `text` is ASCII. */
export function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) {
      return false;
    }
  }
  return true;
}

/** True when `text` is one or more ASCII digits. */
function allDigits(text: string): boolean {
  if (text.length === 0) {
    return false;
  }
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x30 || c > 0x39) {
      return false;
    }
  }
  return true;
}

/**
 * The number a displayed text reads as, or null. Plain numbers parse as
 * `Number()` always has (`12`, `-3.5`, `1e3`); on top of that a sign, one
 * currency sign (`¥ $ € £`), thousands commas in groups of three, a trailing
 * `%` (divided by 100) and full-width digits are understood, so `¥1,200`,
 * `-$3.50`, `12%` and `１２３` all read as the numbers they show.
 */
export function parseFilterNumber(display: string): number | null {
  let text = display.trim();
  if (text === '') {
    return null;
  }
  const plain = Number(text);
  if (Number.isFinite(plain)) {
    return plain;
  }
  if (!isAscii(text)) {
    text = text.normalize('NFKC').trim();
  }
  let percent = false;
  if (text.endsWith('%')) {
    percent = true;
    text = text.slice(0, -1).trimEnd();
  }
  let sign = '';
  const takeSign = (): void => {
    if (sign === '' && (text.startsWith('-') || text.startsWith('+'))) {
      sign = text[0];
      text = text.slice(1);
    }
  };
  takeSign();
  if (text.length > 0 && CURRENCY_SIGNS.has(text[0])) {
    text = text.slice(1);
    takeSign();
  }
  const dot = text.indexOf('.');
  let whole = dot < 0 ? text : text.slice(0, dot);
  const fraction = dot < 0 ? '' : text.slice(dot + 1);
  if (whole.includes(',')) {
    const groups = whole.split(',');
    if (groups[0].length < 1 || groups[0].length > 3 || groups.slice(1).some((g) => g.length !== 3)) {
      return null;
    }
    whole = groups.join('');
  }
  if (!allDigits(whole) || (dot >= 0 && !allDigits(fraction))) {
    return null;
  }
  const n = Number(`${sign}${whole}${dot >= 0 ? `.${fraction}` : ''}`);
  if (!Number.isFinite(n)) {
    return null;
  }
  return percent ? n / 100 : n;
}

export const DAY_MS = 86_400_000;

/** Days since 1970-01-01 of a real calendar date, or null. */
function dayNumber(year: number, month: number, day: number): number | null {
  if (!Number.isInteger(year) || year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) {
    return null;
  }
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  if (back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) {
    return null; // e.g. 2025-02-30
  }
  return Math.round(ms / DAY_MS);
}

/** Read an unsigned decimal integer of `min..max` digits starting at `at`. */
function readInt(text: string, at: number, min: number, max: number): { value: number; end: number } | null {
  let end = at;
  while (end < text.length && end - at < max) {
    const c = text.charCodeAt(end);
    if (c < 0x30 || c > 0x39) {
      break;
    }
    end += 1;
  }
  if (end - at < min) {
    return null;
  }
  return { value: Number(text.slice(at, end)), end };
}

/**
 * The day (days since 1970-01-01) a displayed date reads as, or null. Reads
 * `YYYY-MM-DD`, `YYYY/MM/DD` and `YYYY年M月D日` (one- or two-digit month and
 * day, full-width digits too), optionally followed by a time after a space
 * or `T`, which is ignored. Impossible dates (2025-02-30) are not dates.
 */
export function parseFilterDate(display: string): number | null {
  let text = display.trim();
  if (text.length < 8) {
    return null;
  }
  if (!isAscii(text)) {
    text = text.normalize('NFKC');
  }
  const year = readInt(text, 0, 4, 4);
  if (!year) {
    return null;
  }
  const kanji = text[year.end] === '年';
  const sep = text[year.end];
  if (!kanji && sep !== '-' && sep !== '/') {
    return null;
  }
  const month = readInt(text, year.end + 1, 1, 2);
  if (!month || text[month.end] !== (kanji ? '月' : sep)) {
    return null;
  }
  const day = readInt(text, month.end + 1, 1, 2);
  if (!day) {
    return null;
  }
  let end = day.end;
  if (kanji) {
    if (text[end] !== '日') {
      return null;
    }
    end += 1;
  }
  if (end < text.length && text[end] !== ' ' && text[end] !== 'T') {
    return null;
  }
  return dayNumber(year.value, month.value, day.value);
}

/** Year and month (1-12) of a day number. */
export function yearMonthOf(day: number): { year: number; month: number } {
  const d = new Date(day * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

/**
 * Text folded for a loose comparison: NFKC-normalized (full-width letters and
 * digits become half-width, half-width katakana full-width) and lowercased.
 */
export function foldFilterText(text: string): string {
  return isAscii(text) ? text.toLowerCase() : text.normalize('NFKC').toLowerCase();
}
