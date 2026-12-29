// SPDX-License-Identifier: MIT
/**
 * A formula as an `.xlsx` file writes it, rewritten the way the app writes
 * the same formula: storage prefixes dropped (`_xlfn.XLOOKUP`, `_xlpm.x`),
 * the operators that are stored as functions written as operators (`A1#`,
 * `@A1:A9`), worksheet names quoted, and table references written out as what
 * they stand for, since the app's formulas have none. So are the defined names
 * that the app could not work out.
 *
 * This only rewrites text. Whether the app can compute the result, and
 * computes the same value, is checked afterwards on the finished workbook.
 */
import {
  type AstNode,
  columnLabel,
  MAX_FORMULA_LENGTH,
  MAX_REF_COLUMN,
  parseFormula,
  type ParseResult,
  parseRefEx,
  parseWholeColumnEx,
  quoteSheetName,
  quoteSheetSpan,
} from '../../../formula';
import { lookupFunction } from '../../../formula/functions';
import { bareSheetAt, goesOn } from '../../../formula/refs';
import { canSpill } from '../../../formula/spill';
import { isNameText } from '../../../formula/names';
import { FormulaError } from '../../../formula/tokenizer';
import { LAST_ROW } from '../area';
import { asSingle } from '../single';

/** A table (`<table>` part): the rows and columns a structured reference names. */
export interface TableInfo {
  /** The worksheet it is on, by the name the app gives it. */
  sheet: string;
  top: number;
  left: number;
  bottom: number;
  right: number;
  headerRows: number;
  totalRows: number;
  /** Each column's place in the table, by its name in lower case. */
  columns: ReadonlyMap<string, number>;
}

/** The {@link TableInfo.columns} of a table whose columns have these names, in order. */
export function columnIndexes(names: readonly string[]): Map<string, number> {
  const indexes = new Map<string, number>();
  names.forEach((name, i) => {
    const key = name.toLowerCase();
    if (!indexes.has(key)) {
      indexes.set(key, i);
    }
  });
  return indexes;
}

/** What formulas in one worksheet may refer to. */
export interface FormulaScope {
  /** The worksheet the formula is on, by the name the app gives it. */
  sheet: string;
  /** The app's name for a worksheet of the file, or null when there is none. */
  sheetName(name: string): string | null;
  /** What a defined name stands for, as the file writes it, or null. */
  definedName(name: string): string | null;
  /**
   * What a name stands for that the workbook has, too, so that formulas go on
   * using it; null for any other. `sheet` is a worksheet written before it, by
   * the name the app gives it.
   */
  kept(name: string, sheet?: string): AstNode | null;
  /** A table by name. */
  table(name: string): TableInfo | null;
  /** The table a cell of the worksheet is in, which its formula need not name (`[Amount]`). */
  tableAt(row: number, col: number): TableInfo | null;
}

type FormulaFailure =
  /** It reads another file. */
  | 'external'
  /** It uses something the app's formulas do not have. */
  | 'unsupported';

export type FormulaTranslation =
  | {
      ok: true;
      src: string;
      /** It is the formula right above it filled down by one row (`formula-fill.ts`). */
      copied?: boolean;
      /** It has a defined name in it, or what one stands for. */
      named?: boolean;
      /** One of them can stand for several cells or values. */
      several?: boolean;
    }
  | { ok: false; reason: FormulaFailure };

class Untranslatable extends Error {
  constructor(readonly reason: FormulaFailure) {
    super(reason);
  }
}

