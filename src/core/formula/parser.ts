// SPDX-License-Identifier: MIT
/**
 * The recursive-descent formula parser (grammar in `./index.ts`) and
 * function-name completion.
 */
import { FUNCTION_INFOS, type FunctionInfo, lookupFunction } from './functions';
import {
  type CellRefEx,
  isFormula,
  parseRefEx,
  parseWholeColumn,
  parseWholeRowEx,
  type SpanEnd,
} from './refs';
import { FormulaError, MAX_PARSE_DEPTH, type Token, tokenize, type TokenType } from './tokenizer';
import {
  booleanValue,
  type ErrorCode,
  errorValue,
  type FormulaValue,
  makeGrid,
  MAX_FORMULA_LENGTH,
  MAX_FUNCTION_ARGS,
  numberValue,
  textValue,
  type ValueGrid,
} from './value';

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

interface RefNode {
  kind: 'ref';
  row: number;
  col: number;
  /**
   * Worksheet-qualified reference (`Sheet1!A1`): the target worksheet's name.
   * Absent for an ordinary reference, which resolves against the current
   * worksheet. Resolution is workbook-provided (see EvalContext.getSheetCell);
   * an unresolvable name evaluates to #REF!.
   */
  sheet?: string;
  /**
   * Present when the row is written with a `$` (`A$1`). It never changes which
   * cell is read here; it marks the row as fixed when one parsed formula is
   * evaluated for another row of the same column (see `./template.ts`).
   */
  absRow?: true;
}

export type AstNode =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  /** The `TRUE` / `FALSE` literals. */
  | { kind: 'boolean'; value: boolean }
  | RefNode
  | { kind: 'range'; from: RefNode; to: RefNode; sheet?: string }
  /** Whole-column range (e.g. A:C); bounded to the used grid at evaluation. */
  | { kind: 'colrange'; fromCol: number; toCol: number; sheet?: string }
  /** Whole-row range (e.g. 1:10); bounded to the used grid at evaluation. */
  | { kind: 'rowrange'; fromRow: number; toRow: number; sheet?: string; absFrom?: true; absTo?: true }
  /** A sign before its operand, or `%` after it (`50%` is 0.5). */
  | { kind: 'unary'; op: '+' | '-' | '%'; operand: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'call'; name: string; args: AstNode[] }
  /**
   * An empty argument slot (`XLOOKUP(a, b, c, , 2)`). It evaluates to the
   * blank value, and functions can tell it apart from an explicitly written
   * blank through {@link FnArg.isOmitted} so an omitted optional argument
   * still means "use the default".
   */
  | { kind: 'blank' }
  /** An array written out: `{1,2;3,4}` is two rows of two values. */
  | { kind: 'array'; grid: ValueGrid }
  | { kind: 'error'; code: ErrorCode };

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
 * their order, then the rest by name.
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
    f.name === upper ? -1 : (COMMON_RANK.get(f.name) ?? COMMON_FUNCTIONS.length);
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
 * optional ones at the end (`[sort_index], [is_ascending]`), else the last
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

export type ParseResult = { ok: true; ast: AstNode } | { ok: false; code: ErrorCode };

/**
 * Where a relative row number (one written without `$`) or a range sits in a
 * formula's source: the offsets `[start, end)` of its digits, or of its text.
 */
export interface RowSlot {
  start: number;
  end: number;
}

/** Parse a formula string (must start with '='). Never throws. */
export function parseFormula(src: string): ParseResult {
  return parse(src);
}

/**
 * Whether `src` is a complete formula once names it uses are taken on trust:
 * a function or a defined name this app does not have counts as one that
 * another application may. It is how a formula that cannot be computed here
 * is told from text that is no formula anywhere (the XLSX writer).
 */
export function isFormulaSyntax(src: string): boolean {
  return parse(src, undefined, true).ok;
}

/**
 * {@link parseFormula}, also reporting every relative row number in source
 * order — what `./template.ts` needs to tell that two formulas in one column
 * are the same formula written for different rows.
 */
