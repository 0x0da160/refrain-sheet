// SPDX-License-Identifier: MIT
/**
 * The cells that references written in a formula name, worked out from the
 * reference alone: no cell is read, so `=ROW(A1)` in A1 is not a circular
 * reference.
 */
import type { AstNode, CellsNode } from './ast';
import { boundsFor, type EvalContext } from './eval-context';
import type { Area, Areas, RefArea } from './functions';
import { sheetNameKey } from './refs';
import { EMPTY_VALUE, errorValue } from './value';

const REF_ERROR = { ok: false, error: errorValue('#REF!') } as const;

/** Two written ends, in either order, as an inclusive `[first, last]`. */
const ends = (a: number, b: number): [number, number] => (a <= b ? [a, b] : [b, a]);

/**
 * The cells of `node`, whose relative rows move by `shift`. A whole-column or
 * whole-row range spans the used rows or columns of its worksheet; one with
 * none has its last before its first. A worksheet that does not exist is
 * `#REF!`.
 */
export function areaOf(
  node: CellsNode,
  ctx: EvalContext,
  shift: number,
  sheet: string | undefined = node.sheet,
): Area {
  const bounds = boundsFor(sheet, ctx);
  if (!bounds) {
    return REF_ERROR;
  }
  const row = (written: number, fixed: true | undefined): number => (fixed ? written : written + shift);
  let rows: [number, number];
  let cols: [number, number];
  switch (node.kind) {
    case 'ref':
      rows = ends(row(node.row, node.absRow), row(node.row, node.absRow));
      cols = [node.col, node.col];
      break;
    case 'range':
      rows = ends(row(node.from.row, node.from.absRow), row(node.to.row, node.to.absRow));
      cols = ends(node.from.col, node.to.col);
      break;
    case 'colrange':
      rows = [0, bounds.rows - 1];
      cols = ends(node.fromCol, node.toCol);
      break;
    case 'rowrange':
      rows = ends(row(node.fromRow, node.absFrom), row(node.toRow, node.absTo));
      cols = [0, bounds.cols - 1];
      break;
  }
  return { ok: true, area: { top: rows[0], bottom: rows[1], left: cols[0], right: cols[1], sheet } };
}

/** The cells of `node` on each worksheet from `first` to `last`, whichever comes first. */
export function areasOnSheets(
  node: CellsNode,
  first: string,
  last: string,
  ctx: EvalContext,
  shift: number,
): Areas {
  const names = ctx.sheetNames?.() ?? [];
  const place = (name: string): number => names.findIndex((one) => sheetNameKey(one) === sheetNameKey(name));
  const [from, to] = ends(place(first), place(last));
  if (from < 0) {
    return REF_ERROR;
  }
  const areas: RefArea[] = [];
  for (const name of names.slice(from, to + 1)) {
    const at = areaOf(node, ctx, shift, name);
    if (!at.ok) {
      return at;
    }
    areas.push(at.area);
  }
  return { ok: true, areas };
}

/** Whether both are on one worksheet: one without a name is the formula's own. */
function sameSheet(a: RefArea, b: RefArea, ctx: EvalContext): boolean {
  if (a.sheet === b.sheet) {
    return true;
  }
  const own = a.sheet === undefined || b.sheet === undefined ? ctx.sheetNames?.()[ctx.sheetIndex ?? 0] : '';
  const [one, other] = [a.sheet ?? own, b.sheet ?? own];
  return one !== undefined && other !== undefined && sheetNameKey(one) === sheetNameKey(other);
}

/** The cells that an area of `a` and one of `b` both have; `#NULL!` when there are none. */
export function commonAreas(a: Areas, b: Areas, ctx: EvalContext): Areas {
  if (!a.ok || !b.ok) {
    return a.ok ? b : a;
  }
  const areas: RefArea[] = [];
  for (const one of a.areas) {
    for (const other of b.areas) {
      const [top, bottom] = [Math.max(one.top, other.top), Math.min(one.bottom, other.bottom)];
      const [left, right] = [Math.max(one.left, other.left), Math.min(one.right, other.right)];
      if (sameSheet(one, other, ctx) && top <= bottom && left <= right) {
        areas.push({ top, bottom, left, right, sheet: one.sheet });
      }
    }
  }
  return areas.length > 0 ? { ok: true, areas } : { ok: false, error: errorValue('#NULL!') };
}

/** The smallest range with all of `a` and `b` in it. */
export function spanOf(a: Areas, b: Areas, ctx: EvalContext): Areas {
  if (!a.ok || !b.ok) {
    return a.ok ? b : a;
  }
  const [first, ...others] = [...a.areas, ...b.areas];
  if (others.some((area) => !sameSheet(first, area, ctx))) {
    return { ok: false, error: errorValue('#VALUE!') };
  }
  const all = [first, ...others];
  const area = {
    top: Math.min(...all.map(({ top }) => top)),
    bottom: Math.max(...all.map(({ bottom }) => bottom)),
    left: Math.min(...all.map(({ left }) => left)),
    right: Math.max(...all.map(({ right }) => right)),
    sheet: first.sheet,
  };
  return { ok: true, areas: [area] };
}

/** Areas that a function gives, whose last row or column may be left open (`Infinity`), on worksheets there are. */
export function withinSheets(at: Areas | null, ctx: EvalContext): Areas | null {
  if (!at?.ok) {
    return at;
  }
  const areas: RefArea[] = [];
  for (const area of at.areas) {
    const bounds = boundsFor(area.sheet, ctx);
    if (!bounds) {
      return REF_ERROR;
    }
    areas.push({
      ...area,
      bottom: area.bottom === Infinity ? bounds.rows - 1 : area.bottom,
      right: area.right === Infinity ? bounds.cols - 1 : area.right,
    });
  }
  return { ok: true, areas };
}

const ENDLESS = { rowCount: Infinity, columnCount: Infinity };
/** Worksheets of any name whose rows and columns go on. */
const ANYWHERE: EvalContext = {
  ...ENDLESS,
  getCell: () => EMPTY_VALUE,
  getSheetCell: () => EMPTY_VALUE,
  getSheetBounds: () => ENDLESS,
};

/** The cells that `ast` is written as, a whole column to `Infinity`; null when it is something else. */
export function writtenArea(ast: AstNode): RefArea | null {
  switch (ast.kind) {
    case 'ref':
    case 'range':
    case 'colrange':
    case 'rowrange': {
      const at = areaOf(ast, ANYWHERE, 0);
      return at.ok ? at.area : null;
    }
    default:
      return null;
  }
}
