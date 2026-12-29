// SPDX-License-Identifier: MIT
/** Finds the values of pivot tables for `GETPIVOTDATA`: of those a file brought, and of the app's own. */
import { summaryDigest } from '../pivot';
import { type AskedItem, type PivotBlock, pivotCell } from '../pivot/block';
import { summaryBlock } from '../pivot/summary-block';
import type { RecalcHost } from './recalc-engine';
import type { Worksheet } from './worksheet';

export class PivotValues {
  /** The block of each of the app's own pivot table sheets, as of a revision of the workbook. */
  private readonly own = new WeakMap<Worksheet, { revision: number; block: PivotBlock | null }>();

  constructor(private readonly host: Pick<RecalcHost, 'sheets' | 'revisionCounter'>) {}

  /** The cell with the value asked for in the pivot table that `row` and `col` are in; null when there is none. */
  cellOf(
    sheet: Worksheet,
    { row, col }: { row: number; col: number },
    value: string,
    items: readonly AskedItem[],
  ): { row: number; col: number } | null {
    const summary = sheet.pivot && this.summaryOf(sheet);
    const block = [...sheet.pivotBlocks, ...(summary ? [summary] : [])].find(
      ({ top, left, bottom, right }) => row >= top && row <= bottom && col >= left && col <= right,
    );
    const found = block && pivotCell(block, value, items);
    return found ? { row: block.top + found.row, col: block.left + found.col } : null;
  }

  /** Where the summary is still as it was written: its rows and columns are told by their labels. */
  private summaryOf(sheet: Worksheet): PivotBlock | null {
    const revision = this.host.revisionCounter;
    const known = this.own.get(sheet);
    if (known?.revision === revision) {
      return known.block;
    }
    const record = sheet.pivot!;
    const cell = (row: number, col: number): string => sheet.getValue(row, col);
    const source = this.host.sheets.find(({ id }) => id === record.sourceId);
    const block =
      summaryDigest(record.rows, record.cols, cell) === record.digest
        ? summaryBlock(record, cell, (field) => source?.getValue(0, field).trim())
        : null;
    this.own.set(sheet, { revision, block });
    return block;
  }
}