const STORAGE_PREFIX = /^(?:_xlfn\.|_xlws\.|_xludf\.)+/i;
/** The marks of a variable, of one a `LAMBDA` can do without, and of a function given by its name. */
const VARIABLE = /^_xlpm\./i;
const OPTIONAL_VARIABLE = /^_xlop\./i;
const FUNCTION_BY_NAME = /^_xleta\./i;
/** Operators that are stored as functions, by what they come to here. */
const OPERATORS: Readonly<Record<string, (operand: string) => string>> = {
  ANCHORARRAY: (cell) => `${cell}#`,
  SINGLE: asSingle,
  _TRO_ALL: (cells) => asTrimmed(cells, '.:.', 3),
  _TRO_LEADING: (cells) => asTrimmed(cells, '.:', 1),
  _TRO_TRAILING: (cells) => asTrimmed(cells, ':.', 2),
};

/** Cells whose colon had a dot at the ends that leave out blank rows and columns (`A1:.C9`), as `colon` writes it. */
function asTrimmed(cells: string, colon: string, ends: number): string {
  const [, first, last] = /^(.*[^:]):([$\dA-Z]+)$/is.exec(cells) ?? [];
  return first !== undefined && !/[()"]/.test(cells)
    ? `${first}${colon}${last}`
    : `TRIMRANGE(${cells},${ends},${ends})`;
}

const WORD = /[\p{L}\p{N}\p{M}_.\\$?\u3005-\u3007\u30FB\u30FC\uFF65]+/uy;
/** The rest of `Jan:Mar!`, a range of worksheets, after its first name. */
const TO_SHEET = /:([\p{L}\p{N}\p{M}_.\\?\u3005-\u3007\u30FB\u30FC\uFF65]+)!/uy;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const ERROR_LITERAL = /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!)/iy;
/** What a file writes before a name of its own workbook where a worksheet has one of that name, too. */
const OWN_FILE = '[0]!';
/** What follows a link to another file (`[1]Sheet!A1`, `[1]!Name`), but not the brackets of a table. */
const LINKED = /[\p{L}\p{N}\p{M}_.\\$?'!\u3005-\u3007\u30FB\u30FC\uFF65]/uy;
/** What a defined name can be written out as without brackets around it. */
const STANDS_ALONE: ReadonlySet<string> = new Set([
  ...['ref', 'range', 'colrange', 'rowrange', 'sheets', 'union', 'spill', 'named'],
  ...['number', 'string', 'boolean', 'array', 'error', 'call', 'let', 'lambda'],
]);
/** Names inside names: enough for real workbooks, and a bound against a name that names itself. */
const MAX_NAME_DEPTH = 8;

/**
 * What the defined names stand for in formulas of one worksheet, worked out
 * once: names can stand for names, and a million cells can use the same one.
 */
const nameValues = new WeakMap<FormulaScope, Map<string, string | FormulaFailure>>();

/** Whether the brackets that end at `end` in `src` are a link to another file and not a table's. */
export function isLink(src: string, end: number): boolean {
  LINKED.lastIndex = end;
  return LINKED.test(src);
}

/**
 * Translate the formula `src` (as in `<f>`, without the leading `=`) of the
 * cell at `row`, `col`.
 */
export function translateFormula(
  src: string,
  scope: FormulaScope,
  row: number,
  col: number,
): FormulaTranslation {
  try {
    const translator = new Translator(scope, row, col);
    // Some software writes the `=` a cell shows, too.
    const formula = `=${translator.run(src.replace(/^\s*=/, ''), 0)}`;
    return formula.length <= MAX_FORMULA_LENGTH
      ? { ok: true, src: formula, named: translator.named, several: translator.several }
      : { ok: false, reason: 'unsupported' };
  } catch (err) {
    if (err instanceof Untranslatable) {
      return { ok: false, reason: err.reason };
    }
    if (err instanceof FormulaError) {
      return { ok: false, reason: 'unsupported' };
    }
    throw err;
  }
}

/** A translated formula, read: the names in it are those the workbook has. */
export const parseTranslated = (src: string, scope: FormulaScope): ParseResult =>
  parseFormula(src, (name, sheet) => scope.kept(name, sheet) !== null);

const writtenOut = new WeakMap<FormulaScope, FormulaScope>();

/** `scope` for what the app can only have as cells or values: every name in it is written out. */
export function withoutNames(scope: FormulaScope): FormulaScope {
  let own = writtenOut.get(scope);
  if (!own) writtenOut.set(scope, (own = { ...scope, kept: () => null }));
  return own;
}

/** A worksheet at `at` without the quotes it needs, of whose name the `number` or the `word` read there is only a part. */
function unquotedSheetAt(src: string, at: number, number: string | null, word: string | null): string | null {
  const isPart =
    number === null ? src.charCodeAt(at + (word?.length ?? 0)) > 127 : goesOn(src, at + number.length);
  return isPart ? bareSheetAt(src, at) : null;
}

class Translator {
  /** Set once the text depends on the cell the formula is in. */
  private movesWithCell = false;
  /** Set once a defined name was met. */
  named = false;
  /** Set once one was met that can stand for several cells or values. */
  several = false;
  /** The worksheet written before the word that comes next. */
  private on: string | undefined;

  constructor(
    private readonly scope: FormulaScope,
    private readonly row: number,
    private readonly col: number,
  ) {}

  run(src: string, depth: number): string {
    let out = '';
    let i = 0;
    const match = (re: RegExp): string | null => {
      re.lastIndex = i;
      const m = re.exec(src);
      return m ? m[0] : null;
    };
    while (i < src.length) {
      if (out.length > MAX_FORMULA_LENGTH) {
        throw new Untranslatable('unsupported'); // names inside names can grow without end
      }
      const ch = src[i];
      const on = this.on;
      this.on = undefined;
      if (ch === '"') {
        const end = closingQuote(src, i);
        out += src.slice(i, end);
        i = end;
        continue;
      }
      if (ch === "'") {
        const end = closingQuote(src, i);
        if (src[end] !== '!') {
          throw new Untranslatable('unsupported');
        }
        out += this.qualifier(src.slice(i + 1, end - 1).replace(/''/g, "'"));
        i = end + 1;
        continue;
      }
      if (ch === '#') {
        const code = match(ERROR_LITERAL);
        if (code === null) {
          throw new Untranslatable('unsupported');
        }
        out += code.toUpperCase();
        i += code.length;
        continue;
      }
      if (ch === '[') {
        const end = closingBracket(src, i);
        if (src.startsWith(OWN_FILE, i)) {
          i += OWN_FILE.length;
          continue;
        }
        if (isLink(src, end)) {
          throw new Untranslatable('external');
        }
        out += this.cellsOf(this.scope.tableAt(this.row, this.col), src.slice(i + 1, end - 1));
        i = end;
        continue;
      }
      const number = /[\d.]/.test(ch) ? match(NUMBER) : null;
      const word = number === null ? match(WORD) : null;
      const sheet = unquotedSheetAt(src, i, number, word);
      if (sheet !== null) {
        i += sheet.length + 1;
        out += this.sheetAhead(src, i, sheet);
        continue;
      }
      if (number !== null) {
        out += number;
        i += number.length;
        continue;
      }
      if (word === null) {
        // `!A1`, in what a name stands for, is a cell of the worksheet the name is used on.
        out += ch === '\n' || ch === '\r' ? ' ' : ch === '!' ? '' : ch;
        i += 1;
        continue;
      }
      const start = i;
      i += word.length;
      const next = src[i];
      const lastSheet = next === ':' && src[start - 1] !== '!' ? sheetAfter(src, i) : null;
      if (lastSheet !== null) {
        out += this.qualifier(`${word}:${lastSheet}`);
        i += lastSheet.length + 2;
      } else if (next === '!') {
        i += 1;
        out += this.sheetAhead(src, i, word);
      } else if (next === '(') {
        const name = functionName(word);
        const operator = OPERATORS[name];
        if (operator) {
          const end = closingParenthesis(src, i);
          out += operator(this.run(src.slice(i + 1, end - 1), depth));
          i = end;
        } else if ((name === 'TRUE' || name === 'FALSE') && src[i + 1] === ')') {
          out += name;
          i += 2;
        } else {
          out += this.called(word, name, depth, on);
        }
      } else if (next === '[') {
        const end = closingBracket(src, i);
        out += this.cellsOf(this.scope.table(word), src.slice(i + 1, end - 1));
        i = end;
      } else {
        out += this.word(word, next === ':' || src[start - 1] === ':', depth, on);
      }
    }
    return out;
  }

  /** The worksheet `name` ahead of what is at `at`, but for `Sheet1!#REF!`, where the error alone says it. */
  private sheetAhead(src: string, at: number, name: string): string {
    return src.startsWith('#REF!', at) ? '' : this.qualifier(name);
  }

  /** `Sheet!` for a worksheet of this file, or `Jan:Mar!` for several, quoted as the app needs. */
  private qualifier(name: string): string {
    if (name.includes('[')) {
      throw new Untranslatable('external');
    }
    const known = name.split(':').map((one) => {
      const sheet = this.scope.sheetName(one);
      if (sheet === null) {
        throw new Untranslatable('unsupported'); // one that is gone
      }
      return sheet;
    });
    this.on = known.length === 1 ? known[0] : undefined;
    return `${known.length === 1 ? quoteSheetName(known[0]) : quoteSheetSpan(known[0], known[1])}!`;
  }

  /** What is called here: a function, a variable, or a defined name for a `LAMBDA`. */
  private called(word: string, name: string, depth: number, on: string | undefined): string {
    if (VARIABLE.test(word)) {
      return word.replace(VARIABLE, '');
    }
    return !lookupFunction(name) && (on !== undefined || this.scope.definedName(word) !== null)
      ? this.word(word, false, depth, on)
      : name;
  }

  /**
   * A word that is neither a function nor a worksheet: a reference, a boolean,
   * a variable, or a defined name, that of the worksheet `on` where one is
   * written before it.
   */
  private word(word: string, inRange: boolean, depth: number, on: string | undefined): string {
    if (parseRefEx(word) || (inRange && (parseWholeColumnEx(word) || /^\$?\d+$/.test(word)))) {
      return depth === 0 ? word : this.fromCell(word);
    }
    if (/^(?:TRUE|FALSE)$/i.test(word)) {
      return word;
    }
    if (VARIABLE.test(word) || FUNCTION_BY_NAME.test(word)) {
      return word.replace(VARIABLE, '').replace(FUNCTION_BY_NAME, '');
    }
    if (OPTIONAL_VARIABLE.test(word)) {
      return `[${word.replace(OPTIONAL_VARIABLE, '')}]`;
    }
    const kept = this.scope.kept(word, on);
    if (kept) {
      this.named = true;
      this.several ||= canSpill(kept);
      return word;
    }
    if (on !== undefined) {
      throw new Untranslatable('unsupported'); // the name of another worksheet, which cannot be written out behind it
    }
    const table = this.scope.table(word);
    if (table) {
      return this.cellsOf(table, '');
    }
    this.named = this.several = true;
    if (this.scope.definedName(word) === null && isNameText(word)) {
      return word; // nothing is defined for it there either, which only matters where its value is asked for
    }
    return depth === 0 ? this.knownName(word) : this.definedName(word, depth);
  }

  /**
   * A part of a reference in a defined name, or in a rule. What it is not
   * fixed to with `$` counts from the cell the name is used in, as if the name
   * were used in A1, and goes on from the first row or column after the last.
   */
  private fromCell(word: string): string {
    const [, column, line] = /^(\$?[A-Z]*)(\$?\d*)$/i.exec(word)!;
    const columnAt = column === '' || column.startsWith('$') ? null : parseWholeColumnEx(column)!.index;
    const rowAt = line === '' || line.startsWith('$') ? null : Number(line) - 1;
    this.movesWithCell ||= columnAt !== null || rowAt !== null;
    const movedColumn =
      columnAt === null ? column : columnLabel((columnAt + this.col) % (MAX_REF_COLUMN + 1));
    return movedColumn + (rowAt === null ? line : String(((rowAt + this.row) % (LAST_ROW + 1)) + 1));
  }

  /** {@link definedName} for a name written in a cell's own formula, worked out once for each worksheet. */
  private knownName(word: string): string {
    let known = nameValues.get(this.scope);
    if (!known) {
      known = new Map();
      nameValues.set(this.scope, known);
    }
    const key = word.toLowerCase();
    let value = known.get(key);
    if (value === undefined) {
      const moved = this.movesWithCell;
      this.movesWithCell = false;
      try {
        // Kept with a mark in front, which tells it from a failure.
        value = `=${this.definedName(word, 0)}`;
        if (this.movesWithCell) {
          return value.slice(1); // another one in every cell
        }
        this.movesWithCell = moved;
      } catch (err) {
        if (!(err instanceof Untranslatable)) {
          throw err;
        }
        value = err.reason;
      }
      known.set(key, value);
    }
    if (value === 'external' || value === 'unsupported') {
      throw new Untranslatable(value);
    }
    return value.slice(1);
  }

  private definedName(word: string, depth: number): string {
    const value = depth < MAX_NAME_DEPTH ? this.scope.definedName(word) : null;
    if (value === null) {
      throw new Untranslatable('unsupported');
    }
    return this.nameValue(value.replace(/^=/, ''), depth);
  }

  /** What a defined name stands for, bracketed unless it is one reference or literal. */
  private nameValue(value: string, depth: number): string {
    const text = this.run(value, depth + 1).trim();
    const parsed = parseTranslated(`=${text}`, this.scope);
    if (parsed.ok && STANDS_ALONE.has(parsed.ast.kind)) {
      return text;
    }
    // Several ranges are one only in brackets: `(A1:A3,C1:C3)`.
    if (!parsed.ok && !parseTranslated(`=(${text})`, this.scope).ok) {
      throw new Untranslatable('unsupported');
    }
    return `(${text})`;
  }

  /** The cells of `table` a structured reference names: `spec` is what stands between the outer brackets. */
  private cellsOf(table: TableInfo | null, spec: string): string {
    if (!table) {
      throw new Untranslatable('unsupported');
    }
    const prefix = table.sheet === this.scope.sheet ? '' : `${quoteSheetName(table.sheet)}!`;
    return prefix + tableCells(table, spec, this.row);
  }
}

/**
 * The cells of `table` a structured reference in the row `row` names, as a
 * reference without the worksheet; `spec` is what stands between the outer
 * brackets. Throws when it names none.
 */
function tableCells(table: TableInfo, spec: string, row: number): string {
  const { items, from, to } = readTableSpec(spec);
  const column = (label: string | null, fallback: number): number => {
    if (label === null) {
      return fallback;
    }
    const index = table.columns.get(label.toLowerCase());
    if (index === undefined) {
      throw new Untranslatable('unsupported');
    }
    return table.left + index;
  };
  const left = column(from, table.left);
  const right = column(to ?? from, table.right);
  if (items.has('#this row')) {
    if (row < table.top || row > table.bottom) {
      throw new Untranslatable('unsupported');
    }
    const cell = (col: number): string => `$${columnLabel(col)}${row + 1}`;
    return left === right ? cell(left) : `${cell(left)}:${cell(right)}`;
  }
  const rows = tableRows(table, items);
  if (!rows) {
    throw new Untranslatable('unsupported');
  }
  const cell = (col: number, line: number): string => `$${columnLabel(col)}$${line + 1}`;
  const start = cell(left, rows[0]);
  const end = cell(right, rows[1]);
  return start === end ? start : `${start}:${end}`;
}

/** {@link tableCells}, or null when the reference names none. */
export function cellsOfTable(table: TableInfo, spec: string, row: number): string | null {
  try {
    return tableCells(table, spec, row);
  } catch (err) {
    if (err instanceof Untranslatable) {
      return null;
    }
    throw err;
  }
}

const functionName = (word: string): string => word.replace(STORAGE_PREFIX, '').toUpperCase();

/** `Mar` where `:Mar!` stands at `i`, or null. */
function sheetAfter(src: string, i: number): string | null {
  TO_SHEET.lastIndex = i;
  return TO_SHEET.exec(src)?.[1] ?? null;
}

/** The offset after the `)` closing the `(` at `i`. */
function closingParenthesis(src: string, i: number): number {
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    if (ch === '"' || ch === "'") {
      j = closingQuote(src, j) - 1;
    } else if (ch === '[') {
      j = closingBracket(src, j) - 1;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return j + 1;
      }
    }
  }
  throw new Untranslatable('unsupported');
}

