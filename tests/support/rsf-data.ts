// SPDX-License-Identifier: MIT
/** Test helpers: the parts of a workbook's `.rsf` data that are objects of their own, from plain values. */
import { rsfContent, type RsfWorkbookData } from '../../src/core/rsf/codec';
import { RsfHistorySnapshot } from '../../src/core/rsf/history';
import type { CellStyle } from '../../src/core/workbook/cell/style';
import { SparseCellMap } from '../../src/core/workbook/sparse-cell-map';

/** The styles of a worksheet from [row, col, style] triples. */
export function stylesOf(cells: ReadonlyArray<[number, number, CellStyle]>): SparseCellMap<CellStyle> {
  const styles = new SparseCellMap<CellStyle>();
  for (const [row, col, style] of cells) {
    styles.put(row, col, style);
  }
  return styles;
}

/** The version that a save of `data` at `timestamp` keeps. */
export function versionOf(timestamp: number, data: RsfWorkbookData): RsfHistorySnapshot {
  return new RsfHistorySnapshot(timestamp, rsfContent(data));
}

/** What versions hold, to compare: when they were kept, and their workbooks. */
export function versionsOf(
  history: readonly RsfHistorySnapshot[] | undefined,
): Array<{ timestamp: number; workbook: unknown }> | undefined {
  return history?.map((version) => ({ timestamp: version.timestamp, workbook: version.workbook() }));
}
