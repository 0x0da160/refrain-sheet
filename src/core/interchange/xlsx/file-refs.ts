// SPDX-License-Identifier: MIT
/**
 * The references in a formula as an `.xlsx` file writes it, and the same
 * formula after rows, columns or worksheets changed places.
 *
 * The app's own rewriting (`formula/rewrite.ts`) leaves a formula alone that
 * it cannot read. Here every formula of the file has to follow, those the app
 * does not have included, so the text is only searched for references:
 * functions, arrays and links to other files are passed over and stay as they
 * are, and so do names and tables unless what they name is gone or is called
 * something else.
 */
import {
  columnLabel,
  MAX_REF_COLUMN,
  parseRefEx,
  parseWholeColumnEx,
  parseWholeRowEx,
  quoteSheetName,
  refLabel,
} from '../../formula';
import { bareSheetAt, goesOn } from '../../formula/refs';
import { type Area, LAST_ROW } from './area';
import { pointAfter, type SheetSteps, spanAfter, stretchAfter } from './axis-steps';
import { cellsOfTable, isLink, type TableInfo } from './read/formula';
import { spliced } from './raw-xml';

/** A row or column as written: -1 for none, in a reference to whole columns or rows. */
interface End {
  row: number;
  col: number;
  absRow: boolean;
  absCol: boolean;
}

interface FileRef {
  /** Where it stands in the formula, its worksheet included. */
  readonly from: number;
  readonly to: number;
  /** The worksheet as named, and that name with its `!` as written; null without one. */
  readonly sheet: string | null;
  readonly prefix: string;
  readonly a: End;
  /** The other corner of a range. */
  readonly b: End | null;
}

/** A name that is not a cell: a defined name, or a table with the columns that are asked for. */
interface FileName {
  readonly from: number;
  readonly to: number;
  readonly name: string;
  /** What stands in brackets behind it, them included, and the columns named there. */
  readonly brackets: string;
  readonly columns: readonly string[];
}

export interface FileFormula {
  readonly text: string;
  readonly refs: readonly FileRef[];
  readonly names: readonly FileName[];
  /** The brackets without a name in front (`[Price]`), which are about the table the formula is in. */
  readonly bare: readonly FileName[];
}

/** What became of a worksheet. */
export interface SheetFate {
  /** Its name in the file now, or null when it was deleted. */
  readonly name: string | null;
  readonly steps: SheetSteps;
}

/** What became of the worksheet that formulas of the file know by a name; undefined when that is not one of them. */
export type SheetFates = (name: string) => SheetFate | undefined;

/** What became of a table. */
export interface TableFate {
  /** The columns it no longer has, by their names in lower case; `all` when it is gone. */
  readonly lost: ReadonlySet<string> | 'all';
  /** The names its columns have now, by the ones they had, in lower case. */
  readonly renamed?: ReadonlyMap<string, string>;
  /**
   * Where the file has its cells, on the worksheet by the name formulas have
   * for it, when they are still there and only the table is gone: formulas
   * then name the cells.
   */
  readonly cells?: TableInfo;
  readonly home?: TableHome;
}

/** Where the file has a table, for the formulas in it that ask for its columns without naming it. */
interface TableHome {
  readonly name: string;
  /** The worksheet, by the name formulas have for it. */
  readonly sheet: string;
  readonly area: Area;
  /** Whether a cell the file has in it is still in the table. */
  stays(row: number, col: number): boolean;
}

/** What became of the tables that are not as they were, by their names in lower case. */
export type TableFates = ReadonlyMap<string, TableFate>;

const WORD = /[\p{L}\p{N}\p{M}_.\\$?\u3005-\u3007\u30FB\u30FC\uFF65]+/uy;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const ROWS = /\$?\d+:\$?\d+/y;
const ERROR_LITERAL = /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!)/iy;

const matchAt = (re: RegExp, text: string, at: number): string | null => {
  re.lastIndex = at;
  return re.exec(text)?.[0] ?? null;
};

/** The offset after the text in quotes that starts at `at`; a doubled quote is part of it. */
function afterQuotes(text: string, at: number): number {
  const quote = text[at];
  let end = at + 1;
  for (; end < text.length; end++) {
    if (text[end] === quote) {
      if (text[end + 1] !== quote) return end + 1;
      end += 1;
    }
  }
  return end;
}

