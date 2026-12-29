// SPDX-License-Identifier: MIT
/**
 * Defined names in formulas: `=SUM(Sales)`, where `Sales` stands for
 * `=Data!$B$2:$B$90`, for a number, or for a whole calculation.
 *
 * A formula is parsed with its names as they are written (`named` in
 * `./ast.ts`). Before it is worked out, {@link bindNames} puts what each of
 * them stands for in its place, so that all that goes by the cells a formula
 * reads (the results a change reaches, ranges read as columns, arrays) works
 * as if they had been written out.
 *
 * What a definition is not fixed to with `$` counts from the cell the name is
 * used in, as if the name were used in `A1`: `=Data!A2` is the cell below. In
 * a file an offset upwards or to the left is written as the one that leads
 * there past the last row or column (`=Data!A1048576` is the cell above).
 */
import { type AstNode, partsOf, withParts } from './ast';
import { isFormulaSyntax, parseFormula, type ParseResult } from './parser';
import { MAX_REF_COLUMN, MAX_REF_ROW, parseRefEx } from './refs';
import { refRewriter } from './rewrite';

/** A name and the formula it stands for. */
export interface DefinedName {
  name: string;
  /** With its `=`, as if it were used in `A1` (see above). */
  formula: string;
  /** The worksheet whose own name it is, by its id; null for one of the whole workbook. */
  sheetId: string | null;
}

/** Longest name. */
export const MAX_NAME_LENGTH = 255;

const NAME = /^[\p{L}_\\][\p{L}\p{M}\p{N}_.?\\\u30FB\u30FC\uFF65]*$/u;
/** What reads as a cell by its numbers: `R1C1`, `R`, `C5`. */
const BY_NUMBER = /^(?:R\d*C?\d*|C\d*)$/i;
/** What an `.xlsx` file has for itself: `_xlnm.Print_Area`, `_xlfn.XLOOKUP`. */
const OF_FILES = /^_xl[a-z]+\./i;

/** Whether `name` can be one: it reads as nothing else in a formula. */
export function isNameText(name: string): boolean {
  return (
    name.length <= MAX_NAME_LENGTH &&
    NAME.test(name) &&
    !name.endsWith('.') &&
    !name.includes('..') &&
    !parseRefEx(name) &&
    !BY_NUMBER.test(name) &&
    !OF_FILES.test(name) &&
    !/^(?:TRUE|FALSE)$/i.test(name)
  );
}

/** Names are the same in any case. */
export const nameKey = (name: string): string => name.toUpperCase();

/** The definition as a formula: several ranges are one only in brackets, `(A1:A3,C1:C3)`. */
export function definitionFormula(formula: string): string {
  return isFormulaSyntax(formula) || !isFormulaSyntax(`=(${formula.slice(1)})`)
    ? formula
    : `=(${formula.slice(1)})`;
}

/** What {@link bindNames} asks of the workbook. */
export interface NameSource {
  /**
   * What `name` stands for in a formula of the worksheet `sheetId`: that
   * worksheet's own name before one of the workbook (which alone counts for
   * null). `sheet` is a worksheet written before it (`Data!Sales`), by name.
   */
  find(name: string, sheetId: string | null, sheet: string | undefined): DefinedName | null;
  /** What is known of the definitions already; dropped when one of them changes. */
  readonly known: Map<DefinedName, KnownName>;
  /** The parts of all formulas there are now that have names, with what these stand for (see {@link MAX_ALL_PARTS}). */
  parts: number;
}

/** A definition, read. */
export interface KnownName {
  readonly formula: string;
  /** Whether it counts from the cell the name is used in. */
  readonly moves: boolean;
  readonly parsed: ParseResult;
  /** With its own names written out, where that is the same for every cell. */
  bound?: { ast: AstNode; parts: number; levels: number; unknown: boolean };
}

/** The place of a formula. */
export interface NamePlace {
  sheetId: string | null;
  row: number;
  col: number;
}

/** A formula with its names written out. */
export interface BoundFormula {
  ast: AstNode;
  /** How many rows further down it may be used, with its rows moved along (`evaluateAst`). */
  maxShift: number;
  /** Whether it has a name nobody defined, or a function the app does not have. */
  unknown: boolean;
  /** Whether it is the same in every cell of the worksheet. */
  fixed: boolean;
}

/** Definitions inside definitions. */
const MAX_NAME_DEPTH = 32;
/** Parts one formula may come to, and those of a workbook together: a bound against names that name each other twice. */
const MAX_PARTS = 100_000;
const MAX_ALL_PARTS = 10_000_000;
/**
 * How deep a formula may become with its names written out: working it out is
 * a call within a call. A step of `1+1+…` is one level, and everything else,
 * which takes more of the call stack, is {@link NESTED}.
 */
const MAX_LEVELS = 2000;
const NESTED = 5;

/** The rows and columns a definition counts past: those of a file. */
const FILE_ROWS = 1_048_576;
const COLUMNS = MAX_REF_COLUMN + 1;

/**
 * `ast`, a formula at `place`, with what its names stand for in their place.
 * `shift` says that it is written for a cell that many rows further up, and
 * is worked out for `place` with its rows moved down by as many.
 */
