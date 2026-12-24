// SPDX-License-Identifier: MIT
/**
 * Reads a number format code (`#,##0;[Red]-#,##0`, `[$-411]ggge"年"m"月"`)
 * into sections, ready to be drawn by `format-draw.ts`.
 *
 * Up to four sections stand between `;`s: for numbers above 0, below 0 and
 * for 0, and for text. A section may start with a color (`[Red]`), a
 * condition (`[>=1000]`) and a language (`[$-411]`), and is one of
 *
 * - a number: `0`, `#` and `?` are digits, `,` between them groups
 *   thousands and after them divides by 1,000, `%` multiplies by 100, and
 *   `E+00` makes it scientific;
 * - a fraction: `# ?/?`, `# ??/16`;
 * - a date, a time or a duration: `yyyy`, `mmm`, `dddd`, `aaa`, `ggge`,
 *   `h:mm:ss.00 AM/PM`, `[h]:mm`;
 * - `General`, `@` (the text of the cell), or only text.
 *
 * Text stands between quotes or after `\`; characters that mean nothing in
 * a code, such as `-`, `(` or `円`, are text as they are. `_x` leaves a gap,
 * `*x` fills the cell with x.
 *
 * What it does not read (a calendar other than the Gregorian and the
 * Japanese one, letters that are no code) makes the whole code null, so that
 * a caller can say so instead of drawing something else.
 */
import { INDEXED_COLORS } from '../indexed-colors';
import { type DigitStyle, languageOfId } from './format-names';

/** Longest code read or written, in UTF-16 code units: what spreadsheet files allow. */
export const MAX_FORMAT_CODE_LENGTH = 255;

/** One piece of a section, in the order it is drawn. */
export type CodePart =
  | { kind: 'text'; text: string }
  /** `*x`: x repeated until the cell is full. */
  | { kind: 'fill'; text: string }
  /** A date or time field in lower case; minutes are `n`, durations `[h]`, fractions of a second `.00`. */
  | { kind: 'date'; field: string }
  | { kind: 'digit'; place: '0' | '#' | '?' }
  | { kind: 'general' }
  /** `@`: the cell's text. */
  | { kind: 'value' };

/** A number's digits: the parts up to the decimal point, those after it, and after the exponent. */
export interface NumberParts {
  whole: CodePart[];
  /** Null without a decimal point. */
  decimals: CodePart[] | null;
  /** The digits of `E+00`, whether a plus sign shows, and what follows. */
  exponent: { letter: string; plus: boolean; parts: CodePart[] } | null;
  /** Groups the whole part by thousands. */
  grouped: boolean;
  /** The power of ten the value is multiplied by: 2 for each `%`, −3 for each `,` after the digits. */
  scale: number;
}

export interface FractionParts {
  /** Everything before the numerator; without digits the fraction holds the whole value (`?/?`). */
  before: CodePart[];
  numerator: CodePart[];
  /** The line between the two, with the spaces around it. */
  line: string;
  /** The digits of the denominator, or the number it always is (`?/16`). */
  denominator: CodePart[] | number;
  after: CodePart[];
}

type SectionContent =
  | { kind: 'number'; number: NumberParts }
  | { kind: 'fraction'; fraction: FractionParts }
  /** `general`: draws the value as a cell without a format does. `text`: `@`, or only text. */
  | { kind: 'date' | 'general' | 'text'; parts: CodePart[] };

export interface Condition {
  op: '<' | '<=' | '>' | '>=' | '=' | '<>';
  limit: number;
}

export type CodeSection = SectionContent & {
  /** `#rrggbb`, `''` for the usual color of text (black), or null when it says nothing. */
  color: string | null;
  condition: Condition | null;
  /** The language of months and weekdays (`de`, `pt-BR`), or null for the usual one. */
  language: string | null;
  digits: DigitStyle;
  /** The first year of an era is 元年. */
  gannen: boolean;
};

export interface FormatCode {
  /** The sections for numbers: one to three, or none when the code is only for text (`@`). */
  numbers: CodeSection[];
  text: CodeSection | null;
}

// ----- Splitting -----

/** What a section starts with, between brackets. */
type SectionHead = Pick<CodeSection, 'color' | 'condition' | 'language' | 'digits' | 'gannen'>;

/** Text, a duration field, or characters of the code itself. */
type RawPart = CodePart | { kind: 'code'; text: string };