export function parseFormulaSlots(src: string): { parsed: ParseResult; slots: RowSlot[] } {
  const slots: RowSlot[] = [];
  const parsed = parse(src, slots);
  return { parsed, slots: parsed.ok ? slots : [] };
}

/** {@link parseFormula}, also reporting where in the source each range is written, with its worksheet. */
export function parseFormulaPlaces(src: string): {
  parsed: ParseResult;
  places: ReadonlyMap<AstNode, RowSlot>;
} {
  const places = new Map<AstNode, RowSlot>();
  return { parsed: parse(src, undefined, false, places), places };
}

function parse(src: string, slots?: RowSlot[], anyName = false, places?: Map<AstNode, RowSlot>): ParseResult {
  if (!isFormula(src)) {
    return { ok: false, code: '#ERROR!' };
  }
  if (src.length > MAX_FORMULA_LENGTH) {
    return { ok: false, code: '#ERROR!' };
  }
  let tokens: Token[];
  try {
    tokens = tokenize(src.slice(1));
  } catch (err) {
    return { ok: false, code: err instanceof FormulaError ? err.code : '#ERROR!' };
  }
  if (tokens.length === 0) {
    return { ok: false, code: '#ERROR!' };
  }
  const parser = new Parser(tokens, slots, anyName, places);
  try {
    const ast = parser.parseExpr(0);
    if (!parser.atEnd()) {
      return { ok: false, code: '#ERROR!' };
    }
    return { ok: true, ast };
  } catch (err) {
    return { ok: false, code: err instanceof FormulaError ? err.code : '#ERROR!' };
  }
}