/** The offset after the brackets that open at `at`; a `'` takes the meaning from what follows it. */
function afterBrackets(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === "'") i += 1;
    else if (text[i] === '[') depth += 1;
    else if (text[i] === ']' && --depth === 0) return i + 1;
  }
  return text.length;
}

/** The columns a table reference asks for by name: `[Price]`, `[@Price]`, `[[#This Row],[From]:[To]]`. */
function columnsIn(brackets: string): string[] {
  const inner = brackets.slice(1, -1);
  const parts = [...inner.matchAll(/\[((?:'.|[^'\]])*)\]/gs)].map((match) => match[1]);
  return (parts.length > 0 ? parts : [inner.replace(/^\s*@/, '')])
    .filter((name) => name !== '' && !name.startsWith('#'))
    .map((name) => name.replace(/'(.)/gs, '$1'));
}

/** A column's name between brackets: with a `'` before what would mean something else there. */
const writtenColumn = (name: string): string => `[${name.replace(/['[\]#@]/g, "'$&")}]`;

/** What a name that needs no brackets of its own is made of. */
const PLAIN_COLUMN = /^[\p{L}\p{N}\p{M}_ ]+$/u;

/** The brackets of a table reference with the columns in them called what `renamed` says. */
function withColumnNames(brackets: string, renamed: ReadonlyMap<string, string>): string {
  const nameNow = (written: string): string | undefined =>
    renamed.get(written.replace(/'(.)/gs, '$1').toLowerCase());
  const inner = brackets.slice(1, -1);
  if (/\[(?:'.|[^'\]])*\]/s.test(inner)) {
    const now = inner.replace(/\[((?:'.|[^'\]])*)\]/gs, (whole: string, written: string) => {
      const name = written.startsWith('#') ? undefined : nameNow(written);
      return name === undefined ? whole : writtenColumn(name);
    });
    return `[${now}]`;
  }
  const [, own = '', written] = /^\s*(@?)(.*)$/s.exec(inner)!;
  const name = nameNow(written);
  if (name === undefined) {
    return brackets;
  }
  return own === '@'
    ? `[[#This Row],${writtenColumn(name)}]`
    : PLAIN_COLUMN.test(name)
      ? writtenColumn(name)
      : `[${writtenColumn(name)}]`;
}

function cellEnd(word: string): End | null {
  const ref = parseRefEx(word);
  return ref && ref.row <= LAST_ROW && ref.col <= MAX_REF_COLUMN ? ref : null;
}

function wholeEnd(word: string, across: boolean): End | null {
  const end = across ? parseWholeRowEx(word) : parseWholeColumnEx(word);
  if (!end || end.index > (across ? LAST_ROW : MAX_REF_COLUMN)) {
    return null;
  }
  return across
    ? { row: end.index, col: -1, absRow: end.abs, absCol: false }
    : { row: -1, col: end.index, absRow: false, absCol: end.abs };
}

/** A worksheet just named, with where its name starts; `out` when it is one of another file. */
interface NamedSheet {
  sheet: string;
  from: number;
  out: boolean;
}

class FormulaReader {
  private readonly refs: FileRef[] = [];
  private readonly names: FileName[] = [];
  private readonly bare: FileName[] = [];
  private i = 0;
  private named: NamedSheet | null = null;
  /** The offset after the last link to another file (`[1]`). */
  private linked = -1;

  constructor(private readonly text: string) {}

  read(): FileFormula {
    const { text } = this;
    while (this.i < text.length) {
      const sheet = this.named;
      this.named = null;
      if (!this.passed() && !this.wholeRows(sheet) && !this.number()) {
        this.word(sheet);
      }
    }
    return { text, refs: this.refs, names: this.names, bare: this.bare };
  }

  /** Go past a text, an error value, a link to another file or the name of a worksheet in quotes. */
  private passed(): boolean {
    const { text, i } = this;
    switch (text[i]) {
      case '"':
        this.i = afterQuotes(text, i);
        return true;
      case "'": {
        const end = afterQuotes(text, i);
        if (text[end] === '!') {
          const name = text.slice(i + 1, end - 1).replace(/''/g, "'");
          this.name(name, name.includes('['), end);
        } else {
          this.i = end;
        }
        return true;
      }
      case '#':
        this.i += matchAt(ERROR_LITERAL, text, i)?.length ?? 1;
        return true;
      case '[':
        this.i = this.linked = afterBrackets(text, i);
        if (!isLink(text, this.i)) {
          const brackets = text.slice(i, this.i);
          this.bare.push({ from: i, to: this.i, name: '', brackets, columns: columnsIn(brackets) });
        }
        return true;
      default:
        return false;
    }
  }

