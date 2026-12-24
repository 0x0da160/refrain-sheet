// SPDX-License-Identifier: MIT
/**
 * A formula as an `.xlsx` file writes it, rewritten the way the app writes
 * the same formula: storage prefixes dropped (`_xlfn.XLOOKUP`), older
 * function names replaced by the ones that took their place (`STDEV`),
 * worksheet names quoted, and defined names and table references written out
 * as the ranges they stand for, since the app has neither.
 *
 * This only rewrites text. Whether the app can compute the result, and
 * computes the same value, is checked afterwards on the finished workbook.
 */
import {
  columnLabel,
  MAX_FORMULA_LENGTH,
  parseFormula,
  parseRefEx,
  parseWholeColumnEx,
  quoteSheetName,
  shiftFormulaRefs,
} from '../../formula';
import { FormulaError } from '../../formula/tokenizer';
import { sortOrderFromFile } from './sort-order';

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
    }
  | { ok: false; reason: FormulaFailure };

class Untranslatable extends Error {
  constructor(readonly reason: FormulaFailure) {
    super(reason);
  }
}

/** Older names for functions the app has under the current one, with the same arguments and results. */
const RENAMED: Readonly<Record<string, string>> = {
  'CEILING.PRECISE': 'CEILING.MATH',
  CONCATENATE: 'CONCAT',
  COVAR: 'COVARIANCE.P',
  DBCS: 'JIS',
  'FLOOR.PRECISE': 'FLOOR.MATH',
  FORECAST: 'FORECAST.LINEAR',
  'ISO.CEILING': 'CEILING.MATH',
  MODE: 'MODE.SNGL',
  PERCENTILE: 'PERCENTILE.INC',
  QUARTILE: 'QUARTILE.INC',
  RANK: 'RANK.EQ',
  STDEV: 'STDEV.S',
  STDEVP: 'STDEV.P',
  VAR: 'VAR.S',
  VARP: 'VAR.P',
};

const STORAGE_PREFIX = /^(?:_xlfn\.|_xlws\.|_xludf\.)+/i;
const WORD = /[\p{L}\p{N}\p{M}_.\\$?\u3005-\u3007\u30FC]+/uy;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const ERROR_LITERAL = /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!)/iy;
/** What follows a link to another file (`[1]Sheet!A1`, `[1]!Name`), but not the brackets of a table. */
const LINKED = /[\p{L}\p{N}\p{M}_.\\$?'!\u3005-\u3007\u30FC]/uy;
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
    const formula = sortOrderFromFile(`=${new Translator(scope, row, col).run(src, 0)}`);
    return formula !== null && formula.length <= MAX_FORMULA_LENGTH
      ? { ok: true, src: formula }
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

class Translator {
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
          throw new Untranslatable('unsupported'); // the spill operator, `A1#`
        }
        out += code.toUpperCase();
        i += code.length;
        continue;
      }
      if (ch === '[') {
        const end = closingBracket(src, i);
        if (isLink(src, end)) {
          throw new Untranslatable('external');
        }
        out += this.cellsOf(this.scope.tableAt(this.row, this.col), src.slice(i + 1, end - 1));
        i = end;
        continue;
      }
      if (ch === '{' || ch === '@') {
        throw new Untranslatable('unsupported');
      }
      if (/[\d.]/.test(ch)) {
        const number = match(NUMBER);
        if (number !== null) {
          out += number;
          i += number.length;
          continue;
        }
      }
      const word = match(WORD);
      if (word === null) {
        out += ch === '\n' || ch === '\r' ? ' ' : ch;
        i += 1;
        continue;
      }
      i += word.length;
      const next = src[i];
      if (next === '!') {
        i += 1;
        if (src.startsWith('#REF!', i)) {
          continue; // `Sheet1!#REF!`: the error alone says it
        }
        out += this.qualifier(word);
      } else if (next === '(') {
        const name = functionName(word);
        if ((name === 'TRUE' || name === 'FALSE') && src[i + 1] === ')') {
          out += name;
          i += 2;
        } else {
          out += name;
        }
      } else if (next === '[') {
        const end = closingBracket(src, i);
        out += this.cellsOf(this.scope.table(word), src.slice(i + 1, end - 1));
        i = end;
      } else {
        out += this.word(word, next === ':' || src[i - word.length - 1] === ':', depth);
      }
    }
    return out;
  }

  /** `Sheet!` for a worksheet of this file, quoted as the app needs. */
  private qualifier(name: string): string {
    if (name.includes('[')) {
      throw new Untranslatable('external');
    }
    const known = this.scope.sheetName(name);
    if (known === null) {
      throw new Untranslatable('unsupported'); // a worksheet range (`Jan:Mar!A1`), or one that is gone
    }
    return `${quoteSheetName(known)}!`;
  }

  /** A word that is neither a function nor a worksheet: a reference, a boolean, or a defined name. */
  private word(word: string, inRange: boolean, depth: number): string {
    if (parseRefEx(word) || /^(?:TRUE|FALSE)$/i.test(word)) {
      return word;
    }
    if (inRange && (parseWholeColumnEx(word) || /^\$?\d+$/.test(word))) {
      return word;
    }
    const table = this.scope.table(word);
    if (table) {
      return this.cellsOf(table, '');
    }
    return depth === 0 ? this.knownName(word) : this.definedName(word, depth);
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
      try {
        // Kept with a mark in front, which tells it from a failure.
        value = `=${this.definedName(word, 0)}`;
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
    const src = `=${text}`;
    const parsed = parseFormula(src);
    // A relative reference in a name counts from the cell that uses it, which plain text cannot say.
    if (!parsed.ok || shiftFormulaRefs(src, 1, 1) !== src) {
      throw new Untranslatable('unsupported');
    }
    return ['ref', 'range', 'colrange', 'rowrange', 'number', 'string', 'boolean'].includes(parsed.ast.kind)
      ? text
      : `(${text})`;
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

function functionName(word: string): string {
  const name = word.replace(STORAGE_PREFIX, '').toUpperCase();
  return RENAMED[name] ?? name;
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
