// SPDX-License-Identifier: MIT
/**
 * Number format codes (`#,##0;[Red]-#,##0`, `[$-411]ggge"年"m"月"d"日"`) to and
 * from a cell's {@link NumberFormat}.
 *
 * A code becomes the simple format that says the same (`#,##0.00`, a date in
 * the app's own codes), which the dialog, older releases and other parts of
 * the app understand. When no simple format says all of it
 * (`#,##0;[Red]-#,##0`), the nearest one carries the code itself, and the
 * cell shows what the code says. Only a code the app cannot draw loses
 * something; reading one also says for which values the result looks the
 * same ({@link ReadNumberFormat.exact}), and the importer counts the others
 * and tells the person.
 */
import { type FormatCode, readFormatCode } from '../../formula/format-code';
import { drawWithCode, showsDay } from '../../formula/format-draw';
import { dateCodeParts, isDateFormatCode } from '../../formula/text-format';
import {
  MAX_CURRENCY_SYMBOL_LENGTH,
  MAX_DATE_FORMAT_LENGTH,
  MAX_NUMBER_FORMAT_DECIMALS,
  normalizeNumberFormat,
  type NumberFormat,
} from '../../workbook/cell/style';
import type { DisplayLanguageId } from '../../workbook/display-language';

export interface ReadNumberFormat {
  /** The format to give the cell, or null for none ("General"). */
  format: NumberFormat | null;
  /** True for a date, a time or a duration. */
  isDate: boolean;
  /** Whether a number shows as it did under the code. */
  exact(value: number): boolean;
  /** Whether text shows as it is (a code such as `@"様"` adds to it). */
  textExact: boolean;
  /** True for the text format (`@`): what is typed into the cell is text, digits included. */
  isText?: boolean;
}

/** A code as a simple format, and whether that says everything the code does. */
interface SimpleFormat extends Omit<ReadNumberFormat, 'textExact'> {
  whole: boolean;
}

const always = (): boolean => true;
const never = (): boolean => false;
/** What a code without digits of its own (`General"個"`) looks like without the code. */
const NEAREST: NumberFormat = { kind: 'number', decimals: 2, thousands: false };
const GENERAL: ReadNumberFormat = { format: null, isDate: false, exact: always, textExact: true };

// ----- Built-in formats -----

/** The formats an id below 164 stands for wherever the file was made. */
const BUILT_IN: Readonly<Record<number, string>> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  12: '# ?/?',
  13: '# ??/??',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  27: '[$-411]ge.m.d',
  28: '[$-411]ggge"年"m"月"d"日"',
  29: '[$-411]ggge"年"m"月"d"日"',
  30: 'm/d/yy',
  31: 'yyyy"年"m"月"d"日"',
  32: 'h"時"mm"分"',
  33: 'h"時"mm"分"ss"秒"',
  34: 'yyyy"年"m"月"',
  35: 'm"月"d"日"',
  36: '[$-411]ge.m.d',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss.0',
  48: '##0.0E+0',
  49: '@',
  50: '[$-411]ge.m.d',
  51: '[$-411]ggge"年"m"月"d"日"',
  52: 'yyyy"年"m"月"',
  53: 'm"月"d"日"',
  54: '[$-411]ggge"年"m"月"d"日"',
  55: 'yyyy"年"m"月"',
  56: 'm"月"d"日"',
  57: '[$-411]ge.m.d',
  58: '[$-411]ggge"年"m"月"d"日"',
};

/**
 * The ids whose format follows the system's own short date, currency and way
 * to show a negative number, by the language the workbook opens in. Files
 * usually spell these codes out, which then counts instead.
 */
const BUILT_IN_LOCAL: Readonly<Record<DisplayLanguageId, Readonly<Record<number, string>>>> = {
  ja: {
    5: '"¥"#,##0;"¥"\\-#,##0',
    6: '"¥"#,##0;[Red]"¥"\\-#,##0',
    7: '"¥"#,##0.00;"¥"\\-#,##0.00',
    8: '"¥"#,##0.00;[Red]"¥"\\-#,##0.00',
    14: 'yyyy/m/d',
    22: 'yyyy/m/d h:mm',
    37: '#,##0;-#,##0',
    38: '#,##0;[Red]-#,##0',
    39: '#,##0.00;-#,##0.00',
    40: '#,##0.00;[Red]-#,##0.00',
    41: '_ * #,##0_ ;_ * -#,##0_ ;_ * "-"_ ;_ @_ ',
    42: '_ "¥"* #,##0_ ;_ "¥"* -#,##0_ ;_ "¥"* "-"_ ;_ @_ ',
    43: '_ * #,##0.00_ ;_ * -#,##0.00_ ;_ * "-"??_ ;_ @_ ',
    44: '_ "¥"* #,##0.00_ ;_ "¥"* -#,##0.00_ ;_ "¥"* "-"??_ ;_ @_ ',
  },
  en: {
    5: '"$"#,##0_);("$"#,##0)',
    6: '"$"#,##0_);[Red]("$"#,##0)',
    7: '"$"#,##0.00_);("$"#,##0.00)',
    8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
    14: 'm/d/yyyy',
    22: 'm/d/yyyy h:mm',
    37: '#,##0_);(#,##0)',
    38: '#,##0_);[Red](#,##0)',
    39: '#,##0.00_);(#,##0.00)',
    40: '#,##0.00_);[Red](#,##0.00)',
    41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)',
    42: '_("$"* #,##0_);_("$"* (#,##0);_("$"* "-"_);_(@_)',
    43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)',
    44: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
  },
};

