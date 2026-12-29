// SPDX-License-Identifier: MIT
/** The recursive-descent formula parser (grammar in `./index.ts`). */
import type { AstNode, CellsNode, Parameter, RefNode } from './ast';
import { lookupFunction } from './functions';
import {
  type CellRefEx,
  isFormula,
  parseRefEx,
  parseWholeColumn,
  parseWholeRowEx,
  type SpanEnd,
} from './refs';
import { withSumRange } from './sum-range';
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
} from './value';

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

/** Which blank rows and columns `TRIMRANGE` leaves out for a colon with a dot: those ahead, those after, or both. */
const TRIMMED_ENDS: Readonly<Record<string, number>> = { '.:': 1, ':.': 2, '.:.': 3 };

/** The cells from one end to another as the colon between them asks for them. */
function trimmed(cells: AstNode, colon: Token): AstNode {
  const ends = TRIMMED_ENDS[colon.text];
  const by: AstNode = { kind: 'number', value: ends };
  return ends ? { kind: 'call', name: 'TRIMRANGE', args: [cells, by, by] } : cells;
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

/** Whether a workbook has a name, of the worksheet `sheet` where one is written before it. */
export type IsName = (name: string, sheet: string | undefined) => boolean;

const anyName: IsName = () => true;

/**
 * Parse a formula string (must start with '='). Never throws. A name that is
 * not explained in the formula makes it `#NAME?`, unless `isName` knows it.
 */
export function parseFormula(src: string, isName?: IsName): ParseResult {
  return parse(src, { isName });
}

/**
 * Whether `src` is a complete formula once names it uses are taken on trust:
 * a function or a defined name this app does not have counts as one that
 * another application may. It is how a formula that cannot be computed here
 * is told from text that is no formula anywhere (the XLSX writer).
 */
export function isFormulaSyntax(src: string): boolean {
  return parse(src, { isName: anyName }).ok;
}

/**
 * {@link parseFormula} with any name in it, also reporting every relative row
 * number in source order: what `./template.ts` needs to tell that two formulas
 * in one column are the same formula written for different rows.
 */
export function parseFormulaSlots(src: string): { parsed: ParseResult; slots: RowSlot[] } {
  const slots: RowSlot[] = [];
  const parsed = parse(src, { slots, isName: anyName });
  return { parsed, slots: parsed.ok ? slots : [] };
}

/** {@link parseFormula}, also reporting where in the source each range and name is written, with its worksheet. */
export function parseFormulaPlaces(
  src: string,
  isName?: IsName,
): {
  parsed: ParseResult;
  places: ReadonlyMap<AstNode, RowSlot>;
} {
  const places = new Map<AstNode, RowSlot>();
  return { parsed: parse(src, { places, isName }), places };
}

/** What a parser is asked for beyond the formula's tree. */
interface ParserOptions {
  /** Filled with where each relative row is written. */
  readonly slots?: RowSlot[];
  /** Accepts a name the formula does not explain. */
  readonly isName?: IsName;
  /** Filled with where each range and each name is written (see {@link parseFormulaPlaces}). */
  readonly places?: Map<AstNode, RowSlot>;
}

function parse(src: string, options: ParserOptions): ParseResult {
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
  const parser = new Parser(tokens, options);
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

/** Nodes that stand for cells, or can: `#`, `:` and a space work on these. */
const NAMES_CELLS: ReadonlySet<AstNode['kind']> = new Set<AstNode['kind']>([
  'ref',
  'range',
  'colrange',
  'rowrange',
  'sheets',
  'union',
  'intersection',
  'span',
  'spill',
  'name',
  'named',
  'let',
  'call',
  'error',
]);

/** Nodes that can come to a function. */
const CAN_BE_CALLED: ReadonlySet<AstNode['kind']> = new Set<AstNode['kind']>([
  'lambda',
  'apply',
  'name',
  'named',
  'let',
  'call',
]);

class Parser {
  private pos = 0;
  /** The variables that can be used here, in upper case. */
  private readonly names: string[] = [];

  constructor(
    private readonly tokens: Token[],
    private readonly options: ParserOptions,
  ) {}

  /** The node of a name the formula does not explain. */
  private named(name: string, sheet?: string): AstNode {
    if (!this.options.isName?.(name, sheet)) {
      throw new FormulaError('#NAME?');
    }
    return sheet === undefined ? { kind: 'named', name } : { kind: 'named', name, sheet };
  }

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
      this.options.slots?.push({ start: token.end + 1 - String(ref.row + 1).length, end: token.end + 1 });
    }
    return node;
  }

  /** One end of a whole-row range (`1`, `$10`), recording a relative row's place in the source. */
  private wholeRow(token: Token): SpanEnd | null {
    const row = token.type === 'number' || token.type === 'ident' ? parseWholeRowEx(token.text) : null;
    if (row && !row.abs) {
      this.options.slots?.push({ start: token.start + 1, end: token.end + 1 });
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
    const single = this.nextIsOp('@');
    if (single) {
      this.next();
    }
    let node = this.parseCells(depth + 1);
    if (single) {
      node = { kind: 'single', operand: node };
    }
    // Bounded like nesting, so a long run of `%` cannot build an unboundedly deep tree.
    for (let count = depth + 1; this.nextIsOp('%'); count++) {
      this.checkDepth(count);
      this.next();
      node = { kind: 'unary', op: '%', operand: node };
    }
    return node;
  }

  /** A value, or cells named by several references: those with a space between them have to have them in common. */
  private parseCells(depth: number): AstNode {
    let left = this.parseSpan(depth);
    while (NAMES_CELLS.has(left.kind) && this.nextIsApart()) {
      left = { kind: 'intersection', left, right: this.parseSpan(depth) };
    }
    return left;
  }

  /** Whether the next token begins a reference after a space, with no operator. */
  private nextIsApart(): boolean {
    const token = this.peek();
    return (
      token !== null &&
      (token.type === 'ident' || token.type === 'sheetname' || token.type === 'lparen') &&
      token.start > this.tokens[this.pos - 1].end
    );
  }

  /** What can follow a value at once: the `#` of filled cells, a range to a cell that is worked out, a call. */
  private parseSpan(depth: number): AstNode {
    let node = this.parsePrimary(depth);
    // Bounded like nesting (see `%` in parseFactor).
    for (let count = depth + 1; ; count++) {
      this.checkDepth(count);
      const type = this.peek()?.type;
      if (type === 'hash' && NAMES_CELLS.has(node.kind)) {
        this.next();
        node = { kind: 'spill', anchor: node };
      } else if (type === 'colon' && NAMES_CELLS.has(node.kind)) {
        const colon = this.next();
        node = trimmed({ kind: 'span', from: node, to: this.parsePrimary(depth) }, colon);
      } else if (type === 'lparen' && CAN_BE_CALLED.has(node.kind) && !this.nextIsApart()) {
        this.next();
        node = { kind: 'apply', fn: node, args: this.parseArguments(depth) };
      } else {
        return node;
      }
    }
  }

  /** The cells after `Jan:Mar!`. */
  private parseSheets(first: string, last: string, depth: number): AstNode {
    const cells = this.parseSheetQualified('', depth) as CellsNode | { kind: 'named' };
    if (cells.kind === 'named') {
      throw new FormulaError('#ERROR!'); // a name is of one worksheet
    }
    delete cells.sheet;
    if (cells.kind === 'range') {
      delete cells.from.sheet;
    }
    return { kind: 'sheets', first, last, cells };
  }

  /**
   * Parse the reference that follows a worksheet qualifier (`Sheet1!`…):
   * a cell, a range, a whole-column range, or a whole-row range, all bound to
   * `sheet`.
   */
  private parseSheetQualified(sheet: string, depth: number): AstNode {
    this.checkDepth(depth);
    const token = this.next();
    // `Sheet1!1:10` — a whole-row range introduced by a plain number.
    if (token.type === 'number') {
      if (this.peek()?.type !== 'colon') {
        throw new FormulaError('#ERROR!');
      }
      return this.parseRowRangeEnd(this.wholeRow(token), sheet);
    }
    if (token.type !== 'ident') {
      throw new FormulaError('#ERROR!');
    }
    const nextToken = this.peek();
    const ref = parseRefEx(token.text);
    if (ref) {
      return this.cellOrRange(this.refNode(token, ref, sheet), sheet);
    }
    // `Sheet1!A:C`
    const col = parseWholeColumn(token.text);
    if (col !== null && nextToken && nextToken.type === 'colon') {
      return this.parseColumnRangeEnd(col, sheet);
    }
    // `Sheet1!$1:10`
    const row = parseWholeRowEx(token.text);
    if (row !== null && row.abs && nextToken && nextToken.type === 'colon') {
      return this.parseRowRangeEnd(row, sheet);
    }
    if (token.text.includes('$')) {
      throw new FormulaError('#ERROR!');
    }
    return this.named(token.text, sheet);
  }

  /** A cell, with the end of the range it begins, if any. */
  private cellOrRange(from: RefNode, sheet?: string): AstNode {
    const colon = this.peek();
    const to = this.rangeEnd();
    const range: CellsNode | null = to && { kind: 'range', from, to, ...(sheet !== undefined && { sheet }) };
    return range ? trimmed(range, colon!) : from;
  }

  /** The `:B2` after a cell, or null where something else follows (`:INDEX(…)` is no cell). */
  private rangeEnd(): RefNode | null {
    const [colon, end, after] = this.tokens.slice(this.pos, this.pos + 3);
    const ref = colon?.type === 'colon' && end?.type === 'ident' ? parseRefEx(end.text) : null;
    if (!ref || after?.type === 'lparen' || after?.type === 'bang') {
      return null;
    }
    this.pos += 2;
    return this.refNode(end, ref);
  }

  private parsePrimary(depth: number): AstNode {
    this.checkDepth(depth);
    const first = this.pos;
    const node = this.readPrimary(depth);
    const { places } = this.options;
    const cells = (node.kind === 'call' && node.args[0]) || node; // the cells of `A1:.C9`
    if (places && /range$|^named$|^function$/.test(cells.kind) && !places.has(cells)) {
      const { start } = this.tokens[first];
      places.set(cells, { start: start + 1, end: this.tokens[this.pos - 1].end + 1 });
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
        const parts = [inner];
        while (this.peek()?.type === 'comma' && NAMES_CELLS.has(inner.kind)) {
          this.next();
          parts.push(this.parseCells(depth + 1));
          if (parts.length > MAX_FUNCTION_ARGS) {
            throw new FormulaError('#ERROR!');
          }
        }
        this.expect('rparen');
        return parts.length > 1 ? { kind: 'union', parts } : inner;
      }
      case 'lbrace':
        return this.parseArray();
      case 'sheetname':
        // A quoted worksheet name is only meaningful as a cross-sheet prefix.
        this.expect('bang');
        return this.parseQuotedSheet(token.value as string, depth + 1);
      case 'ident':
        return this.parseIdentifier(token, depth);
      default:
        throw new FormulaError('#ERROR!');
    }
  }

  /** The cells after a quoted name: of one worksheet, or (`'Jan 1:Mar 1'`) of all from one to another. */
  private parseQuotedSheet(name: string, depth: number): AstNode {
    const [first, last, more] = name.split(':');
    if (more !== undefined || first === '' || last === '') {
      throw new FormulaError('#ERROR!');
    }
    return last === undefined ? this.parseSheetQualified(name, depth) : this.parseSheets(first, last, depth);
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
    const upper = token.text.toUpperCase();
    if (this.names.includes(upper)) {
      return { kind: 'name', name: upper };
    }
    if (nextToken?.type === 'lparen') {
      this.next();
      return this.parseCall(upper, depth);
    }
    // Boolean literals. They are ordinary identifiers to the tokenizer and
    // are not valid cell references, so recognising them here is what lets
    // `=VLOOKUP(A1, B1:D9, 3, FALSE)` and `=UNIQUE(A1:C9, FALSE)` be
    // written the conventional way instead of with 0 and 1.
    if (upper === 'TRUE' || upper === 'FALSE') {
      return { kind: 'boolean', value: upper === 'TRUE' };
    }
    const followedByColon = nextToken?.type === 'colon';
    const ref = parseRefEx(token.text);
    if (ref) {
      return this.cellOrRange(this.refNode(token, ref));
    }
    const [, last, bang] = this.tokens.slice(this.pos, this.pos + 3);
    if (followedByColon && last?.type === 'ident' && bang?.type === 'bang') {
      this.pos += 3;
      return this.parseSheets(token.text, last.text, depth + 1);
    }
    // A whole-column range such as A:A, A:C, or $A:$C.
    const col = parseWholeColumn(token.text);
    if (col !== null && followedByColon) {
      return this.parseColumnRangeEnd(col);
    }
    // A whole-row range starting with a `$`-marked row, e.g. $1:10.
    const row = parseWholeRowEx(token.text);
    if (row !== null && row.abs && followedByColon) {
      return this.parseRowRangeEnd(row);
    }
    if (lookupFunction(upper) && this.isArgument()) {
      return { kind: 'function', name: upper };
    }
    return this.named(token.text);
  }

  /** Whether the token just read is a whole argument that comes after others, or the first of functions put together. */
  private isArgument(): boolean {
    const [called, before] = this.tokens.slice(Math.max(0, this.pos - 3), this.pos - 1);
    const after = this.peek()?.type;
    const isFirst = before?.type === 'lparen' && called.type === 'ident' && /^[hv]stack$/i.test(called.text);
    return (before?.type === 'comma' || isFirst) && (after === 'comma' || after === 'rparen');
  }

  /** `LET(name, value, …, result)`, after its opening parenthesis. */
  private parseLet(depth: number): AstNode {
    const known = this.names.length;
    const names: string[] = [];
    const values: AstNode[] = [];
    for (let name = this.variable(); name !== null; name = this.variable()) {
      if (names.length * 2 >= MAX_FUNCTION_ARGS) {
        throw new FormulaError('#ERROR!');
      }
      values.push(this.parseExpr(depth + 1));
      this.expect('comma');
      names.push(name.name);
      this.names.push(name.name);
    }
    const body = this.parseExpr(depth + 1);
    this.expect('rparen');
    this.names.length = known;
    if (names.length === 0) {
      throw new FormulaError('#ERROR!');
    }
    return { kind: 'let', names, values, body };
  }

  /** `LAMBDA(name, …, result)`, after its opening parenthesis. */
  private parseLambda(depth: number): AstNode {
    const known = this.names.length;
    const params: Parameter[] = [];
    for (let param = this.variable(); param !== null; param = this.variable()) {
      if (
        params.length >= MAX_FUNCTION_ARGS - 1 ||
        (!param.optional && params[params.length - 1]?.optional)
      ) {
        throw new FormulaError('#ERROR!');
      }
      params.push(param);
      this.names.push(param.name);
    }
    const body = this.parseExpr(depth + 1);
    this.expect('rparen');
    this.names.length = known;
    return { kind: 'lambda', params, body };
  }

  /** The variable named here and the comma after it, or null when an expression follows. */
  private variable(): Parameter | null {
    const [token, comma] = [this.peek(), this.tokens[this.pos + 1]];
    const optional = token?.type === 'optional';
    if (!token || comma?.type !== 'comma' || (token.type !== 'ident' && !optional)) {
      return null;
    }
    const text = optional ? String(token.value) : token.text;
    if (parseRefEx(text) || /^(?:TRUE|FALSE)$|[$\\]/i.test(text)) {
      throw new FormulaError('#ERROR!'); // it would read as something else
    }
    this.pos += 2;
    return { name: text.toUpperCase(), optional };
  }

  /** The `:end` of a whole-row range whose start row is `fromRow` (null when invalid). */
  private parseRowRangeEnd(fromRow: SpanEnd | null, sheet?: string): AstNode {
    const colon = this.next();
    return trimmed(this.rowRange(fromRow, this.wholeRow(this.next()), sheet), colon);
  }

  /** The `:end` of a whole-column range that starts with the column `fromCol`. */
  private parseColumnRangeEnd(fromCol: number, sheet?: string): AstNode {
    const colon = this.next();
    const toCol = parseWholeColumn(this.expect('ident').text);
    if (toCol === null) {
      throw new FormulaError('#ERROR!');
    }
    return trimmed({ kind: 'colrange', fromCol, toCol, ...(sheet !== undefined && { sheet }) }, colon);
  }

  /** A list of arguments, after its opening parenthesis. */
  private parseArguments(depth: number): AstNode[] {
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
    return args;
  }

  /** A function call, after its opening parenthesis. */
  private parseCall(name: string, depth: number): AstNode {
    if (name === 'LET') {
      return this.parseLet(depth);
    }
    if (name === 'LAMBDA') {
      return this.parseLambda(depth);
    }
    const { start, end } = this.tokens[this.pos - 2];
    const args = this.parseArguments(depth);
    if ((name === 'TRUE' || name === 'FALSE') && args.length === 0) {
      return { kind: 'boolean', value: name === 'TRUE' }; // `TRUE()` is another way to write it
    }
    const fn = lookupFunction(name);
    if (!fn) {
      const called = this.named(name);
      this.options.places?.set(called, { start: start + 1, end: end + 1 });
      return { kind: 'apply', fn: called, args };
    }
    // Arity is registry-driven: a wrong argument count is a structural
    // error, reported at parse time so the cell shows it immediately.
    if (args.length < fn.minArgs || args.length > fn.maxArgs) {
      throw new FormulaError('#ERROR!');
    }
    return { kind: 'call', name, args: this.options.places ? args : withSumRange(name, args) };
  }
}
