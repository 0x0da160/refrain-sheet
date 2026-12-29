// SPDX-License-Identifier: MIT
/**
 * The last argument of `SUMIF` and `AVERAGEIF`: only where it begins counts.
 * The cells added up are as many as those the criterion is asked of, so
 * `SUMIF(A1:A9,">5",B1)` adds up cells of `B1:B9`. Working that out while the
 * formula is read keeps a change of any of those cells known to it.
 */
import type { AstNode, CellsNode, RefNode } from './ast';
import { MAX_REF_COLUMN, MAX_REF_ROW } from './refs';

const TAKES_SIZE = new Set(['SUMIF', 'AVERAGEIF']);

/** The two ends of cells that are neither whole rows nor whole columns, the upper left one first. */
function endsOf(cells: AstNode): { first: RefNode; last: RefNode } | null {
  if (cells.kind === 'ref') {
    return { first: cells, last: cells };
  }
  if (cells.kind !== 'range') {
    return null;
  }
  const { from, to } = cells;
  return from.row <= to.row && from.col <= to.col ? { first: from, last: to } : null;
}

/** The cell that `cells` begin with, or null when they are no cells written out. */
function beginOf(cells: AstNode): RefNode | null {
  switch (cells.kind) {
    case 'ref':
    case 'range':
      return endsOf(cells)?.first ?? null;
    case 'colrange':
      return { kind: 'ref', row: 0, col: Math.min(cells.fromCol, cells.toCol), absRow: true };
    case 'rowrange':
      return { kind: 'ref', row: Math.min(cells.fromRow, cells.toRow), col: 0 };
    default:
      return null;
  }
}

/** As many cells as `asked`, from where `added` begins; null when that cannot be said here. */
function resized(asked: AstNode, added: AstNode): CellsNode | null {
  const begin = beginOf(added);
  const sheet = 'sheet' in added && added.sheet !== undefined ? { sheet: added.sheet } : {};
  if (!begin) {
    return null;
  }
  if (asked.kind === 'colrange') {
    const toCol = begin.col + Math.abs(asked.toCol - asked.fromCol);
    return begin.row === 0 && toCol <= MAX_REF_COLUMN
      ? { kind: 'colrange', fromCol: begin.col, toCol, ...sheet }
      : null;
  }
  const ends = endsOf(asked);
  if (!ends) {
    return null;
  }
  const row = begin.row + ends.last.row - ends.first.row;
  const col = begin.col + ends.last.col - ends.first.col;
  // How far the end goes when the formula is filled down a row: it has to be nothing, or as far.
  const goes = Number(!begin.absRow) + Number(!ends.last.absRow) - Number(!ends.first.absRow);
  if (row > MAX_REF_ROW || col > MAX_REF_COLUMN || goes < 0 || goes > 1) {
    return null;
  }
  const from: RefNode = { ...begin, ...sheet };
  const to: RefNode = { kind: 'ref', row, col, ...(goes === 0 && { absRow: true as const }) };
  return row === begin.row && col === begin.col && goes === Number(!begin.absRow)
    ? from
    : { kind: 'range', from, to, ...sheet };
}

const isSame = (a: AstNode, b: AstNode): boolean =>
  a.kind === b.kind &&
  (a.kind === 'colrange' && b.kind === 'colrange'
    ? a.fromCol === b.fromCol && a.toCol === b.toCol
    : a.kind === 'range' &&
      b.kind === 'range' &&
      a.to.row === b.to.row &&
      a.to.col === b.to.col &&
      a.to.absRow === b.to.absRow);

/** The arguments of a call of `name`, the cells to add up as large as those asked. */
export function withSumRange(name: string, args: AstNode[]): AstNode[] {
  if (args.length !== 3 || !TAKES_SIZE.has(name)) {
    return args;
  }
  const cells = resized(args[0], args[2]);
  return cells === null || isSame(cells, args[2]) ? args : [args[0], args[1], cells];
}