interface RawSection {
  head: SectionHead;
  parts: RawPart[];
}

const emptySection = (): RawSection => ({
  head: { color: null, condition: null, language: null, digits: 0, gannen: false },
  parts: [],
});

const GENERAL = /^(?:General|G\/標準|G\/通用格式)/i;
const COLORS: Readonly<Record<string, string>> = {
  black: '',
  blue: '#0000ff',
  cyan: '#00ffff',
  green: '#00ff00',
  magenta: '#ff00ff',
  red: '#ff0000',
  white: '#ffffff',
  yellow: '#ffff00',
};
/** The names Japanese spreadsheets show for the colors. */
const JAPANESE_COLORS: Readonly<Record<string, string>> = {
  黒: 'Black',
  青: 'Blue',
  水: 'Cyan',
  緑: 'Green',
  紫: 'Magenta',
  赤: 'Red',
  白: 'White',
  黄: 'Yellow',
};
const NUMBERED_COLOR = /^(?:colou?r|色)\s*(\d{1,2})$/i;
const CONDITION = /^(<=|>=|<>|<|>|=)\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:E[-+]?\d+)?)$/i;

function colorNamed(name: string): string | null {
  const plain = COLORS[(JAPANESE_COLORS[name] ?? name).toLowerCase()];
  if (plain !== undefined) {
    return plain;
  }
  const number = Number(NUMBERED_COLOR.exec(name)?.[1] ?? 0);
  // Number 1 is the ninth color of the list, whose first eight repeat.
  return number >= 1 && number <= 56 ? `#${INDEXED_COLORS[number + 7]}` : null;
}

/**
 * The `[$symbol-language]` of a section, its text without the `$`. False when
 * it asks for digits or a calendar that are not drawn.
 */
function readLanguage(inside: string, section: RawSection): boolean {
  const dash = inside.indexOf('-');
  const symbol = dash < 0 ? inside : inside.slice(0, dash);
  const language = dash < 0 ? '' : inside.slice(dash + 1);
  if (symbol !== '') {
    section.parts.push({ kind: 'text', text: symbol });
  }
  if (/^[0-9a-f]{3,8}$/i.test(language)) {
    const id = parseInt(language, 16);
    const calendar = (id >>> 16) & 0xff;
    section.head.language = languageOfId(id & 0xffff);
    // 1, 2 and 9 to 12 are Gregorian calendars; 3 is the Japanese one.
    return id >>> 24 <= 1 && (calendar <= 3 || (calendar >= 9 && calendar <= 12));
  }
  const [tag] = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*/i.exec(language) ?? [];
  if (tag !== undefined) {
    section.head.gannen ||= /-gannen$/i.test(tag);
    section.head.language = tag.replace(/-x-.*$/i, '');
  }
  return true;
}

/** What stands between brackets at the start of a section. False when it is nothing this reads. */
function readBrackets(inside: string, section: RawSection): boolean {
  if (/^(?:h{1,2}|m{1,2}|s{1,2})$/i.test(inside)) {
    section.parts.push({ kind: 'date', field: `[${inside.toLowerCase()}]` });
    return true;
  }
  if (inside[0] === '$') {
    return readLanguage(inside.slice(1), section);
  }
  if (inside === 'ENG') {
    return true; // months and years as in English
  }
  const digits = /^DBNum([123])$/i.exec(inside);
  if (digits) {
    section.head.digits = Number(digits[1]) as DigitStyle;
    return true;
  }
  const condition = CONDITION.exec(inside);
  if (condition) {
    section.head.condition = { op: condition[1] as Condition['op'], limit: Number(condition[2]) };
    return true;
  }
  const color = colorNamed(inside);
  section.head.color = color;
  return color !== null;
}