/** The code of a built-in format id, or null when the id is General or unknown. */
export function builtInFormatCode(id: number, language: DisplayLanguageId): string | null {
  return BUILT_IN[id] ?? BUILT_IN_LOCAL[language][id] ?? null;
}

// ----- Reading a code -----

/** One piece of a section: text shown as it is, or characters of the code itself. */
interface Piece {
  literal: boolean;
  text: string;
}

interface Section {
  pieces: Piece[];
  /** The code's own characters, joined: what tells a date from a number. */
  bare: string;
  color: boolean;
  condition: boolean;
  /** Has a gap (`_x`) or a filler (`*x`). */
  spacing: boolean;
  /** Has something between brackets that is none of the above, such as `[DBNum1]`. */
  other: boolean;
}

const emptySection = (): Section => ({
  pieces: [],
  bare: '',
  color: false,
  condition: false,
  spacing: false,
  other: false,
});

const COLOR_NAME =
  /^(?:black|blue|cyan|green|magenta|red|white|yellow|黒|青|水|緑|紫|赤|白|黄|(?:colou?r|色)\s*\d+)$/i;

/** Longest code read (Excel's own limit is 255). */
const MAX_CODE_LENGTH = 1024;

/** Split a code at the `;`s outside quotes, brackets and escapes, and each section into its pieces. */
function readSections(code: string): Section[] {
  const sections: Section[] = [];
  let section = emptySection();
  const literal = (text: string): void => void section.pieces.push({ literal: true, text });
  const bare = (text: string): void => {
    section.pieces.push({ literal: false, text });
    section.bare += text;
  };
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '"') {
      const end = code.indexOf('"', i + 1);
      const stop = end < 0 ? code.length : end;
      literal(code.slice(i + 1, stop));
      i = stop;
    } else if (ch === '\\' || ch === '!') {
      i += 1;
      literal(code[i] ?? '');
    } else if (ch === '_' || ch === '*') {
      i += 1; // a gap as wide as the next character, or that character repeated to fill the cell
      section.spacing = true;
    } else if (ch === '[') {
      const end = code.indexOf(']', i);
      const inside = code.slice(i + 1, end < 0 ? code.length : end);
      i = end < 0 ? code.length : end;
      if (/^(?:h+|m+|s+)$/i.test(inside)) {
        bare(`[${inside.toLowerCase()}]`);
      } else if (inside[0] === '$') {
        const [symbol] = inside.slice(1).split('-', 1);
        if (symbol !== '') literal(symbol);
        section.other ||= /gannen/i.test(inside);
      } else if (/^[<>=]/.test(inside)) {
        section.condition = true;
      } else if (COLOR_NAME.test(inside)) {
        section.color = true;
      } else {
        section.other = true;
      }
    } else if (ch === ';') {
      sections.push(section);
      section = emptySection();
    } else {
      bare(ch);
    }
  }
  sections.push(section);
  return sections;
}