export function bindNames(ast: AstNode, source: NameSource, place: NamePlace, shift = 0): BoundFormula {
  const binder = new Binder(source, place, shift);
  const bound = binder.bind(ast, place.sheetId);
  return { ast: bound, maxShift: binder.maxShift, unknown: binder.unknown, fixed: !binder.moves };
}

const errorNode = (code: '#NAME?' | '#CYCLE!' | '#ERROR!'): AstNode => ({ kind: 'error', code });

/** A definition being written out. */
interface Open {
  readonly name: DefinedName;
  /** How many `LAMBDA`s are around it. */
  readonly lambdas: number;
  /** Uses of it inside itself, which are given what it comes to. */
  readonly again: Array<Extract<AstNode, { kind: 'named' }>>;
  /** It counts from the cell the name is used in. */
  moves: boolean;
  /** What it comes to holds in this formula alone: it calls a definition around it, or there was too much of it. */
  only: boolean;
}

class Binder {
  maxShift = Number.MAX_SAFE_INTEGER;
  unknown = false;
  moves = false;
  private parts = 0;
  private level = 0;
  /** The deepest level so far, of the formula or of the definition that is being written out. */
  private deepest = 0;
  private lambdas = 0;
  private readonly open: Open[] = [];

  constructor(
    private readonly source: NameSource,
    private readonly place: NamePlace,
    private readonly shift: number,
  ) {}

  bind(ast: AstNode, sheetId: string | null): AstNode {
    if (ast.kind === 'binary') {
      return this.chain(ast, sheetId);
    }
    this.count(1);
    this.deepest = Math.max(this.deepest, this.level);
    if (ast.kind === 'named') {
      const found = this.source.find(ast.name, sheetId, ast.sheet);
      if (!found) {
        this.unknown = true;
        return errorNode('#NAME?');
      }
      return this.definition(found);
    }
    if (ast.kind === 'function') {
      // A name goes before the function of the same name where both can stand.
      const found = this.source.find(ast.name, sheetId, undefined);
      return found ? this.definition(found) : ast;
    }
    const isLambda = ast.kind === 'lambda';
    this.lambdas += isLambda ? 1 : 0;
    this.level += NESTED;
    const before = partsOf(ast);
    const after = before.map((part) => this.bind(part, sheetId));
    this.level -= NESTED;
    this.lambdas -= isLambda ? 1 : 0;
    return after.every((part, i) => part === before[i]) ? ast : withParts(ast, after);
  }

  /** `a+b+c+…`, which is as deep as it is long, from its start on. */
  private chain(last: Extract<AstNode, { kind: 'binary' }>, sheetId: string | null): AstNode {
    const steps = [last];
    let first = last.left;
    for (; first.kind === 'binary'; first = first.left) {
      steps.push(first);
    }
    this.count(steps.length);
    this.level += steps.length;
    let left = this.bind(first, sheetId);
    for (const step of steps.reverse()) {
      const right = this.bind(step.right, sheetId);
      this.level -= 1;
      left = left === step.left && right === step.right ? step : { ...step, left, right };
    }
    return left;
  }

  private count(parts: number): void {
    this.parts += parts;
    this.source.parts += parts;
  }

  private definition(name: DefinedName): AstNode {
    const { known } = this.source;
    let own = known.get(name);
    if (!own) known.set(name, (own = readName(name)));
    if (own.bound) {
      if (this.isTooMuch(own.bound.parts, own.bound.levels)) {
        return this.tooMuch();
      }
      this.count(own.bound.parts);
      this.deepest = Math.max(this.deepest, this.level + own.bound.levels);
      this.unknown ||= own.bound.unknown;
      return own.bound.ast;
    }
    const at = this.open.findIndex((one) => one.name === name);
    if (at >= 0) {
      return this.again(at);
    }
    if (this.open.length >= MAX_NAME_DEPTH || this.isTooMuch(0, 0)) {
      return this.tooMuch();
    }
    const parsed = own.moves ? this.moved(own.formula) : own.parsed;
    if (!parsed.ok) {
      this.unknown = true;
      return errorNode('#NAME?');
    }
    const { unknown, parts, deepest } = this;
    this.unknown = false;
    this.deepest = this.level;
    const open: Open = { name, lambdas: this.lambdas, again: [], moves: own.moves, only: false };
    this.open.push(open);
    const ast = this.bind(parsed.ast, name.sheetId);
    this.open.pop();
    open.again.forEach((node) => (node.value = ast));
    const levels = this.deepest - this.level;
    this.deepest = Math.max(deepest, this.deepest);
    if (!open.moves && !open.only) {
      own.bound = { ast, parts: this.parts - parts, levels, unknown: this.unknown };
    }
    if (open.moves && this.open.length > 0) {
      this.open[this.open.length - 1].moves = true;
    }
    this.moves ||= open.moves;
    this.unknown ||= unknown;
    return this.isTooMuch(0, levels) ? this.tooMuch() : ast;
  }