  /** The worksheet `sheet` is named here, up to the `!` at `end`. */
  private name(sheet: string, out: boolean, end: number): void {
    this.named = { sheet, from: this.i, out };
    this.i = end + 1;
  }

  private add(sheet: NamedSheet | null, a: End, b: End | null, to: number): void {
    if (!sheet?.out) {
      const from = sheet?.from ?? this.i;
      const prefix = this.text.slice(from, this.i);
      this.refs.push({ from, to, sheet: sheet?.sheet ?? null, prefix, a, b });
    }
    this.i = to;
  }

  private wholeRows(sheet: NamedSheet | null): boolean {
    const rows = matchAt(ROWS, this.text, this.i);
    const [a, b] = rows?.split(':').map((word) => wholeEnd(word, true)) ?? [];
    if (rows === null || !a || !b) {
      return false;
    }
    this.add(sheet, a, b, this.i + rows.length);
    return true;
  }

  private number(): boolean {
    const number = matchAt(NUMBER, this.text, this.i);
    if (number !== null && !this.bareSheet(this.i + number.length)) {
      this.i += number.length;
    }
    return number !== null;
  }

  /** A worksheet that begins here without quotes, by a name the word up to `end` is only a part of. */
  private bareSheet(end: number): boolean {
    const sheet = goesOn(this.text, end) ? bareSheetAt(this.text, this.i) : null;
    if (sheet !== null) {
      this.name(sheet, this.linked === this.i, this.i + sheet.length);
    }
    return sheet !== null;
  }

  private word(sheet: NamedSheet | null): void {
    const { text, i } = this;
    const word = matchAt(WORD, text, i);
    const end = i + (word?.length ?? 0);
    if (text.charCodeAt(end) > 127 && this.bareSheet(end)) {
      return;
    }
    if (word === null) {
      this.i += 1;
      return;
    }
    const second = text[end] === ':' ? matchAt(WORD, text, end + 1) : null;
    const to = end + 1 + (second?.length ?? 0);
    if (second !== null && text[to] === '!') {
      this.name(`${word}:${second}`, this.linked === i, to);
    } else if (text[end] === '!') {
      this.name(word, this.linked === i, end);
    } else if (text[end] === '(') {
      this.i = end;
    } else if (text[end] === '[') {
      this.i = afterBrackets(text, end);
      const brackets = text.slice(end, this.i);
      this.names.push({ from: i, to: this.i, name: word, brackets, columns: columnsIn(brackets) });
    } else {
      this.cells(sheet, word, end, second !== null && !'(['.includes(text[to] || ' ') ? second : null);
    }
  }

  /** The cells `word`, which ends at `end`, names with the one after its colon; or it is a name. */
  private cells(sheet: NamedSheet | null, word: string, end: number, second: string | null): void {
    const to = end + 1 + (second?.length ?? 0);
    const a = cellEnd(word);
    if (a) {
      const b = second === null ? null : cellEnd(second);
      this.add(sheet, a, b, b ? to : end);
      return;
    }
    const [left, right] = second === null ? [] : [wholeEnd(word, false), wholeEnd(second, false)];
    if (left && right) {
      this.add(sheet, left, right, to);
      return;
    }
    if (this.text[this.i - 1] !== '!' && !/^(?:TRUE|FALSE)$/i.test(word)) {
      this.names.push({ from: this.i, to: end, name: word, brackets: '', columns: [] });
    }
    this.i = end;
  }
}

/** Find the references of a formula, which has no `=` in front. */
export const readFileFormula = (text: string): FileFormula => new FormulaReader(text).read();

/** What a reference is to: two corners, or null for cells that are gone. */
type Corners = { a: End; b: End | null } | null;

const labelOf = ({ row, col, absRow, absCol }: End): string =>
  row < 0
    ? `${absCol ? '$' : ''}${columnLabel(col)}`
    : col < 0
      ? `${absRow ? '$' : ''}${row + 1}`
      : refLabel(row, col, absRow, absCol);

