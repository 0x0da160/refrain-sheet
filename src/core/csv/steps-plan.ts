// SPDX-License-Identifier: MIT
/**
 * What saved steps (docs/proposals/csv-steps.md) would do to a CSV file,
 * worked out before anything is written. Each step sees the values the
 * steps before it would leave and skips the rows they would delete, but the
 * document is not touched: the result is one set of cell changes and one
 * set of rows to delete, which the command layer applies as a single
 * history entry (the changes first, then the deletion), so one Undo undoes
 * the whole run and nothing half done ever reaches the document.
 *
 * The steps are the same tools as the menu's, on whole columns: a clean-up
 * step changes every field of its columns (fields past a row's end are not
 * there to change), and Remove Duplicate Rows deletes each row that repeats
 * an earlier one in its columns, as `src/core/csv/row-dedupe.ts` decides.
 * With a header row, row 1 is never changed, compared or deleted.
 */
import { makeCleaner } from '../clean-up';
import type { ResolvedCsvStep } from '../csv-steps';
import { forEachIndexSliced } from '../scheduler';
import type { CellChange } from '../workbook/history';
import type { LosslessDocument, RowDeletionCheck } from './lossless-document';
import { DuplicateRowFinder } from './row-dedupe';

/** What the steps would do. */
export interface CsvStepsPlan {
  /**
   * The cell changes, as an undoable `cells` operation takes them (a CSV
   * change names the original value as null), in rows that stay only.
   */
  changes: CellChange[];
  /** The rows to delete (visible row numbers before the run, ascending), and their records. */
  deletion: { rows: number[]; records: Uint32Array } | null;
  /** Per step: the cells a clean-up step changed, or the rows Remove Duplicate Rows deleted. */
  counts: number[];
}

/** Why the steps cannot run: a step whose deletion the file refuses (`checkRowDeletion`). */
export interface CsvStepsRefusal {
  step: number;
  /** The rows the run would have deleted by then, for the notice that says why. */
  rows: number[];
  reason: Exclude<RowDeletionCheck, { ok: true }>['reason'];
}

export interface PlanOptions {
  headerRow: boolean;
  /** Checked between time slices; true abandons the plan. */
  shouldStop?: () => boolean;
  /** Progress over all steps, for a busy indicator. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Plan `steps` on `doc` in time slices. Resolves with the plan, with the
 * step whose rows the file cannot delete, or with null when `shouldStop`
 * ended it.
 */
export async function planCsvSteps(
  doc: LosslessDocument,
  steps: readonly ResolvedCsvStep[],
  options: PlanOptions,
): Promise<{ plan: CsvStepsPlan } | { refused: CsvStepsRefusal } | null> {
  const first = options.headerRow ? 1 : 0;
  const rowCount = doc.rowCount;
  const perStep = Math.max(0, rowCount - first);
  const total = perStep * steps.length;
  /** Values the steps so far would write, by row, then column. */
  const pending = new Map<number, Map<number, string>>();
  const valueAt = (row: number, col: number): string => pending.get(row)?.get(col) ?? doc.getValue(row, col);
  const deleted = new Set<number>();
  const counts: number[] = [];

  for (const [index, step] of steps.entries()) {
    if (options.shouldStop?.()) {
      return null; // a slice checks only after it yields, which a small file never does
    }
    const progress = options.onProgress
      ? (done: number) => options.onProgress?.(index * perStep + done, total)
      : undefined;
    const slices = { shouldStop: options.shouldStop, onProgress: progress };
    let count = 0;
    let finished: boolean;
    if (step.kind === 'cleanUp') {
      const cleaner = makeCleaner(step.options);
      if (!cleaner.ok) {
        throw new Error(`steps were not checked: ${cleaner.error}`);
      }
      finished = await forEachIndexSliced(
        perStep,
        (i) => {
          const row = first + i;
          if (deleted.has(row)) {
            return;
          }
          const fields = doc.fieldCount(row);
          for (const col of step.columns) {
            if (col >= fields) {
              break;
            }
            const value = valueAt(row, col);
            const after = cleaner.clean(value);
            if (after !== value) {
              let cells = pending.get(row);
              if (!cells) {
                cells = new Map();
                pending.set(row, cells);
              }
              cells.set(col, after);
              count += 1;
            }
          }
        },
        slices,
      );
    } else {
      const finder = new DuplicateRowFinder(doc, step.columns, (row, col) => pending.get(row)?.get(col));
      finished = await forEachIndexSliced(
        perStep,
        (i) => {
          const row = first + i;
          if (!deleted.has(row)) {
            finder.add(row);
          }
        },
        slices,
      );
      if (finished) {
        const { duplicates } = finder.result;
        if (duplicates.length > 0) {
          const rows = [...deleted, ...duplicates].sort((a, b) => a - b);
          const check = doc.checkRowDeletion(rows);
          if (!check.ok) {
            return { refused: { step: index, rows, reason: check.reason } };
          }
          for (const row of duplicates) {
            deleted.add(row);
          }
        }
        count = duplicates.length;
      }
    }
    if (!finished) {
      return null;
    }
    counts.push(count);
  }

  const changes: CellChange[] = [];
  for (const [row, cells] of [...pending].sort(([a], [b]) => a - b)) {
    if (deleted.has(row)) {
      continue; // the run deletes the row: its edits would only come back with Undo
    }
    for (const [col, after] of [...cells].sort(([a], [b]) => a - b)) {
      const current = doc.getValue(row, col);
      if (after === current) {
        continue; // a later step put the value back
      }
      changes.push({
        row,
        col,
        before: doc.isEdited(row, col) ? current : null,
        after: after === doc.getOriginalValue(row, col) ? null : after,
      });
    }
  }
  let deletion: CsvStepsPlan['deletion'] = null;
  if (deleted.size > 0) {
    const rows = [...deleted].sort((a, b) => a - b);
    const check = doc.checkRowDeletion(rows);
    if (!check.ok) {
      throw new Error(`a deletion checked step by step was refused: ${check.reason}`);
    }
    deletion = { rows, records: check.records };
  }
  return { plan: { changes, deletion, counts } };
}
