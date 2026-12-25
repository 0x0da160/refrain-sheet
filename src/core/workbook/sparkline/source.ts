// SPDX-License-Identifier: MIT
/**
 * The cells the values of a sparkline are in. An entry of a worksheet keeps
 * them as a formula for its first cell; this says which ones they are for
 * another cell of it, and the other way round.
 */
import { cellLabel, parseFormula, quoteSheetName, shiftFormulaRefs } from '../../formula';
import type { PrintArea } from '../../print-layout';
import { placedOn } from '../rules/area';
import type { SparklineLook, Sparklines } from './rule';

/** Cells of a worksheet, by its name; the worksheet the sparkline is on when it has none. */
export interface SourceCells extends PrintArea {
  sheet?: string;
}

/** A sparkline of one cell, with the cells of its values. */
export interface OneSparkline {
  row: number;
  col: number;
  source: SourceCells;
}

/** The cells that `formula`, written for the first cell of `own`, names for the one at `row`, `col`; null when it names none. */
export function sourceCells(own: Sparklines, formula: string, row: number, col: number): SourceCells | null {
  const parsed = parseFormula(shiftFormulaRefs(formula, row - own.top, col - own.left));
  if (!parsed.ok) {
    return null;
  }
  const { ast } = parsed;
  switch (ast.kind) {
    case 'ref':
      return { sheet: ast.sheet, top: ast.row, left: ast.col, bottom: ast.row, right: ast.col };
    case 'range':
      return {
        sheet: ast.sheet,
        top: Math.min(ast.from.row, ast.to.row),
        left: Math.min(ast.from.col, ast.to.col),
        bottom: Math.max(ast.from.row, ast.to.row),
        right: Math.max(ast.from.col, ast.to.col),
      };
    case 'colrange': {
      const [left, right] = [Math.min(ast.fromCol, ast.toCol), Math.max(ast.fromCol, ast.toCol)];
      return { sheet: ast.sheet, top: 0, left, bottom: Infinity, right };
    }
    case 'rowrange': {
      const [top, bottom] = [Math.min(ast.fromRow, ast.toRow), Math.max(ast.fromRow, ast.toRow)];
      return { sheet: ast.sheet, top, left: 0, bottom, right: Infinity };
    }
    default:
      return null;
  }
}

/** A formula that names cells. */
export function sourceFormula({ sheet, top, left, bottom, right }: SourceCells): string {
  const from = cellLabel(top, left);
  const cells = top === bottom && left === right ? from : `${from}:${cellLabel(bottom, right)}`;
  return `=${sheet === undefined ? '' : `${quoteSheetName(sheet)}!`}${cells}`;
}

/** The cells of `list` as few ranges: runs down a column, those of the same rows as one. */
function rangesOf(list: ReadonlyArray<{ row: number; col: number }>): PrintArea[] {
  const runs: PrintArea[] = [];
  for (const { row, col } of [...list].sort((a, b) => a.col - b.col || a.row - b.row)) {
    const last = runs[runs.length - 1];
    if (last?.left === col && last.bottom === row - 1) last.bottom = row;
    else if (last?.left !== col || last.bottom !== row)
      runs.push({ top: row, left: col, bottom: row, right: col });
  }
  const out: PrintArea[] = [];
  const open = new Map<string, PrintArea>();
  for (const run of runs) {
    const rows = `${run.top}:${run.bottom}`;
    const beside = open.get(rows);
    if (beside?.right === run.left - 1) beside.right = run.right;
    else {
      open.set(rows, run);
      out.push(run);
    }
  }
  return out;
}

/**
 * The entries for sparklines of one look: those whose values are as far from
 * them as with others are one entry, of at most `most` ranges.
 */
export function entriesOf(
  look: SparklineLook & Pick<Sparklines, 'dates'>,
  list: readonly OneSparkline[],
  most: number,
): Sparklines[] {
  const alike = new Map<string, OneSparkline[]>();
  for (const own of list) {
    const { sheet, top, left, bottom, right } = own.source;
    const key = JSON.stringify([top - own.row, left - own.col, bottom - own.row, right - own.col, sheet]);
    const known = alike.get(key);
    if (known) known.push(own);
    else alike.set(key, [own]);
  }
  return [...alike.values()].flatMap((cells) => {
    const { row, col, source } = cells[0];
    const ranges = rangesOf(cells);
    const parts = Array.from({ length: Math.ceil(ranges.length / most) }, (_, i) =>
      ranges.slice(i * most, (i + 1) * most),
    );
    return parts.map((areas) => {
      const placed = placedOn({ ...areas[0], source: '', ...look }, areas)!;
      const formula = shiftFormulaRefs(sourceFormula(source), placed.top - row, placed.left - col);
      return { ...placed, source: formula };
    });
  });
}

// ----- As a person writes them -----

const ANYWHERE = { top: 0, left: 0, bottom: 0, right: 0, source: '', kind: 'line', color: '' } as const;

/** The cells that `text` names, such as `B2:E9` or `Data!B2:E9`, or null. */
export const readSource = (text: string): SourceCells | null =>
  sourceCells(ANYWHERE, `=${text.trim().replace(/^=/, '')}`, 0, 0);

export const sourceText = (cells: SourceCells): string => sourceFormula(cells).slice(1);

const sizeOf = ({ top, left, bottom, right }: PrintArea): { rows: number; cols: number } => ({
  rows: bottom - top + 1,
  cols: right - left + 1,
});

/**
 * A sparkline in each cell of `cells`, which are in one row or column: each
 * has a row or a column of `source`, whichever there are as many of. Null
 * when there are not.
 */
export function placedSparklines(source: SourceCells, cells: PrintArea): OneSparkline[] | null {
  const { rows, cols } = sizeOf(cells);
  const values = sizeOf(source);
  const count = rows * cols;
  if (count === 1) {
    const isLine = values.rows === 1 || values.cols === 1;
    return isLine ? [{ row: cells.top, col: cells.left, source }] : null;
  }
  if (rows > 1 && cols > 1) {
    return null;
  }
  const isDown = rows > 1;
  const byRow = values.rows === count && (isDown || values.cols !== count);
  if (!byRow && values.cols !== count) {
    return null;
  }
  return Array.from({ length: count }, (_, i) => ({
    row: cells.top + (isDown ? i : 0),
    col: cells.left + (isDown ? 0 : i),
    source: byRow
      ? { ...source, top: source.top + i, bottom: source.top + i }
      : { ...source, left: source.left + i, right: source.left + i },
  }));
}

/** The one range all values of `own` are in and its cells, the way {@link placedSparklines} parts them, or null. */
export function joinedSource(own: Sparklines): { source: SourceCells; cells: PrintArea } | null {
  const { areas, top, left, bottom, right } = own;
  const first = sourceCells(own, own.source, top, left);
  const last = sourceCells(own, own.source, bottom, right);
  if (areas || !first || !last) {
    return null;
  }
  const source = { ...first, bottom: last.bottom, right: last.right };
  const cells = { top, left, bottom, right };
  const placed = placedSparklines(source, cells);
  return placed && sourceFormula(placed[0].source) === sourceFormula(first) ? { source, cells } : null;
}