/** Split a code at the `;`s outside quotes, brackets and escapes, and each section into its pieces. */
function splitCode(code: string): RawSection[] | null {
  const sections = [emptySection()];
  let i = 0;
  const add = (part: RawPart): void => {
    const { parts } = sections[sections.length - 1];
    const last = parts[parts.length - 1];
    if (part.kind === 'code' && last?.kind === 'code') {
      last.text += part.text;
    } else {
      parts.push(part);
    }
  };
  while (i < code.length) {
    const ch = code[i];
    const general = GENERAL.exec(code.slice(i, i + 8));
    if (general) {
      add({ kind: 'general' });
      i += general[0].length;
    } else if (ch === '"') {
      const end = code.indexOf('"', i + 1);
      if (end < 0) {
        return null;
      }
      add({ kind: 'text', text: code.slice(i + 1, end) });
      i = end + 1;
    } else if (ch === '[') {
      const end = code.indexOf(']', i);
      if (end < 0 || !readBrackets(code.slice(i + 1, end), sections[sections.length - 1])) {
        return null;
      }
      i = end + 1;
    } else if ('\\!_*'.includes(ch)) {
      const [next] = code.slice(i + 1);
      if (next === undefined) {
        return null;
      }
      add(ch === '*' ? { kind: 'fill', text: next } : { kind: 'text', text: ch === '_' ? ' ' : next });
      i += 1 + next.length;
    } else {
      if (ch === ';') {
        sections.push(emptySection());
      } else {
        add({ kind: 'code', text: ch });
      }
      i += 1;
    }
  }
  return sections;
}

// ----- Dates -----

const DATE_WORD = /am\/pm|a\/p|y+|m+|d+|h+|s+|a+|g+|e+|r+|\.0+|[^]/gi;
const LETTER = /[a-z]/i;

/** One word of a date code as its fields, or null when it is none. */
function dateFields(word: string, after: CodePart | undefined): string[] | null {
  const lower = word.toLowerCase();
  const { length } = lower;
  if (lower === 'am/pm') {
    return [lower];
  }
  if (lower === 'a/p') {
    return [word]; // which shows the letters as they are written
  }
  switch (lower[0]) {
    case 'y':
      return [length <= 2 ? 'yy' : 'yyyy'];
    case 'm':
      return length <= 5 ? [lower] : null;
    case 'd':
      return [lower.slice(0, 4)];
    case 'h':
    case 's':
      return length <= 2 ? [lower] : null;
    case 'a':
      return length === 3 || length === 4 ? [lower] : null;
    case 'g':
      return [lower.slice(0, 3)];
    case 'e':
      return [lower.slice(0, 2)];
    case 'r':
      return length === 1 ? ['ee'] : ['ggg', 'ee'];
    case '.':
      // Fractions of a second, after a time.
      return after?.kind === 'date' && length <= 4 ? [lower] : null;
    default:
      return null;
  }
}