/** `end` as it is in a copy of the formula `down` and `right`, which goes round at the end of the sheet. */
function endIn(end: End, down: number, right: number): End {
  const round = (v: number, by: number, size: number): number => (((v + by) % size) + size) % size;
  const { row, col, absRow, absCol } = end;
  return {
    ...end,
    row: row < 0 || absRow ? row : round(row, down, LAST_ROW + 1),
    col: col < 0 || absCol ? col : round(col, right, MAX_REF_COLUMN + 1),
  };
}

/** How a range follows a change: as a reference (`spanAfter`), or as something over its cells (`stretchAfter`). */
type Follow = typeof spanAfter;

function cornersAfter(
  { a, b }: { a: End; b: End | null },
  { rows, cols }: SheetSteps,
  follow: Follow,
): Corners {
  if (!b) {
    const row = pointAfter(rows, a.row, 'rows');
    const col = pointAfter(cols, a.col, 'cols');
    return row === null || col === null ? null : { a: { ...a, row, col }, b };
  }
  const down = a.row < 0 ? [-1, -1] : follow(rows, Math.min(a.row, b.row), Math.max(a.row, b.row), 'rows');
  const across = a.col < 0 ? [-1, -1] : follow(cols, Math.min(a.col, b.col), Math.max(a.col, b.col), 'cols');
  if (!down || !across) {
    return null;
  }
  const [up, left] = [a.row <= b.row ? 0 : 1, a.col <= b.col ? 0 : 1];
  return {
    a: { ...a, row: down[up], col: across[left] },
    b: { ...b, row: down[1 - up], col: across[1 - left] },
  };
}

const holds = (area: Area, row: number, col: number): boolean =>
  row >= area.top && row <= area.bottom && col >= area.left && col <= area.right;

const sameEnd = (a: End | null, b: End | null): boolean => a?.row === b?.row && a?.col === b?.col;

/** The name of the worksheets a reference is to, `Jan:Mar` for all from one to another; null when one is gone. */
function sheetAfter(name: string, fates: SheetFates): string | null {
  if (fates(name)) {
    return fates(name)!.name;
  }
  const names = name.split(':').map((part) => (fates(part) ? fates(part)!.name : part));
  return names.length !== 2 || names.includes(null) ? name : names.join(':');
}

/** Formulas of the file as they are once the worksheets have changed the way `fates` says. */
export class FormulaMover {
  constructor(
    private readonly fates: SheetFates,
    private readonly tables: TableFates = new Map(),
  ) {}

  /**
   * Find the references of the formula `text` in the cell at `row` and
   * `col` of the worksheet known as `home`, with cells in place of a table
   * that is only cells now.
   */
  read(text: string, home: string, row = -1, col = -1): FileFormula {
    const written = readFileFormula(text);
    if (this.tables.size === 0) {
      return written;
    }
    const formula = this.withName(written, home, row, col);
    const splices = formula.names.flatMap(({ from, to, name, brackets }) => {
      const table = this.tables.get(name.toLowerCase())?.cells;
      const cells = table && cellsOfTable(table, brackets.slice(1, -1), row);
      if (!table || !cells) {
        return [];
      }
      const isHome = table.sheet.toLowerCase() === home.toLowerCase();
      return [{ from, to, text: isHome ? cells : `${quoteSheetName(table.sheet)}!${cells}` }];
    });
    return splices.length === 0 ? formula : readFileFormula(spliced(formula.text, splices).join(''));
  }

  /**
   * `formula` with the name of the table it is in before the brackets that
   * have none, when they would not be right any more as they are.
   */
  private withName(formula: FileFormula, home: string, row: number, col: number): FileFormula {
    const { text, bare } = formula;
    if (bare.length === 0) {
      return formula;
    }
    for (const { home: table } of this.tables.values()) {
      if (table && table.sheet.toLowerCase() === home.toLowerCase() && holds(table.area, row, col)) {
        const { name } = table;
        return table.stays(row, col) && bare.every((own) => this.nameNow({ ...own, name }) === null)
          ? formula
          : readFileFormula(
              spliced(
                text,
                bare.map(({ from }) => ({ from, to: from, text: name })),
              ).join(''),
            );
      }
    }
    return formula;
  }

