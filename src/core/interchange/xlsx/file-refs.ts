// SPDX-License-Identifier: MIT
/**
 * The references in a formula as an `.xlsx` file writes it, and the same
 * formula after rows, columns or worksheets changed places.
 *
 * The app's own rewriting (`formula/rewrite.ts`) leaves a formula alone that
 * it cannot read. Here every formula of the file has to follow, those the app
 * does not have included, so the text is only searched for references:
 * functions, arrays and links to other files are passed over and stay as they
 * are, and so do names and tables unless what they name is gone.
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
import { LAST_ROW } from './area';
import { pointAfter, type SheetSteps, spanAfter, stretchAfter } from './axis-steps';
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
  readonly columns: readonly string[];
}

export interface FileFormula {
  readonly text: string;
  readonly refs: readonly FileRef[];
  readonly names: readonly FileName[];
}

/** What became of a worksheet. */
export interface SheetFate {
  /** Its name in the file now, or null when it was deleted. */
  readonly name: string | null;
  readonly steps: SheetSteps;
}

/** What became of the worksheet that formulas of the file know by a name; undefined when that is not one of them. */
export type SheetFates = (name: string) => SheetFate | undefined;

/** The columns that tables of the file no longer have, by their names in lower case; `all` when the table is gone. */
export type LostColumns = ReadonlyMap<string, ReadonlySet<string> | 'all'>;

const WORD = /[\p{L}\p{N}\p{M}_.\\$?\u3005-\u3007\u30FC]+/uy;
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
    return { text, refs: this.refs, names: this.names };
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
    this.i += number?.length ?? 0;
    return number !== null;
  }

  private word(sheet: NamedSheet | null): void {
    const { text, i } = this;
    const word = matchAt(WORD, text, i);
    if (word === null) {
      this.i += 1;
      return;
    }
    const end = i + word.length;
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
      this.names.push({ from: i, to: this.i, name: word, columns: columnsIn(text.slice(end, this.i)) });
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
      this.names.push({ from: this.i, to: end, name: word, columns: [] });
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
    private readonly lost: LostColumns = new Map(),
  ) {}

  /** The name now of the worksheet the file knows as `name`, or null when it has none. */
  sheetNow(name: string): string | null {
    return this.fates(name)?.name ?? null;
  }

  /** Whether the change reaches anything that `formula`, on the worksheet known as `home`, names. */
  reaches({ refs, names }: FileFormula, home: string): boolean {
    return (
      names.some((name) => this.isLost(name)) ||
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
   * written for.
   */
  move(formula: FileFormula, home: string, down = 0, right = 0): string {
    return this.rewritten(formula, (ref) => this.after(ref, home, down, right));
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
      if (this.isLost(name)) splices.push({ from: name.from, to: name.to, text: '#REF!' });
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

  private isLost({ name, columns }: FileName): boolean {
    const lost = this.lost.get(name.toLowerCase());
    return lost === 'all' || (lost !== undefined && columns.some((column) => lost.has(column.toLowerCase())));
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