  /** Whether the formula, or all of them together, would be too much with `parts` more that go `levels` further down. */
  private isTooMuch(parts: number, levels: number): boolean {
    return (
      this.parts + parts > MAX_PARTS ||
      this.level + levels > MAX_LEVELS ||
      this.source.parts + parts > MAX_ALL_PARTS
    );
  }

  /** What takes the place of a name then. It can be fine elsewhere, so nothing around it is kept. */
  private tooMuch(): AstNode {
    for (const one of this.open) one.only = true;
    return errorNode('#ERROR!');
  }

  /** A name inside its own definition: a `LAMBDA` can call itself, and anything else never ends. */
  private again(at: number): AstNode {
    for (const one of this.open.slice(at + 1)) one.only = true;
    const { name, lambdas, again } = this.open[at];
    if (this.lambdas === lambdas) {
      return errorNode('#CYCLE!');
    }
    const node: AstNode = { kind: 'named', name: name.name };
    again.push(node);
    return node;
  }

  /** `formula` as it is in the cell the name is used in. */
  private moved(formula: string): ParseResult {
    const { row, col } = this.place;
    const text = shiftedDefinition(formula, row, col, (to) => {
      this.maxShift = Math.min(this.maxShift, (to < 0 ? 0 : MAX_REF_ROW + 1) - to - 1);
    });
    const parsed = parseFormula(text, anyName);
    return parsed.ok && this.shift !== 0 ? { ok: true, ast: raised(parsed.ast, this.shift) } : parsed;
  }
}

/**
 * The definition `formula`, which is written for one cell, for the one `rows`
 * down and `cols` to the right of it, or up and to the left when they are
 * negative. `reached` is told each row that moved, before one above the first
 * is counted from the last.
 */
export function shiftedDefinition(
  formula: string,
  rows: number,
  cols: number,
  reached?: (row: number) => void,
): string {
  const line = (at: number): number => {
    const to = rows + (at >= FILE_ROWS / 2 && at < FILE_ROWS ? at - FILE_ROWS : at);
    reached?.(to);
    return to < 0 ? to + FILE_ROWS : to;
  };
  const column = (at: number): number => (at + cols + COLUMNS) % COLUMNS;
  const cell = (ref: { row: number; col: number; absRow: boolean; absCol: boolean }) => ({
    row: ref.absRow ? ref.row : line(ref.row),
    col: ref.absCol ? ref.col : column(ref.col),
  });
  const within = (row: number): boolean => row <= MAX_REF_ROW;
  return refRewriter({
    mapRef: (ref) => {
      const to = cell(ref);
      return within(to.row) ? to : 'REF_ERROR';
    },
    mapRange: (from, to) => {
      const ends = { from: cell(from), to: cell(to) };
      return within(Math.max(ends.from.row, ends.to.row)) ? ends : 'REF_ERROR';
    },
    mapColSpan: (from, to) => ({
      from: from.abs ? from.index : column(from.index),
      to: to.abs ? to.index : column(to.index),
    }),
    mapRowSpan: (from, to) => {
      const ends = {
        from: from.abs ? from.index : line(from.index),
        to: to.abs ? to.index : line(to.index),
      };
      return within(Math.max(ends.from, ends.to)) ? ends : 'REF_ERROR';
    },
  })(formula);
}

const anyName = (): boolean => true;

function readName({ formula }: DefinedName): KnownName {
  const written = definitionFormula(formula);
  return { formula: written, moves: countsFromCell(written), parsed: parseFormula(written, anyName) };
}

/** Whether a part of a reference in `formula` is not fixed with `$`. */
export function countsFromCell(formula: string): boolean {
  let moves = false;
  const see = (fixed: boolean): void => {
    moves ||= !fixed;
  };
  refRewriter({
    mapRef: (ref) => {
      see(ref.absRow && ref.absCol);
      return ref;
    },
    mapRange: (from, to) => {
      see(from.absRow && from.absCol && to.absRow && to.absCol);
      return { from, to };
    },
    mapColSpan: (from, to) => {
      see(from.abs && to.abs);
      return { from: from.index, to: to.index };
    },
    mapRowSpan: (from, to) => {
      see(from.abs && to.abs);
      return { from: from.index, to: to.index };
    },
  })(formula);
  return moves;
}

/** `ast` with its rows that move `rows` further up, where a formula is worked out that many further down. */
function raised(ast: AstNode, rows: number): AstNode {
  switch (ast.kind) {
    case 'ref':
      return ast.absRow ? ast : { ...ast, row: ast.row - rows };
    case 'range':
      return {
        ...ast,
        from: raised(ast.from, rows) as typeof ast.from,
        to: raised(ast.to, rows) as typeof ast.to,
      };
    case 'rowrange':
      return {
        ...ast,
        fromRow: ast.absFrom ? ast.fromRow : ast.fromRow - rows,
        toRow: ast.absTo ? ast.toRow : ast.toRow - rows,
      };
    case 'sheets':
      return { ...ast, cells: raised(ast.cells, rows) as typeof ast.cells };
    default:
      return withParts(
        ast,
        partsOf(ast).map((part) => raised(part, rows)),
      );
  }
}
