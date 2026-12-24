// SPDX-License-Identifier: MIT
/**
 * Routines (knowledge/formats/csv-check-sheets.md, decision 9): saved steps
 * that also hold the shape of the file they are for (`match`), the check
 * sheet it must pass and how it is saved (`src/core/csv-steps.ts`). This
 * module compares a routine with a file: whether the file is of its shape,
 * and what differs from it, so the app can offer the routine when such a
 * file is opened and say what changed since last time before it runs. It
 * never runs anything.
 */
import type { CsvSteps, CsvStepsSaveSettings } from './csv-steps';
import type { EncodingId } from './csv/encoding';
import type { SaveOptions } from './csv/serializer';

/** What a routine is compared with: a CSV file as it was read. */
export interface RoutineFile {
  /** Row 1 (after any notes above the table), one value per column. */
  headings: readonly string[];
  encoding: EncodingId;
  hasBom: boolean;
  /** How many records end with each line ending. */
  lineEndings: { readonly crlf: number; readonly lf: number; readonly cr: number };
}

/** One way a file differs from a routine. */
export type RoutineDifference =
  | {
      kind: 'headings';
      /** Headings the file has and the routine does not. */
      added: string[];
      /** Headings the routine has and the file does not. */
      removed: string[];
      /** The same headings, in another order. */
      moved: boolean;
    }
  | { kind: 'encoding'; expected: EncodingId; actual: EncodingId }
  | { kind: 'bom'; expected: boolean }
  | { kind: 'lineEndings'; expected: CsvStepsSaveSettings['lineEndings']; others: number };

const key = (heading: string): string => heading.trim();

/**
 * Headings as a routine compares them: without the whitespace around each,
 * and without the empty ones at the end, where a row longer than row 1 adds
 * columns that have no heading.
 */
export function routineHeadings(headings: readonly string[]): string[] {
  const keys = headings.map(key);
  let end = keys.length;
  while (end > 0 && keys[end - 1] === '') {
    end--;
  }
  return keys.slice(0, end);
}

/** True when `headings` are a routine's, in order, ignoring only the whitespace around each. */
export function matchesRoutine(steps: CsvSteps, headings: readonly string[]): boolean {
  if (!steps.match) {
    return false;
  }
  const wanted = routineHeadings(steps.match.headings);
  const have = routineHeadings(headings);
  return (
    wanted.length > 0 && wanted.length === have.length && wanted.every((heading, i) => heading === have[i])
  );
}

/**
 * The first of `routines` whose headings a file has, or null. `headingsFor`
 * gives the file's headings as a routine names them (row 1, or the first row
 * after the notes when it removes them). Only a routine with a match can be
 * offered for a file.
 */
export function routineFor(
  routines: readonly CsvSteps[],
  headingsFor: (steps: CsvSteps) => readonly string[],
): CsvSteps | null {
  return (
    routines.find((steps) => steps.match !== undefined && matchesRoutine(steps, headingsFor(steps))) ?? null
  );
}

/**
 * What differs between `file` and the routine `steps`: its headings against
 * the routine's `match`, and its encoding, BOM and line endings against the
 * routine's `save`. Empty when nothing differs or the routine holds neither.
 */
export function routineDifferences(steps: CsvSteps, file: RoutineFile): RoutineDifference[] {
  const differences: RoutineDifference[] = [];
  const wanted = steps.match?.headings;
  if (wanted && !matchesRoutine(steps, file.headings)) {
    const have = routineHeadings(file.headings);
    const want = routineHeadings(wanted);
    const added = [...new Set(have.filter((heading) => heading !== '' && !want.includes(heading)))];
    const removed = [...new Set(want.filter((heading) => heading !== '' && !have.includes(heading)))];
    differences.push({
      kind: 'headings',
      added,
      removed,
      moved: added.length === 0 && removed.length === 0,
    });
  }
  const save = steps.save;
  if (save) {
    if (save.encoding !== file.encoding) {
      differences.push({ kind: 'encoding', expected: save.encoding, actual: file.encoding });
    }
    if (save.bom !== (file.encoding === 'utf-8' && file.hasBom)) {
      differences.push({ kind: 'bom', expected: save.bom });
    }
    const { crlf, lf, cr } = file.lineEndings;
    const others = crlf + lf + cr - file.lineEndings[save.lineEndings];
    if (others > 0) {
      differences.push({ kind: 'lineEndings', expected: save.lineEndings, others });
    }
  }
  return differences;
}

/** The settings a file is saved with now: its encoding, BOM, and the line ending most of its records end with. */
export function saveSettingsOf(file: RoutineFile): CsvStepsSaveSettings {
  const { crlf, lf, cr } = file.lineEndings;
  const lineEndings = lf > crlf && lf >= cr ? 'lf' : cr > crlf && cr > lf ? 'cr' : 'crlf';
  return { encoding: file.encoding, bom: file.encoding === 'utf-8' && file.hasBom, lineEndings };
}

/** Save with Options' settings for a routine's `save`. */
export function saveOptionsFor(save: CsvStepsSaveSettings): SaveOptions {
  return { encoding: save.encoding, bom: save.bom ? 'add' : 'remove', lineEnding: save.lineEndings };
}