const GENERAL_CODE = /^(?:General|G\/標準|標準)$/i;
const NUMBER_CORE = /^([#0?,]*)(?:\.([#0?]*))?(%?)$/;

/** `[$-F800]` and `[$-F400]` stand for the system's long date and its time, whatever follows them. */
function systemDateCode(code: string, language: DisplayLanguageId): string | null {
  const system = /\[\$-[xX]?-?(F[48]00)\]/i.exec(code)?.[1].toUpperCase();
  if (system === undefined) {
    return null;
  }
  return system === 'F400' ? 'h:mm:ss' : language === 'ja' ? 'yyyy"年"m"月"d"日"' : 'dddd, mmmm d, yyyy';
}

/** Read a format code. A code it cannot read at all is General, exact for no number. */
export function readNumberFormat(code: string, language: DisplayLanguageId): ReadNumberFormat {
  const trimmed = code.trim();
  if (trimmed === '' || GENERAL_CODE.test(trimmed)) {
    return GENERAL;
  }
  if (code.length > MAX_CODE_LENGTH) {
    return { format: null, isDate: false, exact: never, textExact: true };
  }
  const text = systemDateCode(code, language) ?? code;
  const sections = readSections(text);
  const read = readFormatCode(text);
  const { whole, ...simple } = readSimple(sections, read, language);
  const textExact = textShownPlainly(sections);
  if (!read || (whole && textExact && !sections.slice(3).some(isDecorated))) {
    return { ...simple, textExact };
  }
  return {
    ...simple,
    format: normalizeNumberFormat({ ...(simple.format ?? NEAREST), code: text }),
    exact: simple.isDate ? drawnDates(text) : always,
    // A date format leaves text cells alone, its section for text included.
    textExact: textExact || !simple.isDate,
  };
}

/** Which numbers a code for dates shows as the file has them: below 0 only with a section of their own. */
function drawnDates(code: string): (value: number) => boolean {
  const first = showsDay(code) ? FIRST_SAME_DAY : 0;
  return (value) => (value < 0 ? drawWithCode(value, code, 'en') !== null : value >= first);
}

function readSimple(
  sections: readonly Section[],
  read: FormatCode | null,
  language: DisplayLanguageId,
): SimpleFormat {
  const [first] = sections;
  if (first.bare.includes('@')) {
    const whole = sections.length === 1 && !isDecorated(first);
    return { format: null, isDate: false, exact: always, isText: true, whole };
  }
  if (isDateSection(first)) {
    const date = readDateSection(first, language);
    const alone = !read || (read.numbers.length === 1 && namesFit(first, read, language));
    return { ...date, whole: date.whole && alone };
  }
  return readNumberSections(sections);
}

/** Whether the names in a date are the ones the app draws without a code: weekdays in its own language, the rest in English. */
function namesFit(section: Section, read: FormatCode, language: DisplayLanguageId): boolean {
  const own = (read.numbers[0].language ?? 'en').split('-', 1)[0];
  return (
    (own === language || !/d{3}/i.test(section.bare)) &&
    (own === 'en' || !/m{3}|a\/p|am\/pm/i.test(section.bare))
  );
}

/** Whether the section a text value uses shows it as it is. */
function textShownPlainly(sections: readonly Section[]): boolean {
  const section = sections[3] ?? sections.find((s) => s.bare.includes('@'));
  return (
    section === undefined ||
    (/^\s*@\s*$/.test(section.bare) && section.pieces.every((p) => !p.literal || p.text.trim() === ''))
  );
}

const isDecorated = ({ spacing, color, other }: Section): boolean => spacing || color || other;

function isDateSection(section: Section): boolean {
  if (/^\s*(?:General|G\/標準)/i.test(section.bare)) {
    return false;
  }
  return /[ymdhsager]/i.test(section.bare.replace(/E[+-]/gi, '')) && !/[#?]/.test(section.bare);
}

const DATE_WORD = /am\/pm|a\/p|\[[hms]+\]|y+|m+|d+|h+|s+|a+|g+|e+|r+|\.0+|[^]/gi;
/** 1900-03-01: before it the two calendars differ by the day that never was; below 0 there is no date. */
const FIRST_SAME_DAY = 61;
const PLAIN_LITERAL = /^[-/.:, ()（）]$/;

function readDateSection(section: Section, language: DisplayLanguageId): SimpleFormat {
  let code = '';
  let exact = !section.condition && !section.color;
  for (const piece of joinBare(section.pieces)) {
    if (piece.literal) {
      code += PLAIN_LITERAL.test(piece.text) ? piece.text : quoteLiteral(piece.text);
      continue;
    }
    for (const word of piece.text.match(DATE_WORD) ?? []) {
      const read = readDateWord(word);
      code += read.text;
      exact &&= read.exact;
    }
  }
  code = code.trim();
  if (!isDateFormatCode(code) || code.length > MAX_DATE_FORMAT_LENGTH) {
    exact = false;
    const bare = section.bare.replace(/am\/pm|a\/p/gi, 'h');
    const time = /[hs]/i.test(bare) ? 'h:mm' : '';
    const date = /[ydge]/i.test(bare) || time === '' ? (language === 'ja' ? 'yyyy/m/d' : 'yyyy-mm-dd') : '';
    code = [date, time].filter((part) => part !== '').join(' ');
  }
  const { date } = dateCodeParts(code);
  return {
    format: normalizeNumberFormat({ kind: 'number', decimals: 0, thousands: false, dateFormat: code }),
    isDate: true,
    exact: exact ? (value) => value >= (date ? FIRST_SAME_DAY : 0) : never,
    whole: exact && !section.spacing && !section.other,
  };
}

/** Neighbouring characters of the code as one piece, so `yyyy` is read whole. */
function joinBare(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const piece of pieces) {
    const last = out[out.length - 1];
    if (last && last.literal === piece.literal) {
      last.text += piece.text;
    } else {
      out.push({ ...piece });
    }
  }
  return out;
}

const quoteLiteral = (text: string): string => (text === '' ? '' : `"${text.replace(/"/g, '')}"`);

/** One run of a date code's letters in the app's own spelling. */
function readDateWord(word: string): { text: string; exact: boolean } {
  const lower = word.toLowerCase();
  const ok = (text: string): { text: string; exact: boolean } => ({ text, exact: true });
  if (word[0] === '.' && word.length > 1) {
    return { text: '', exact: false }; // fractions of a second
  }
  if (lower === 'am/pm') return ok('AM/PM');
  if (lower === 'a/p') return ok(word); // which shows the letters as they are written
  if (lower[0] === '[') return ok(`[${lower.slice(1, -1).slice(0, 2)}]`);
  switch (lower[0]) {
    case 'y':
      return ok(lower.length <= 2 ? 'yy' : 'yyyy');
    case 'd':
      return ok(lower.slice(0, 4));
    case 'h':
    case 's':
      return ok(lower.slice(0, 2));
    case 'm':
      return lower.length === 5 ? { text: 'mmm', exact: false } : ok(lower.slice(0, 4));
    case 'a':
      return ok(lower.length <= 3 ? 'aaa' : 'aaaa');
    case 'g':
      return ok(lower.slice(0, 3));
    case 'e':
      return ok(lower.slice(0, 2));
    case 'r':
      return ok(lower.length === 1 ? 'ee' : 'gggee');
    default:
      return ok(PLAIN_LITERAL.test(word) || /[年月日時分秒]/.test(word) ? word : quoteLiteral(word));
  }
}

/** A number section as the app can draw it. */
interface NumberSection {
  format: NumberFormat | null;
  prefix: string;
  exact: boolean;
  /** Digits the integer part is padded to with zeros. */
  minDigits: number;
}

function readNumberSections(sections: readonly Section[]): SimpleFormat {
  const positive = readNumberSection(sections[0]);
  const exactFor = (value: number): boolean =>
    positive.exact && (positive.minDigits <= 1 || Math.abs(value) >= 10 ** (positive.minDigits - 1));
  const conditional = sections.some((s) => s.condition);
  const negativeExact = sections.length < 2 || sameButForSign(sections[1], positive);
  const zeroExact = sections.length < 3 || sameSection(sections[2], positive);
  const signFirst = sections.length < 2 || splitNumber(sections[1].pieces).prefix.startsWith('-');
  const unspaced = sections.slice(0, 3).every((s) => !s.spacing && !s.other && !/\s/.test(textOf(s)));
  return {
    format: positive.format,
    isDate: false,
    exact: (value) =>
      !conditional && exactFor(value) && (value < 0 ? negativeExact : value !== 0 || zeroExact),
    whole:
      !conditional &&
      positive.exact &&
      positive.minDigits <= 1 &&
      negativeExact &&
      signFirst &&
      zeroExact &&
      unspaced,
  };
}

const textOf = (section: Section): string => section.pieces.map((piece) => piece.text).join('');

function readNumberSection(section: Section): NumberSection {
  const { prefix, core, suffix } = splitNumber(section.pieces);
  if (/^(?:General|G\/標準)$/i.test(core)) {
    const plain = prefix === '' && suffix === '' && !section.color;
    return { format: null, prefix, exact: plain, minDigits: 1 };
  }
  const match = NUMBER_CORE.exec(core);
  if (!match || core === '') {
    return { format: null, prefix, exact: false, minDigits: 1 }; // scientific, fractions, text only
  }
  const [, integer, fraction = '', percent] = match;
  const scaled = /,$/.test(integer) || /,$/.test(core); // `#,##0,` shows thousands
  const decimals = Math.min(fraction.length, MAX_NUMBER_FORMAT_DECIMALS);
  const symbol = prefix.slice(0, MAX_CURRENCY_SYMBOL_LENGTH);
  const kind = percent ? 'percent' : symbol !== '' ? 'currency' : 'number';
  const format = normalizeNumberFormat({
    kind,
    decimals,
    thousands: integer.replace(/,+$/, '').includes(','),
    ...(kind === 'currency' ? { currencySymbol: symbol } : {}),
  });
  return {
    format,
    prefix,
    exact:
      !scaled &&
      !section.color &&
      suffix.trim() === '' &&
      decimals === fraction.length &&
      !/[#?]/.test(fraction) &&
      (kind === 'percent' ? prefix === '' : symbol === prefix),
    minDigits: (integer.match(/0/g) ?? []).length,
  };
}

/** A section's text before its digits, the digits' code, and the text after. */
function splitNumber(pieces: readonly Piece[]): { prefix: string; core: string; suffix: string } {
  let prefix = '';
  let core = '';
  let suffix = '';
  for (const piece of joinBare(pieces)) {
    const bare = piece.literal ? null : /^([-+() $¥€£]*)([^]*?)([-+() $¥€£]*)$/.exec(piece.text);
    const [before, digits, after] = bare ? [bare[1], bare[2], bare[3]] : [piece.text, '', ''];
    if (core === '') {
      prefix += before;
      core += digits;
      suffix += digits === '' ? '' : after;
      if (digits === '') prefix += after;
    } else if (digits !== '') {
      core += suffix + before + digits; // text among the digits: not a plain number
      suffix = after;
    } else {
      suffix += before + after;
    }
  }
  return { prefix: prefix.trimStart(), core, suffix };
}

function sameSection(section: Section, positive: NumberSection): boolean {
  const other = readNumberSection(section);
  return (
    other.exact &&
    other.prefix === positive.prefix &&
    other.minDigits === positive.minDigits &&
    JSON.stringify(other.format) === JSON.stringify(positive.format)
  );
}

/** Whether a negative section is the positive one after a minus sign, which is how the app draws it. */
function sameButForSign(section: Section, positive: NumberSection): boolean {
  if (section.color) {
    return false;
  }
  const { prefix, core, suffix } = splitNumber(section.pieces);
  // `-¥#,##0` and `¥-#,##0` both read as the symbol with a sign.
  if (!prefix.includes('-') || suffix.trim() !== '') {
    return false;
  }
  const unsigned: Section = {
    ...section,
    pieces: [
      { literal: true, text: prefix.replace('-', '').trim() },
      { literal: false, text: core },
    ],
  };
  return sameSection(unsigned, { ...positive, prefix: positive.prefix.trim() });
}

// ----- Writing a code -----

/** Characters a currency symbol or date code may show without quotes. */
const BARE_IN_CODE = /^[-/.:, ()]$/;

const quoted = (text: string): string =>
  text.includes('"') ? [...text].map((ch) => `\\${ch}`).join('') : `"${text}"`;

/** The number format code that draws numbers as `format` does. `language` is the one weekdays show in. */
export function numberFormatCode(format: NumberFormat, language: DisplayLanguageId): string {
  if (format.code !== undefined && readFormatCode(format.code)) {
    return format.code;
  }
  if (format.kind === 'number' && format.dateFormat !== undefined) {
    return isDateFormatCode(format.dateFormat) ? dateFormatCode(format.dateFormat, language) : 'General';
  }
  const digits = `${format.thousands ? '#,##0' : '0'}${format.decimals > 0 ? `.${'0'.repeat(format.decimals)}` : ''}`;
  if (format.kind === 'percent') {
    return `${digits}%`;
  }
  const symbol = format.kind === 'currency' ? (format.currencySymbol ?? '$') : '';
  return symbol === '' ? digits : `${quoted(symbol)}${digits}`;
}

const CODE_PIECE = /"[^"]*"|\\[^]|am\/pm|a\/p|\[[hms]+\]|[a-z]+|[^]/gi;

/**
 * A date code of the app as a number format code: Japanese characters
 * quoted, and marked as Japanese when it names an era or a weekday that only
 * that locale draws. A weekday in the workbook's Japanese becomes `aaa`.
 */
function dateFormatCode(code: string, language: DisplayLanguageId): string {
  let japanese = false;
  const body = (code.match(CODE_PIECE) ?? [])
    .map((piece) => {
      const lower = piece.toLowerCase();
      if (/^d{3,4}$/.test(lower) && language === 'ja') {
        japanese = true;
        return lower === 'ddd' ? 'aaa' : 'aaaa';
      }
      if (/^(?:a{3,4}|g+|e+|g+e+)$/.test(lower)) {
        japanese = true;
        return lower;
      }
      if (/^[a-z["\\]/i.test(piece) || BARE_IN_CODE.test(piece)) {
        return piece;
      }
      return quoted(piece);
    })
    .join('');
  return japanese ? `[$-411]${body}` : body;
}