class Parser {
  private pos = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly slots?: RowSlot[],
    /** Accept a name this app does not know (see {@link isFormulaSyntax}). */
    private readonly anyName = false,
    /** Filled with where each range is written (see {@link parseFormulaPlaces}). */
    private readonly places?: Map<AstNode, RowSlot>,
  ) {}

  /** The node for a cell reference token, recording a relative row's place in the source. */
  private refNode(token: Token, ref: CellRefEx, sheet?: string): RefNode {
    const node: RefNode = { kind: 'ref', row: ref.row, col: ref.col };
    if (sheet !== undefined) {
      node.sheet = sheet;
    }
    if (ref.absRow) {
      node.absRow = true;
    } else {
      // Token offsets are relative to the text after the leading `=`.
      this.slots?.push({ start: token.end + 1 - String(ref.row + 1).length, end: token.end + 1 });
    }
    return node;
  }

  /** One end of a whole-row range (`1`, `$10`), recording a relative row's place in the source. */
  private wholeRow(token: Token): SpanEnd | null {
    const row = token.type === 'number' || token.type === 'ident' ? parseWholeRowEx(token.text) : null;
    if (row && !row.abs) {
      this.slots?.push({ start: token.start + 1, end: token.end + 1 });
    }
    return row;
  }

  /** A whole-row range node from its two ends (either may have failed to parse). */
  private rowRange(from: SpanEnd | null, to: SpanEnd | null, sheet?: string): AstNode {
    if (from === null || to === null) {
      throw new FormulaError('#ERROR!');
    }
    const node: AstNode = { kind: 'rowrange', fromRow: from.index, toRow: to.index };
    if (sheet !== undefined) {
      node.sheet = sheet;
    }
    if (from.abs) {
      node.absFrom = true;
    }
    if (to.abs) {
      node.absTo = true;
    }
    return node;
  }

  atEnd(): boolean {
    return this.pos >= this.tokens.length;
  }

  private peek(): Token | null {
    return this.tokens[this.pos] ?? null;
  }

  private next(): Token {
    const token = this.tokens[this.pos];
    if (!token) {
      throw new FormulaError('#ERROR!');
    }
    this.pos += 1;
    return token;
  }

  private expect(type: TokenType): Token {
    const token = this.next();
    if (token.type !== type) {
      throw new FormulaError('#ERROR!');
    }
    return token;
  }

  /** Shared recursion-depth guard for every recursive-descent parse method. */
  private checkDepth(depth: number): void {
    if (depth > MAX_PARSE_DEPTH) {
      throw new FormulaError('#ERROR!');
    }
  }

  parseExpr(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseConcat(depth + 1);
    for (;;) {
      const token = this.peek();
      if (!token || token.type !== 'op' || !['=', '<>', '<', '>', '<=', '>='].includes(token.text)) {
        return left;
      }
      this.next();
      const right = this.parseConcat(depth + 1);
      left = { kind: 'binary', op: token.text, left, right };
    }
  }

  /** Text joining with `&`: binds more loosely than `+ -`, more tightly than comparisons. */
  private parseConcat(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseAdditive(depth + 1);
    for (;;) {
      const token = this.peek();
      if (!token || token.type !== 'op' || token.text !== '&') {
        return left;
      }
      this.next();
      const right = this.parseAdditive(depth + 1);
      left = { kind: 'binary', op: token.text, left, right };
    }
  }

  private parseAdditive(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseTerm(depth + 1);
    for (;;) {
      const token = this.peek();
      if (!token || token.type !== 'op' || (token.text !== '+' && token.text !== '-')) {
        return left;
      }
      this.next();
      const right = this.parseTerm(depth + 1);
      left = { kind: 'binary', op: token.text, left, right };
    }
  }

  private parseTerm(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parsePower(depth + 1);
    for (;;) {
      const token = this.peek();
      if (!token || token.type !== 'op' || (token.text !== '*' && token.text !== '/')) {
        return left;
      }
      this.next();
      const right = this.parsePower(depth + 1);
      left = { kind: 'binary', op: token.text, left, right };
    }
  }

  /**
   * `^`, read from left to right (`2^3^2` is 64), with a sign binding more
   * tightly than it does (`-2^2` is 4): both as conventional spreadsheets do.
   * It passes its own depth on, so a formula may nest as deep as it could
   * before this operator existed.
   */
  private parsePower(depth: number): AstNode {
    let left = this.parseFactor(depth);
    while (this.nextIsOp('^')) {
      this.next();
      left = { kind: 'binary', op: '^', left, right: this.parseFactor(depth) };
    }
    return left;
  }

  private nextIsOp(text: string): boolean {
    const token = this.peek();
    return token !== null && token.type === 'op' && token.text === text;
  }

  private parseFactor(depth: number): AstNode {
    this.checkDepth(depth);
    const token = this.peek();
    if (token && token.type === 'op' && (token.text === '+' || token.text === '-')) {
      this.next();
      return { kind: 'unary', op: token.text as '+' | '-', operand: this.parseFactor(depth + 1) };
    }
    let node = this.parsePrimary(depth + 1);
    // Bounded like nesting, so a long run of `%` cannot build an unboundedly deep tree.
    for (let count = depth + 1; this.nextIsOp('%'); count++) {
      this.checkDepth(count);
      this.next();
      node = { kind: 'unary', op: '%', operand: node };
    }
    return node;
  }

  /**
   * Parse the reference that follows a worksheet qualifier (`Sheet1!`…):
   * a cell, a range, a whole-column range, or a whole-row range, all bound to
   * `sheet`. A second qualifier inside a range (`Sheet1!A1:Sheet2!B2`, a "3D"
   * range) is deliberately not supported: the endpoint fails to parse as a
   * reference and the formula resolves to #ERROR! rather than guessing.
   */
  private parseSheetQualified(sheet: string, depth: number): AstNode {
    this.checkDepth(depth);
    const token = this.next();
    // `Sheet1!1:10` — a whole-row range introduced by a plain number.
    if (token.type === 'number') {
      if (this.peek()?.type !== 'colon') {
        throw new FormulaError('#ERROR!');
      }
      const fromRow = this.wholeRow(token);
      this.next(); // colon
      return this.rowRange(fromRow, this.wholeRow(this.next()), sheet);
    }
    if (token.type !== 'ident') {
      throw new FormulaError('#ERROR!');
    }
    const nextToken = this.peek();
    const ref = parseRefEx(token.text);
    if (ref) {
      const refNode = this.refNode(token, ref, sheet);
      if (nextToken && nextToken.type === 'colon') {
        this.next();
        const endToken = this.expect('ident');
        const endRef = parseRefEx(endToken.text);
        if (!endRef) {
          throw new FormulaError('#ERROR!');
        }
        return { kind: 'range', from: refNode, to: this.refNode(endToken, endRef), sheet };
      }
      return refNode;
    }
    // `Sheet1!A:C`
    const col = parseWholeColumn(token.text);
    if (col !== null && nextToken && nextToken.type === 'colon') {
      this.next();
      const endToken = this.expect('ident');
      const endCol = parseWholeColumn(endToken.text);
      if (endCol === null) {
        throw new FormulaError('#ERROR!');
      }
      return { kind: 'colrange', fromCol: col, toCol: endCol, sheet };
    }
    // `Sheet1!$1:10`
    const row = parseWholeRowEx(token.text);
    if (row !== null && row.abs && nextToken && nextToken.type === 'colon') {
      this.next();
      return this.rowRange(row, this.wholeRow(this.next()), sheet);
    }
    throw new FormulaError('#ERROR!');
  }

  private parsePrimary(depth: number): AstNode {
    this.checkDepth(depth);
    const first = this.pos;
    const node = this.readPrimary(depth);
    if (this.places && /range$/.test(node.kind) && !this.places.has(node)) {
      const { start } = this.tokens[first];
      this.places.set(node, { start: start + 1, end: this.tokens[this.pos - 1].end + 1 });
    }
    return node;
  }

  private readPrimary(depth: number): AstNode {
    const token = this.next();
    switch (token.type) {
      case 'number':
        // A whole-row range such as 1:1, 2:10, or 1:$10.
        if (this.peek()?.type === 'colon') {
          return this.parseRowRangeEnd(this.wholeRow(token));
        }
        return { kind: 'number', value: token.value as number };
      case 'string':
        return { kind: 'string', value: token.value as string };
      case 'error':
        return { kind: 'error', code: token.text as ErrorCode };
      case 'lparen': {
        const inner = this.parseExpr(depth + 1);
        this.expect('rparen');
        return inner;
      }
      case 'lbrace':
        return this.parseArray();
      case 'sheetname':
        // A quoted worksheet name is only meaningful as a cross-sheet prefix.
        this.expect('bang');
        return this.parseSheetQualified(token.value as string, depth + 1);
      case 'ident':
        return this.parseIdentifier(token, depth);
      default:
        throw new FormulaError('#ERROR!');
    }
  }

  /**
   * An array written out, after its `{`: values with `,` between columns and
   * `;` between rows. Only values may stand in it, and its rows are of one
   * length.
   */
  private parseArray(): AstNode {
    const rows: FormulaValue[][] = [[]];
    for (;;) {
      rows[rows.length - 1].push(this.parseArrayValue());
      const separator = this.next();
      if (separator.type === 'rbrace') {
        break;
      }
      if (separator.type === 'semicolon') {
        rows.push([]);
      } else if (separator.type !== 'comma') {
        throw new FormulaError('#ERROR!');
      }
    }
    if (rows.some((row) => row.length !== rows[0].length)) {
      throw new FormulaError('#ERROR!');
    }
    return { kind: 'array', grid: makeGrid(rows) };
  }

  private parseArrayValue(): FormulaValue {
    if (this.nextIsOp('-')) {
      this.next();
      return numberValue(-Number(this.expect('number').value));
    }
    const token = this.next();
    switch (token.type) {
      case 'number':
        return numberValue(Number(token.value));
      case 'string':
        return textValue(String(token.value));
      case 'error':
        return errorValue(token.text as ErrorCode);
      case 'ident':
        if (/^(?:TRUE|FALSE)$/i.test(token.text)) {
          return booleanValue(token.text.toUpperCase() === 'TRUE');
        }
    }
    throw new FormulaError('#ERROR!');
  }

  /** An identifier: a sheet prefix, a function call, a boolean, or a reference. */
  private parseIdentifier(token: Token, depth: number): AstNode {
    const nextToken = this.peek();
    // `Name!` can only introduce a cross-sheet reference, so an identifier
    // directly followed by `!` is an unquoted worksheet name.
    if (nextToken?.type === 'bang') {
      this.next();
      return this.parseSheetQualified(token.text, depth + 1);
    }
    if (nextToken?.type === 'lparen') {
      this.next();
      return this.parseCall(token.text.toUpperCase(), depth);
    }
    // Boolean literals. They are ordinary identifiers to the tokenizer and
    // are not valid cell references, so recognising them here is what lets
    // `=VLOOKUP(A1, B1:D9, 3, FALSE)` and `=SORT(A1:C9, 2, FALSE)` be
    // written the conventional way instead of with 0 and 1.
    const upperText = token.text.toUpperCase();
    if (upperText === 'TRUE' || upperText === 'FALSE') {
      return { kind: 'boolean', value: upperText === 'TRUE' };
    }
    const followedByColon = nextToken?.type === 'colon';
    const ref = parseRefEx(token.text);
    if (ref) {
      const refNode = this.refNode(token, ref);
      if (!followedByColon) {
        return refNode;
      }
      this.next();
      const endToken = this.expect('ident');
      const endRef = parseRefEx(endToken.text);
      if (!endRef) {
        throw new FormulaError('#ERROR!');
      }
      return { kind: 'range', from: refNode, to: this.refNode(endToken, endRef) };
    }
    // A whole-column range such as A:A, A:C, or $A:$C.
    const col = parseWholeColumn(token.text);
    if (col !== null && followedByColon) {
      this.next();
      const endCol = parseWholeColumn(this.expect('ident').text);
      if (endCol === null) {
        throw new FormulaError('#ERROR!');
      }
      return { kind: 'colrange', fromCol: col, toCol: endCol };
    }
    // A whole-row range starting with a `$`-marked row, e.g. $1:10.
    const row = parseWholeRowEx(token.text);
    if (row !== null && row.abs && followedByColon) {
      return this.parseRowRangeEnd(row);
    }
    if (this.anyName && !followedByColon) {
      return { kind: 'error', code: '#NAME?' };
    }
    throw new FormulaError('#NAME?');
  }

  /** The `:end` of a whole-row range whose start row is `fromRow` (null when invalid). */
  private parseRowRangeEnd(fromRow: SpanEnd | null): AstNode {
    this.next(); // colon
    return this.rowRange(fromRow, this.wholeRow(this.next()));
  }

  /** A function call's argument list, after its opening parenthesis. */
  private parseCall(name: string, depth: number): AstNode {
    const args: AstNode[] = [];
    if (this.peek()?.type === 'rparen') {
      this.next();
    } else {
      for (;;) {
        // An empty slot between separators is an omitted optional
        // argument (`XLOOKUP(a, b, c, , 2)`), not a syntax error.
        const ahead = this.peek();
        if (ahead && (ahead.type === 'comma' || ahead.type === 'rparen')) {
          args.push({ kind: 'blank' });
        } else {
          args.push(this.parseExpr(depth + 1));
        }
        if (args.length > MAX_FUNCTION_ARGS) {
          throw new FormulaError('#ERROR!');
        }
        const sep = this.next();
        if (sep.type === 'rparen') {
          break;
        }
        if (sep.type !== 'comma') {
          throw new FormulaError('#ERROR!');
        }
      }
    }
    if ((name === 'TRUE' || name === 'FALSE') && args.length === 0) {
      return { kind: 'boolean', value: name === 'TRUE' }; // `TRUE()` is another way to write it
    }
    const fn = lookupFunction(name);
    if (!fn && this.anyName) {
      return { kind: 'error', code: '#NAME?' };
    }
    if (!fn) {
      throw new FormulaError('#NAME?');
    }
    // Arity is registry-driven: a wrong argument count is a structural
    // error, reported at parse time so the cell shows it immediately.
    if (args.length < fn.minArgs || args.length > fn.maxArgs) {
      throw new FormulaError('#ERROR!');
    }
    return { kind: 'call', name, args };
  }
}
