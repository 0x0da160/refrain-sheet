// SPDX-License-Identifier: MIT
/**
 * What saved steps (knowledge/formats/csv-steps.md) would do to a CSV file,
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
 *
 * Remove Notes Above Table, only ever the first step, deletes the file's
 * `#` notes above the table (`LosslessDocument.leadingNoteRows`); the steps
 * after it then start at the first row after the notes, which is their row 1.
 */
import { makeCleaner } from '../clean-up';
import type { ResolvedCsvStep } from '../csv-steps';
import { PatternTooSlow } from '../pattern';
import { forEachIndexSliced } from '../scheduler';
import type { CellChange } from '../workbook/history';
import type { LosslessDocument } from './lossless-document';
import type { RowDeletionCheck } from './row-deletion';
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
  /** Per step: the cells a clean-up step changed, or the rows a deleting step deleted. */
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
 * step whose rows the file cannot delete, with the index of a step whose
 * pattern takes too long to match some value, or with null when `shouldStop`
 * ended it.
 */
export async function planCsvSteps(
  doc: LosslessDocument,
  steps: readonly ResolvedCsvStep[],
  options: PlanOptions,
): Promise<{ plan: CsvStepsPlan } | { refused: CsvStepsRefusal } | { tooSlow: number } | null> {
  // The notes are the rows above the table, so only a first step removes them.
  const notesStep = steps[0]?.kind === 'removeLeadingNotes' ? 1 : 0;
  if (steps.slice(notesStep).some((step) => step.kind === 'removeLeadingNotes')) {
    throw new Error('Remove Notes Above Table can only be the first step');
  }
  const notes = notesStep === 1 ? doc.leadingNoteRows : 0;
  const first = notes + (options.headerRow ? 1 : 0);
  const rowCount = doc.rowCount;
  const perStep = Math.max(0, rowCount - first);
  const total = perStep * (steps.length - notesStep);
  /** Values the steps so far would write, by row, then column. */
  const pending = new Map<number, Map<number, string>>();
  const valueAt = (row: number, col: number): string => pending.get(row)?.get(col) ?? doc.getValue(row, col);
  const deleted = new Set<number>();
  const counts: number[] = [];

  for (const [index, step] of steps.entries()) {
    if (options.shouldStop?.()) {
      return null; // a slice checks only after it yields, which a small file never does
    }
    if (step.kind === 'removeLeadingNotes') {
      // The notes are the file's first `notes` rows; a sort changes only the view, not these row numbers.
      const rows = Array.from({ length: notes }, (_, row) => row);
      if (rows.length > 0) {
        const check = doc.checkRowDeletion(rows);
        if (!check.ok) {
          return { refused: { step: index, rows, reason: check.reason } };
        }
        for (const row of rows) {
          deleted.add(row);
        }
      }
      counts.push(rows.length);
      continue;
    }
    const progress = options.onProgress
      ? (done: number) => options.onProgress?.((index - notesStep) * perStep + done, total)
      : undefined;
    const slices = { shouldStop: options.shouldStop, onProgress: progress };
    let count = 0;
    let finished: boolean;
    if (step.kind === 'cleanUp') {
      const cleaner = makeCleaner(step.options);
      if (!cleaner.ok) {
        throw new Error(`steps were not checked: ${cleaner.error}`);
      }
      const cleanRow = (row: number): void => {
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
      };
      try {
        finished = await forEachIndexSliced(
          perStep,
          (i) => {
            if (!deleted.has(first + i)) {
              cleanRow(first + i);
            }
          },
          slices,
        );
      } catch (err) {
        if (err instanceof PatternTooSlow) {
          return { tooSlow: index };
        }
        throw err;
      }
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
  return { plan: { ...planned(doc, pending, deleted), counts } };
}

/** The cell changes and the deletion that the values `pending` and the rows `deleted` make. */
function planned(
  doc: LosslessDocument,
  pending: ReadonlyMap<number, ReadonlyMap<number, string>>,
  deleted: ReadonlySet<number>,
): Omit<CsvStepsPlan, 'counts'> {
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
  return { changes, deletion };
}
