// SPDX-License-Identifier: MIT
/**
 * The formula tokenizer: formula source (without the leading `=`) to tokens.
 * Bounded and never throws anything but `FormulaError`.
 */
import { bareSheetAt, goesOn } from './refs';
import { ERROR_CODES, type ErrorCode } from './value';

/** Recursion guard; ~5 depth units are consumed per nesting level. */
export const MAX_PARSE_DEPTH = 400;

export type TokenType =
  | 'number'
  | 'string'
  | 'ident'
  | 'error'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  /** `:`, or with a dot at the ends of the range that leave out what is blank there (`A1:.C9`). */
  | 'colon'
  /** The braces of an array written out (`{1,2;3,4}`), and the `;` between its rows. */
  | 'lbrace'
  | 'rbrace'
  | 'semicolon'
  /** `#` right after a cell: the cells the formula in it fills (`A1#`). */
  | 'hash'
  /** A parameter of `LAMBDA` that may be left out (`[x]`); `value` is its name. */
  | 'optional'
  /** Worksheet-reference separator `!` (as in `Sheet1!A1`). */
  | 'bang'
  /** A single-quoted worksheet name (`'Quarter 1'`); `value` is the unescaped name. */
  | 'sheetname';

export interface Token {
  type: TokenType;
  /** Source span within the formula text (including the leading '='). */
  start: number;
  end: number;
  text: string;
  /** Parsed value for number/string tokens. */
  value?: number | string;
}

export class FormulaError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}

/**
 * A reference token containing at least one `$` marker (plain `A1` stays on
 * the ordinary identifier path). Longest alternatives first: a full cell
 * reference, then a `$`-marked whole-column / whole-row span endpoint.
 */
const DOLLAR_REF_TOKEN =
  /\$[A-Za-z]{1,3}\$?[0-9]{1,7}|[A-Za-z]{1,3}\$[0-9]{1,7}|\$[A-Za-z]{1,3}|\$[0-9]{1,7}/y;

/** The types of the tokens of one character. */
const SINGLE_CHARS: ReadonlyMap<string, TokenType> = new Map([
  ['(', 'lparen'],
  [')', 'rparen'],
  [',', 'comma'],
  ['!', 'bang'],
  ['{', 'lbrace'],
  ['}', 'rbrace'],
  [';', 'semicolon'],
  ...Array.from('+-*/^%=&@', (op) => [op, 'op'] as const),
]);

/** What an ASCII character can be in a name: a letter, something that goes on with it, or what needs a closer look. */
const enum InName {
  no,
  letter,
  part,
  rare,
}
const IN_NAME = Uint8Array.from({ length: 128 }, (_, code) => {
  const ch = String.fromCharCode(code);
  if (/[A-Za-z]/.test(ch)) return InName.letter;
  if (/[0-9_]/.test(ch)) return InName.part;
  return /[.?\\]/.test(ch) ? InName.rare : InName.no;
});

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }
    const token = scanToken(src, i, ch);
    tokens.push(token);
    i = token.end;
  }
  return tokens;
}

/** The token starting at `i` (whose first character is `ch`). */
function scanToken(src: string, i: number, ch: string): Token {
  if (isDigit(ch)) {
    const token = scanNumber(src, i);
    return (goesOn(src, token.end) && scanBareSheet(src, i)) || token;
  }
  if (ch === '.' || ch === ':') {
    TRIMS.lastIndex = i;
    const colon = TRIMS.exec(src)?.[0];
    return colon
      ? { type: 'colon', start: i, end: i + colon.length, text: colon }
      : scanLeadingDotNumber(src, i);
  }
  if (ch === '"') {
    const { value, end } = scanQuoted(src, i, '"');
    return { type: 'string', start: i, end, text: src.slice(i, end), value };
  }
  if (ch === "'") {
    // A single-quoted worksheet name (`'Quarter 1'`), used as a cross-sheet
    // reference prefix before `!`. A literal single quote inside the name is
    // written doubled (`''`), matching conventional spreadsheets.
    const { value, end } = scanQuoted(src, i, "'");
    if (value.length === 0) {
      throw new FormulaError('#ERROR!');
    }
    return { type: 'sheetname', start: i, end, text: src.slice(i, end), value };
  }
  const single = SINGLE_CHARS.get(ch);
  if (single) {
    return { type: single, start: i, end: i + 1, text: ch };
  }
  if (ch === '$' || startsName(src, i)) {
    const token = scanIdentifier(src, i, ch);
    return (src.charCodeAt(token.end) > 127 && scanBareSheet(src, i)) || token;
  }
  if (ch === '#') {
    // Error literals such as #REF! or #DIV/0!.
    const rest = src.slice(i);
    const match = ERROR_CODES.find((code) => rest.startsWith(code));
    if (!match && (i === 0 || !/[\d)]/.test(src[i - 1]))) {
      throw new FormulaError('#ERROR!');
    }
    return match
      ? { type: 'error', start: i, end: i + match.length, text: match }
      : { type: 'hash', start: i, end: i + 1, text: ch };
  }
  if (ch === '[') {
    return scanOptional(src, i);
  }
  if (ch === '<' || ch === '>') {
    const two = src.slice(i, i + 2);
    const text = two === '<=' || two === '<>' || two === '>=' ? two : ch;
    return { type: 'op', start: i, end: i + text.length, text };
  }
  const sheet = scanBareSheet(src, i);
  if (!sheet) {
    throw new FormulaError('#ERROR!');
  }
  return sheet;
}