/** The offset after the quote closing the one at `i` (a doubled quote is part of the text). */
function closingQuote(src: string, i: number): number {
  const quote = src[i];
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === quote) {
      if (src[j + 1] !== quote) {
        return j + 1;
      }
      j += 1;
    }
  }
  throw new Untranslatable('unsupported');
}

/** The offset after the `]` closing the `[` at `i`; `'` escapes a bracket in a column name. */
function closingBracket(src: string, i: number): number {
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "'") {
      j += 1;
    } else if (src[j] === '[') {
      depth += 1;
    } else if (src[j] === ']') {
      depth -= 1;
      if (depth === 0) {
        return j + 1;
      }
    }
  }
  throw new Untranslatable('unsupported');
}

interface TableSpec {
  /** `#all`, `#headers`, `#data`, `#totals`, `#this row`, in lower case. */
  items: ReadonlySet<string>;
  from: string | null;
  to: string | null;
}

const unescapeColumn = (text: string): string => text.replace(/'(.)/gs, '$1');

/** `Col`, `#Headers`, `@Col`, `[#This Row],[Col]`, `[A]:[B]`, … */
function readTableSpec(spec: string): TableSpec {
  const items = new Set<string>();
  const columns: string[] = [];
  let text = spec.trim();
  if (text.startsWith('@')) {
    items.add('#this row');
    text = text.slice(1).trim();
  }
  if (text !== '' && !text.startsWith('[')) {
    if (text.startsWith('#')) {
      items.add(text.toLowerCase());
    } else {
      columns.push(unescapeColumn(text));
    }
    return { items, from: columns[0] ?? null, to: null };
  }
  for (let i = 0; i < text.length;) {
    if (text[i] !== '[') {
      i += 1; // `,`, `:` or a space between the parts
      continue;
    }
    const end = closingBracket(text, i);
    const part = text.slice(i + 1, end - 1);
    if (part.startsWith('#')) {
      items.add(part.toLowerCase());
    } else {
      columns.push(unescapeColumn(part));
    }
    i = end;
  }
  if (columns.length > 2) {
    throw new Untranslatable('unsupported');
  }
  return { items, from: columns[0] ?? null, to: columns[1] ?? null };
}

/** The first and last row the items cover, or null when they name no rows or rows apart from each other. */
function tableRows(table: TableInfo, items: ReadonlySet<string>): [number, number] | null {
  const dataTop = table.top + table.headerRows;
  const dataBottom = table.bottom - table.totalRows;
  if (items.has('#all')) {
    return [table.top, table.bottom];
  }
  const headers = items.has('#headers');
  const totals = items.has('#totals');
  const data = items.has('#data') || (!headers && !totals);
  if (
    (headers && table.headerRows === 0) ||
    (totals && table.totalRows === 0) ||
    (headers && totals && !data)
  ) {
    return null;
  }
  const top = headers ? table.top : data ? dataTop : dataBottom + 1;
  const bottom = totals ? table.bottom : data ? dataBottom : dataTop - 1;
  return top <= bottom ? [top, bottom] : null;
}
