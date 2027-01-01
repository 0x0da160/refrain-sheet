// SPDX-License-Identifier: MIT
/**
 * What one look through a whole workbook finds, for File > Check Before
 * Sending…: the formulas that end in an error, the cells that break their
 * rule, and what is in the file but not in sight. Read-only.
 */
import type { PacedWork } from '../paced-work';
import type { RsfDocument } from '../rsf/document';
import { countHidden } from './hidden-lines';
import { findCellProblems } from './validation/scan';
import type { Worksheet } from './worksheet';

export interface WorkbookOverview {
  /** Cells with something wrong, `isMore` when the check stopped at its limit. */
  cells: { errors: number; broken: number; isMore: boolean };
  hiddenSheets: number;
  hiddenRows: number;
  hiddenCols: number;
  /** The first worksheet that is shown and has hidden rows or columns. */
  hidesLines: Worksheet | null;
  comments: number;
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, n) => total + n, 0);

/** Look through all of `doc`. */
export function* lookThroughWorkbook(doc: RsfDocument): PacedWork<WorkbookOverview> {
  const { issues, truncated } = yield* findCellProblems(doc, doc.sheets);
  const errors = issues.filter(({ problem }) => problem === 'formulaError').length;
  const grids = doc.sheets.filter(({ kind, paper }) => kind === 'grid' && paper === undefined);
  return {
    cells: { errors, broken: issues.length - errors, isMore: truncated },
    hiddenSheets: doc.sheets.filter(({ hidden }) => hidden).length,
    hiddenRows: sum(grids.map(({ hiddenRows }) => countHidden(hiddenRows))),
    hiddenCols: sum(grids.map(({ hiddenCols }) => countHidden(hiddenCols))),
    hidesLines:
      grids.find(
        ({ hidden, hiddenRows, hiddenCols }) => !hidden && hiddenRows.length + hiddenCols.length > 0,
      ) ?? null,
    comments: sum(doc.sheets.map(({ commentedCellCount }) => commentedCellCount)),
  };
}