/** The `:` of a range; with a dot at an end, that end goes in to the first cell with something in it. */
const TRIMS = /\.?:\.?/y;

function scanBareSheet(src: string, i: number): Token | null {
  const value = bareSheetAt(src, i);
  return value === null ? null : { type: 'sheetname', start: i, end: i + value.length, text: value, value };
}

/** Letters of any script start and continue a name (`売上`), and so do digits and dots inside one. */
const NAME_START = /[\p{L}_\\]/uy;
const NAME_PART = /(?:[\p{L}\p{M}\p{N}_?\\\u30FB\u30FC\uFF65]|\.(?=[\p{L}\p{N}_]))+/uy;

function startsName(src: string, i: number): boolean {
  if (IN_NAME[src.charCodeAt(i)] === InName.letter) {
    return true;
  }
  NAME_START.lastIndex = i;
  return NAME_START.test(src);
}

const OPTIONAL_NAME = /\[\s*([\p{L}_][\p{L}\p{M}\p{N}_.]*)\s*\]/uy;

/** `[x]`, only where a parameter can stand: anywhere else a bracket belongs to a table or to another file. */
function scanOptional(src: string, i: number): Token {
  OPTIONAL_NAME.lastIndex = i;
  const found = /[(,]\s*$/.test(src.slice(Math.max(0, i - 80), i)) ? OPTIONAL_NAME.exec(src) : null;
  if (!found) {
    throw new FormulaError('#ERROR!');
  }
  return { type: 'optional', start: i, end: i + found[0].length, text: found[0], value: found[1] };
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}

const [ZERO, NINE, DOLLAR] = Array.from('09$', (ch) => ch.charCodeAt(0));

/** End of the run of ASCII digits starting at `j`. */
function skipDigits(src: string, j: number): number {
  while (src.charCodeAt(j) >= ZERO && src.charCodeAt(j) <= NINE) j++;
  return j;
}

/**
 * End of an exponent (`E5`, `e-3`) starting at `j`, or `j` when there is
 * none. An `E` that runs on into a longer name is left alone.
 */
function skipExponent(src: string, j: number): number {
  if (src[j] !== 'e' && src[j] !== 'E') {
    return j;
  }
  const digits = src[j + 1] === '+' || src[j + 1] === '-' ? j + 2 : j + 1;
  const end = skipDigits(src, digits);
  return end === digits || /[A-Za-z0-9_$]/.test(src[end] ?? '') ? j : end;
}

/** `12` or `12.5` (or `12.`), with an optional exponent (`1.5E3`). */
function scanNumber(src: string, i: number): Token {
  let j = skipDigits(src, i + 1);
  if (src[j] === '.' && src[j + 1] !== ':') {
    j = skipDigits(src, j + 1);
  }
  j = skipExponent(src, j);
  const text = src.slice(i, j);
  return { type: 'number', start: i, end: j, text, value: Number(text) };
}

/** `.5` (or `.5E3`); a dot without digits is an error. */
function scanLeadingDotNumber(src: string, i: number): Token {
  const digits = skipDigits(src, i + 1);
  if (digits === i + 1) {
    throw new FormulaError('#ERROR!');
  }
  const j = skipExponent(src, digits);
  const text = src.slice(i, j);
  return { type: 'number', start: i, end: j, text, value: Number(text) };
}

/** A `quote`-delimited run starting at `i`, with doubled quotes unescaped. */
function scanQuoted(src: string, i: number, quote: string): { value: string; end: number } {
  let j = i + 1;
  let out = '';
  while (j < src.length) {
    if (src[j] === quote) {
      if (j + 1 < src.length && src[j + 1] === quote) {
        out += quote;
        j += 2;
        continue;
      }
      return { value: out, end: j + 1 };
    }
    out += src[j];
    j += 1;
  }
  throw new FormulaError('#ERROR!');
}

/** An identifier, function name, or (possibly `$`-marked) reference. */
function scanIdentifier(src: string, i: number, ch: string): Token {
  // Most names are ASCII letters and digits only, and end where they do.
  let plain = i;
  while (IN_NAME[src.charCodeAt(plain)] === InName.letter) plain++;
  const letters = plain - i;
  while (IN_NAME[src.charCodeAt(plain)] === InName.letter || IN_NAME[src.charCodeAt(plain)] === InName.part) {
    plain++;
  }
  const next = src.charCodeAt(plain);
  if (letters > 0 && (plain === src.length || (IN_NAME[next] === InName.no && next !== DOLLAR))) {
    return { type: 'ident', start: i, end: plain, text: src.slice(i, plain) };
  }
  // `$`-marked references tokenize as one ident-shaped token so absolute
  // and mixed forms ($A$1, $A1, A$1) and `$`-marked span endpoints ($A,
  // $1) survive as single units; plain identifiers fall through below.
  DOLLAR_REF_TOKEN.lastIndex = i;
  const m = DOLLAR_REF_TOKEN.exec(src);
  if (m) {
    return { type: 'ident', start: i, end: i + m[0].length, text: m[0] };
  }
  if (ch === '$') {
    throw new FormulaError('#ERROR!');
  }
  // A dot continues a name only when more of it follows, so the dotted
  // function names (MODE.SNGL, T.DIST.2T) are one token.
  NAME_PART.lastIndex = i;
  const text = NAME_PART.exec(src)![0];
  return { type: 'ident', start: i, end: i + text.length, text };
}