/** Turn each `m` that means minutes into `n`: after an hour, before seconds, or after them and a `:`. */
function markMinutes(parts: readonly CodePart[]): void {
  const fields = parts.flatMap((part, at) =>
    part.kind === 'date' && part.field[0] !== '.' ? [{ part, at }] : [],
  );
  fields.forEach(({ part, at }, i) => {
    const [last, next] = [fields[i - 1]?.part.field ?? '', fields[i + 1]?.part.field ?? ''];
    const [between] = parts.slice(at - 1);
    const afterColon = /^\[?s/.test(last) && between.kind === 'text' && between.text.endsWith(':');
    if (/^mm?$/.test(part.field) && (/^\[?h/.test(last) || /^\[?s/.test(next) || afterColon)) {
      part.field = part.field === 'm' ? 'n' : 'nn';
    }
  });
}

/** Where a code has the hours, minutes or seconds of a duration, others of that unit show it, too. */
function markDurations(parts: readonly CodePart[]): void {
  const fields = parts.flatMap((part) => (part.kind === 'date' ? [part] : []));
  for (const [unit, own] of [
    ['h', 'h'],
    ['m', 'n'],
    ['s', 's'],
  ]) {
    if (fields.some(({ field }) => field.startsWith(`[${unit}`))) {
      for (const part of fields.filter(({ field }) => field[0] === own)) {
        part.field = `[${unit.repeat(part.field.length)}]`;
      }
    }
  }
}

/** Tell the fields of times apart that are written alike: minutes from months, and durations from times of day. */
export function markTimes(parts: readonly CodePart[]): void {
  markMinutes(parts);
  markDurations(parts);
}

function readDate(raw: readonly RawPart[]): SectionContent | null {
  const parts: CodePart[] = [];
  let lastField: CodePart | undefined;
  for (const part of raw) {
    if (part.kind !== 'code') {
      if (part.kind === 'general') {
        return null;
      }
      parts.push(part);
      lastField = part.kind === 'date' ? part : lastField;
      continue;
    }
    for (const word of part.text.match(DATE_WORD) ?? []) {
      if (word.length === 1 && !LETTER.test(word)) {
        if ('#?0@'.includes(word)) {
          return null;
        }
        parts.push({ kind: 'text', text: word });
        continue;
      }
      const fields = dateFields(word, lastField);
      if (!fields) {
        return null;
      }
      for (const field of fields) {
        lastField = { kind: 'date', field };
        parts.push(lastField);
      }
    }
  }
  markTimes(parts);
  return { kind: 'date', parts };
}

// ----- Numbers -----

/** A part of a number code while its marks are still to be told from text. */
type NumberPart = CodePart | { kind: 'mark'; mark: string };

function numberParts(raw: readonly RawPart[]): NumberPart[] | null {
  const out: NumberPart[] = [];
  for (const part of raw) {
    if (part.kind !== 'code') {
      out.push(part);
      continue;
    }
    for (let i = 0; i < part.text.length; i++) {
      const ch = part.text[i];
      if (ch === '0' || ch === '#' || ch === '?') {
        out.push({ kind: 'digit', place: ch });
      } else if ('.,%/'.includes(ch)) {
        out.push({ kind: 'mark', mark: ch });
      } else if (ch === '@') {
        out.push({ kind: 'value' });
      } else if (/[eE]/.test(ch) && /[-+]/.test(part.text[i + 1] ?? '')) {
        out.push({ kind: 'mark', mark: ch + part.text[i + 1] });
        i += 1;
      } else if (LETTER.test(ch)) {
        return null;
      } else {
        out.push({ kind: 'text', text: ch });
      }
    }
  }
  return out;
}

const isDigit = (part: NumberPart | undefined): boolean => part?.kind === 'digit';
/** A digit the code writes out, as in the 16 of `?/16`. */
const isWritten = (part: NumberPart | undefined): boolean =>
  part?.kind === 'text' && /^[1-9]$/.test(part.text);
const asText = (parts: readonly NumberPart[]): CodePart[] =>
  parts.map((part) => (part.kind === 'mark' ? { kind: 'text', text: part.mark } : part));

const isBlank = (part: NumberPart | undefined): boolean => part?.kind === 'text' && part.text.trim() === '';

/** The fraction around the `/` at `slash`, or null when the code has digits it has no place for. */
function readFraction(parts: readonly NumberPart[], slash: number): SectionContent | null {
  let above = slash;
  while (isBlank(parts[above - 1])) above -= 1;
  let start = above;
  while (isDigit(parts[start - 1])) start -= 1;
  let below = slash + 1;
  while (isBlank(parts[below])) below += 1;
  let end = below;
  while (isDigit(parts[end]) || isWritten(parts[end])) end += 1;
  if (start === above || end === below || parts.slice(end).some(isDigit)) {
    return null;
  }
  const denominator = asText(parts.slice(below, end));
  return {
    kind: 'fraction',
    fraction: {
      before: asText(parts.slice(0, start)),
      numerator: asText(parts.slice(start, above)),
      line: `${' '.repeat(slash - above)}/${' '.repeat(below - slash - 1)}`,
      denominator: denominator.some(isWritten)
        ? Number(denominator.map((p) => (p.kind === 'text' ? p.text : '0')).join(''))
        : denominator,
      after: asText(parts.slice(end)),
    },
  };
}

/** Whether a mark is the `E+` or `e-` before a power of ten. */
const isPower = (mark: string): boolean => /^e/i.test(mark);

function readNumber(parts: readonly NumberPart[]): SectionContent {
  const number: NumberParts = { whole: [], decimals: null, exponent: null, grouped: false, scale: 0 };
  let into = number.whole;
  let digits = 0;
  parts.forEach((part, i) => {
    if (part.kind !== 'mark') {
      digits += part.kind === 'digit' ? 1 : 0;
      into.push(part);
    } else if (part.mark === '.' && !number.decimals && !number.exponent) {
      into = number.decimals = [];
    } else if (isPower(part.mark) && !number.exponent && digits > 0 && parts.slice(i).some(isDigit)) {
      number.exponent = { letter: part.mark[0], plus: part.mark[1] === '+', parts: [] };
      into = number.exponent.parts;
    } else if (part.mark === ',' && digits > 0) {
      const end = parts.findIndex(
        (p, k) => k > i && p.kind === 'mark' && (p.mark === '.' || isPower(p.mark)),
      );
      if (!parts.slice(i, end < 0 ? undefined : end).some(isDigit)) {
        number.scale -= 3;
      } else if (into === number.whole) {
        number.grouped = true;
      }
    } else {
      number.scale += part.mark === '%' ? 2 : 0;
      into.push({ kind: 'text', text: part.mark });
    }
  });
  return { kind: 'number', number };
}

// ----- Sections -----

function readSection({ head, parts: raw }: RawSection): CodeSection | null {
  if (head.digits > 0 && !(head.language ?? 'ja').startsWith('ja')) {
    return null; // Chinese and Korean write other digits
  }
  const content = readContent(raw);
  return content && { ...content, ...head };
}

function readContent(raw: readonly RawPart[]): SectionContent | null {
  const isDate = raw.some(
    (part) => part.kind === 'date' || (part.kind === 'code' && LETTER.test(part.text.replace(/E[-+]/gi, ''))),
  );
  if (isDate) {
    return readDate(raw);
  }
  const parts = numberParts(raw);
  if (!parts) {
    return null;
  }
  const general = parts.some((part) => part.kind === 'general');
  const value = parts.some((part) => part.kind === 'value');
  if (!parts.some(isDigit)) {
    return general && value ? null : { kind: general ? 'general' : 'text', parts: asText(parts) };
  }
  if (general || value) {
    return null;
  }
  const slash = parts.findIndex((part) => part.kind === 'mark' && part.mark === '/');
  return slash >= 0 ? readFraction(parts, slash) : readNumber(parts);
}

const showsText = (section: CodeSection): boolean =>
  section.kind === 'text' && section.parts.some((part) => part.kind === 'value');

function parseCode(code: string): FormatCode | null {
  if (code.length > MAX_FORMAT_CODE_LENGTH) {
    return null;
  }
  const sections = splitCode(code)?.map(readSection);
  if (!sections || sections.length > 4 || sections.some((section) => section === null)) {
    return null;
  }
  const read = sections as CodeSection[];
  const last = read[read.length - 1];
  // One section that is only text shows it for every value.
  const always = read.length === 1 && last.kind === 'text' && !showsText(last);
  const text = read.length === 4 || showsText(last) || always ? last : null;
  const numbers = text && !always ? read.slice(0, -1) : read;
  return numbers.some(showsText) ? null : { numbers, text };
}

const parsed = new Map<string, FormatCode | null>();
/** Codes kept parsed (a column draws one code for all its cells). */
const MAX_PARSED = 256;

/** A format code as its sections, or null when it is not one this module reads. */
export function readFormatCode(code: string): FormatCode | null {
  let read = parsed.get(code);
  if (read === undefined) {
    if (parsed.size >= MAX_PARSED) {
      parsed.clear();
    }
    read = parseCode(code);
    parsed.set(code, read);
  }
  return read;
}

// ----- Writing a typed code as files have it -----

/** One token of a code: quoted text, a bracket, an escape or a gap, General, or one character. */
const TYPED = /"[^"]*"?|\[[^\]]*\]?|[\\_*][^]?|![^]?|G\/(?:標準|通用格式)|General|[^]/gi;

/**
 * A code as a person types it, the way spreadsheet files spell it: text
 * outside ASCII between quotes (`0円` is `0"円"`), a last quote closed, and
 * General and the colors by their English names (`[赤]` is `[Red]`).
 */
export function tidyFormatCode(code: string): string {
  let open = false;
  const out = (code.trim().match(TYPED) ?? []).map((token) => {
    const plain = token.length > 1 || token.charCodeAt(0) < 128;
    const quote = open === !plain ? '' : '"';
    open = !plain;
    return quote + (plain ? tidyToken(token) : token);
  });
  return out.join('') + (open ? '"' : '');
}

function tidyToken(token: string): string {
  if (/^G\//i.test(token)) {
    return 'General';
  }
  if (token[0] === '!') {
    return `\\${token.slice(1)}`;
  }
  if (token[0] === '"') {
    return token.length > 1 && token.endsWith('"') ? token : `${token}"`;
  }
  if (token[0] !== '[') {
    return token;
  }
  const inside = token.slice(1, -1);
  const number = NUMBERED_COLOR.exec(inside);
  return number ? `[Color${number[1]}]` : `[${JAPANESE_COLORS[inside] ?? inside}]`;
}
