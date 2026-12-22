// SPDX-License-Identifier: MIT
/**
 * Run Steps on Several Files: saved steps (or a routine) run on one file's
 * bytes, away from any open tab. The file is read as opening it would read
 * it, its columns are found by the same lookup Run Steps uses (every one
 * must be found: no one is there to choose), the steps are planned and
 * applied as a run on an open file applies them, the result is checked
 * against the routine's check sheet, and it is written in the routine's
 * save settings, or as it was read. Only the changed fields and the deleted
 * rows differ from the original bytes, as when the file is saved after a
 * run. The original bytes are never changed.
 */
import { lookUpCheckColumns } from '../csv-check';
import { routineDifferences, saveOptionsFor, type RoutineDifference } from '../csv-routine';
import {
  lookUpColumns,
  removesLeadingNotes,
  resolveCsvSteps,
  type CsvSteps,
  type StepColumn,
} from '../csv-steps';
import { forEachIndexSliced } from '../scheduler';
import { encodingWithUnsafeRowEnds } from './encoding';
import { ImportCheckScan } from './import-check';
import { LosslessDocument } from './lossless-document';
import { KEEP_SAVE_OPTIONS, serializeDocument } from './serializer';
import { planCsvSteps } from './steps-plan';

/** Why steps did not run on a file, or why its result was not written. */
export type RoutineRunProblem =
  /** The file has problems opening would show first (broken quotes, bytes the encoding cannot read). */
  | { kind: 'problems'; count: number }
  /** Columns the steps name that the file has none or several of. */
  | { kind: 'columns'; columns: StepColumn[] }
  /** The file cannot delete the rows a step would (`checkRowDeletion`). */
  | { kind: 'refused'; step: number }
  /** The pattern of a step takes too long to match some value. */
  | { kind: 'tooSlow'; step: number }
  /** Cells hold characters the routine's encoding cannot represent, so nothing was written. */
  | { kind: 'unrepresentable'; cells: number }
  /** Reading or writing failed. */
  | { kind: 'failed'; message: string };

/** What running steps on one file did. */
export interface RoutineRunResult {
  /** What differs from the routine, as read (before the steps). */
  differences: RoutineDifference[];
  /** Per step: the cells it changed, or the rows it deleted; empty when the steps did not run. */
  counts: number[];
  /**
   * The routine's check sheet on the result, as written (or as edited when
   * it could not be written): how many rules it breaks and how many cells
   * fail one. Null without a check sheet, or when the steps did not run.
   */
  check: { rules: number; cells: number } | null;
  /** The file to write, or null when there is none to write. */
  output: Uint8Array | null;
  problem: RoutineRunProblem | null;
}

/** The values of `row`, one per column (empty past the row's last field). */
function rowValues(doc: LosslessDocument, row: number): string[] {
  const fields = row < doc.rowCount ? doc.fieldCount(row) : 0;
  return Array.from({ length: doc.columnCount }, (_, col) => (col < fields ? doc.getValue(row, col) : ''));
}

const failed = (problem: RoutineRunProblem, differences: RoutineDifference[] = []): RoutineRunResult => ({
  differences,
  counts: [],
  check: null,
  output: null,
  problem,
});

/** Run `steps` on a file's bytes. The CSV engine must be ready (`initCsvEngine`). */
export async function runStepsOnBytes(bytes: Uint8Array, steps: CsvSteps): Promise<RoutineRunResult> {
  let doc: LosslessDocument;
  try {
    doc = LosslessDocument.fromBytes(bytes);
  } catch (err) {
    return failed({ kind: 'failed', message: err instanceof Error ? err.message : String(err) });
  }
  if (doc.diagnostics.length > 0) {
    return failed({ kind: 'problems', count: doc.diagnostics.length });
  }
  // Row 1, or the first row after the notes: the headings the steps name columns by.
  const headings = rowValues(doc, removesLeadingNotes(steps) ? doc.leadingNoteRows : 0);
  const differences = routineDifferences(steps, {
    headings,
    encoding: doc.encoding,
    hasBom: doc.hasBom,
    lineEndings: doc.lineEndings,
  });
  const lookups = lookUpColumns(steps, headings);
  const unfound = lookups.filter((lookup) => lookup.status !== 'found').map((lookup) => lookup.column);
  if (unfound.length > 0) {
    return failed({ kind: 'columns', columns: unfound }, differences);
  }
  const columnAt = new Map(
    lookups.map((lookup) => [lookup.key, lookup.status === 'found' ? lookup.index : -1] as const),
  );
  const resolved = resolveCsvSteps(steps, columnAt);
  if (!resolved) {
    return failed({ kind: 'columns', columns: [] }, differences);
  }
  const firstDeletion = resolved.findIndex((step) => step.kind !== 'cleanUp');
  if (firstDeletion >= 0 && encodingWithUnsafeRowEnds(bytes, doc.encoding) !== null) {
    // As `refusesCsvRowDeletion`: a row boundary may not be a character boundary there.
    return failed({ kind: 'refused', step: firstDeletion }, differences);
  }
  const planned = await planCsvSteps(doc, resolved, { headerRow: steps.headerRow });
  if (!planned) {
    return failed({ kind: 'failed', message: 'stopped' }, differences);
  }
  if ('refused' in planned) {
    return failed({ kind: 'refused', step: planned.refused.step }, differences);
  }
  if ('tooSlow' in planned) {
    return failed({ kind: 'tooSlow', step: planned.tooSlow }, differences);
  }
  const { changes, deletion, counts } = planned.plan;
  // Cells first, then rows, as one history entry applies a run to an open file.
  for (const change of changes) {
    doc.setValue(change.row, change.col, change.after ?? doc.getOriginalValue(change.row, change.col));
  }
  if (deletion) {
    doc.deleteRecords(deletion.records);
  }
  const result: RoutineRunResult = { differences, counts, check: null, output: null, problem: null };
  let checked: LosslessDocument = doc;
  try {
    const written = serializeDocument(doc, steps.save ? saveOptionsFor(steps.save) : KEEP_SAVE_OPTIONS);
    if (!written.ok) {
      result.problem = { kind: 'unrepresentable', cells: written.unrepresentable.length };
    } else {
      result.output = written.bytes;
      // The file as written is what is checked: its encoding and line endings are the routine's.
      checked = LosslessDocument.fromBytes(written.bytes, {
        encoding: steps.save?.encoding ?? doc.encoding,
        delimiter: doc.delimiter,
      });
    }
  } catch (err) {
    result.problem = { kind: 'failed', message: err instanceof Error ? err.message : String(err) };
  }
  if (steps.check) {
    // A check sheet reads row 1 as the headings, as Check Import does on an open file.
    const columnAt = new Map<string, number>();
    for (const lookup of lookUpCheckColumns(steps.check, rowValues(checked, 0))) {
      if (lookup.status === 'found') {
        columnAt.set(lookup.key, lookup.index);
      }
    }
    const scan = new ImportCheckScan(checked, steps.check, columnAt);
    await forEachIndexSliced(checked.rowCount, (row) => scan.scanRow(row));
    const found = scan.result();
    // A pattern that took too long has not passed, even with no cell found to fail it.
    const untested = found.stoppedRegex.filter(
      (rule) => !found.failures.some((failure) => failure.kind === 'regex' && failure.columnRule === rule),
    );
    result.check = {
      rules: found.file.length + found.failures.length + untested.length,
      cells: found.failures.reduce((n, failure) => n + failure.count, 0),
    };
  }
  return result;
}