  /** The name now of the worksheet the file knows as `name`, or null when it has none. */
  sheetNow(name: string): string | null {
    return this.fates(name)?.name ?? null;
  }

  /** Whether the change reaches anything that `formula`, on the worksheet known as `home`, names. */
  reaches({ refs, names }: FileFormula, home: string): boolean {
    return (
      names.some((name) => this.nameNow(name) !== null) ||
      refs.some(({ sheet }) => {
        const fate = this.fates(sheet ?? home);
        return fate
          ? fate.steps.rows.length > 0 ||
              fate.steps.cols.length > 0 ||
              (sheet !== null && fate.name !== sheet)
          : sheet !== null && sheetAfter(sheet, this.fates) !== sheet;
      })
    );
  }

  /**
   * What `formula`, on the worksheet known as `home`, is now. `down` and
   * `right` are how far the copy of it that is meant is from the cell it is
   * written for, `up` and `left` how far from there the cell is that it is
   * to be written for afterwards.
   */
  move(formula: FileFormula, home: string, down = 0, right = 0, up = 0, left = 0): string {
    return this.rewritten(formula, (ref) => {
      const now = this.after(ref, home, down, right);
      return now && { a: endIn(now.a, -up, -left), b: now.b && endIn(now.b, -up, -left) };
    });
  }

  /** What `formula`, a list of ranges that something is over, such as a print area, is now. */
  moveRanges(formula: FileFormula): string {
    return this.rewritten(formula, (ref) => this.after(ref, '', 0, 0, stretchAfter));
  }

  private rewritten({ text, refs, names }: FileFormula, after: (ref: FileRef) => Corners): string {
    const splices = refs.map((ref) => {
      const { sheet, prefix, from, to } = ref;
      const corners = after(ref);
      const name = sheet === null ? null : sheetAfter(sheet, this.fates);
      const kept = sheet === null || name === sheet ? prefix : `${quoteSheetName(name ?? '')}!`;
      const now = corners && kept + labelOf(corners.a) + (corners.b ? `:${labelOf(corners.b)}` : '');
      return { from, to, text: now ?? '#REF!' };
    });
    for (const name of names) {
      const now = this.nameNow(name);
      if (now !== null) {
        const { from, to } = name;
        splices.push(
          now === '' ? { from, to, text: '#REF!' } : { from: from + name.name.length, to, text: now },
        );
      }
    }
    return splices.length === 0 ? text : spliced(text, splices).join('');
  }

  /**
   * Whether two copies of `formula`, so far down and right of the cell it is
   * written for, are still copies of each other after the change, now that
   * the second is `newDown` and `newRight` of the first.
   */
  staysCopy(
    { refs }: FileFormula,
    home: string,
    one: readonly [down: number, right: number],
    other: readonly [down: number, right: number],
    [newDown, newRight]: readonly [number, number],
  ): boolean {
    return refs.every((ref) => {
      const first = this.after(ref, home, ...one);
      const own = this.after(ref, home, ...other);
      return (
        first !== null &&
        own !== null &&
        sameEnd(endIn(first.a, newDown, newRight), own.a) &&
        sameEnd(first.b && endIn(first.b, newDown, newRight), own.b)
      );
    });
  }

  /** The brackets behind a name when columns in them are called something else now, empty when what it names is gone, or null. */
  private nameNow({ name, brackets, columns }: FileName): string | null {
    const { lost, renamed } = this.tables.get(name.toLowerCase()) ?? {};
    const has = (names: ReadonlySet<string> | ReadonlyMap<string, string>): boolean =>
      columns.some((column) => names.has(column.toLowerCase()));
    if (lost === 'all' || (lost && has(lost))) {
      return '';
    }
    return renamed && has(renamed) ? withColumnNames(brackets, renamed) : null;
  }

  private after(
    { sheet, a, b }: FileRef,
    home: string,
    down: number,
    right: number,
    follow: Follow = spanAfter,
  ): Corners {
    const fate = this.fates(sheet ?? home);
    const own = { a: endIn(a, down, right), b: b && endIn(b, down, right) };
    if (!fate) {
      return own;
    }
    return fate.name === null && sheet !== null ? null : cornersAfter(own, fate.steps, follow);
  }
}
