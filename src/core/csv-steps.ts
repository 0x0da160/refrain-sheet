// SPDX-License-Identifier: MIT
/**
 * Saved steps for a CSV file (knowledge/formats/csv-steps.md): the Data >
 * Clean Up Values tools, Remove Duplicate Rows and Remove Notes Above Table,
 * run on one file, kept with their settings so the same steps can run again
 * on next month's file of the same shape.
 *
 * This module is the format only: the steps as data, the steps file read
 * and written as JSON, and the lookup from a step's columns to a file's
 * columns. Running them is the command layer's job, through the same
 * `bulkEdit` and `csvRows` paths the tools use one by one, so a save still
 * rewrites only the changed fields and the deleted rows.
 *
 * A steps file may come from someone else, so it is read as untrusted data:
 * anything unknown, malformed or over a limit refuses the whole file, never
 * a part of it, and every clean-up step must pass the same checks the tool's
 * own dialog applies (`makeCleaner`).
 */
import { makeCleaner, type CleanUpOptions } from './clean-up';
import type { CsvCheckSheet } from './csv-check';
import type { EncodingId } from './csv/encoding';
import { MAX_PATTERN_LENGTH } from './search';

/**
 * A column a step works on: by its heading in row 1 when the steps have a
 * header row, so a file whose columns moved still matches, or by its
 * position from 0 (column A).
 */
export type StepColumn = { heading: string } | { index: number };

/**
 * One step: a clean-up tool with its settings, or Remove Duplicate Rows, and
 * the columns it works on; or Remove Notes Above Table, which names no
 * columns and is only ever the first step (`src/core/csv/leading-notes.ts`).
 */
export type CsvStep =
  | (CleanUpOptions & { columns: StepColumn[] })
  | { tool: 'removeDuplicateRows'; columns: StepColumn[] }
  | { tool: 'removeLeadingNotes' };

/**
 * How a routine's file is saved after its steps, as Save with Options
 * saves it: the encoding, whether a UTF-8 file starts with a byte order
 * mark (never in another encoding), and the line endings.
 */
export interface CsvStepsSaveSettings {
  encoding: EncodingId;
  bom: boolean;
  lineEndings: 'crlf' | 'lf' | 'cr';
}

/**
 * Steps saved under a name. With any of `match`, `check` and `save` they
 * are a routine (steps file version 3, `src/core/csv-steps-file.ts`): the
 * shape of the file they are for, the check sheet it must pass after them,
 * and how it is saved.
 */
export interface CsvSteps {
  name: string;
  /**
   * Row 1 holds the headings: the clean-up tools leave it as it is,
   * Remove Duplicate Rows never compares or deletes it, and columns may be
   * named by it. After Remove Notes Above Table, row 1 is the first row
   * after the notes.
   */
  headerRow: boolean;
  steps: CsvStep[];
  /** Row 1's headings of a file of the routine's shape, in order (only with a header row). */
  match?: { headings: string[] };
  /** The check sheet the file is checked against after the steps; its name is the routine's. */
  check?: CsvCheckSheet;
  /** How the file is saved after the steps. */
  save?: CsvStepsSaveSettings;
}

/** The most steps one set holds. */
export const CSV_STEPS_MAX_STEPS = 50;
/** The most columns one step names. */
export const CSV_STEPS_MAX_COLUMNS = 256;
/** The longest name, in characters. */
export const CSV_STEPS_NAME_MAX = 100;
/** The longest heading a column is named by, in characters. */
const CSV_STEPS_HEADING_MAX = 1024;
/** The highest column position a step names (column 16,384, as in the largest spreadsheets). */
const MAX_COLUMN_INDEX = 16_383;

const CLEAN_UP_TOOLS = ['trim', 'width', 'case', 'lineBreaks', 'zeroPad', 'replace'] as const;
const WIDTH_CHANGES = ['keep', 'half', 'full'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when `record` has no key outside `allowed`. */
function onlyKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function oneOf<T extends string>(choices: readonly T[], value: unknown): value is T {
  return (choices as readonly unknown[]).includes(value);
}

/** A name with control characters dropped, spaces collapsed and the length capped; '' when nothing is left. */
export function cleanStepsName(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ');
  return [...cleaned.trim()].slice(0, CSV_STEPS_NAME_MAX).join('').trim();
}

/** How a heading is compared: only the whitespace before and after it is ignored. */
function headingKey(heading: string): string {
  return heading.trim();
}

/** The columns `step` works on: none for Remove Notes Above Table. */
export function stepColumns(step: CsvStep): readonly StepColumn[] {
  return step.tool === 'removeLeadingNotes' ? [] : step.columns;
}

/**
 * True when `steps` start with Remove Notes Above Table: their row 1, and the
 * headings their columns are named by, is then the first row after the
 * notes.
 */
export function removesLeadingNotes(steps: CsvSteps): boolean {
  return steps.steps[0]?.tool === 'removeLeadingNotes';
}

/** A key that is the same for two columns that name the same heading or the same position. */
export function stepColumnKey(column: StepColumn): string {
  return 'heading' in column ? `h:${headingKey(column.heading)}` : `i:${column.index}`;
}

/**
 * A column as a file names it (`{ "heading": … }` or `{ "index": … }`), or
 * null: a heading only when there is a header row, not empty and not too
 * long; a position within the largest spreadsheets. Check sheets
 * (`src/core/csv-check.ts`) name their columns the same way.
 */
export function readStepColumn(value: unknown, headerRow: boolean): StepColumn | null {
  if (!isRecord(value)) {
    return null;
  }
  if ('heading' in value) {
    const { heading } = value;
    if (
      !headerRow ||
      !onlyKeys(value, ['heading']) ||
      typeof heading !== 'string' ||
      headingKey(heading) === '' ||
      heading.length > CSV_STEPS_HEADING_MAX
    ) {
      return null;
    }
    return { heading };
  }
  const { index } = value;
  if (
    !onlyKeys(value, ['index']) ||
    typeof index !== 'number' ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > MAX_COLUMN_INDEX
  ) {
    return null;
  }
  return { index };
}

function readColumns(value: unknown, headerRow: boolean): StepColumn[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > CSV_STEPS_MAX_COLUMNS) {
    return null;
  }
  const columns: StepColumn[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const column = readStepColumn(item, headerRow);
    if (!column || seen.has(stepColumnKey(column))) {
      return null;
    }
    seen.add(stepColumnKey(column));
    columns.push(column);
  }
  return columns;
}

/** The clean-up settings of `value`, checked as the tool's dialog checks them, or null. */
function readCleanUpOptions(value: Record<string, unknown>): CleanUpOptions | null {
  let options: CleanUpOptions;
  switch (value.tool) {
    case 'trim':
      if (!onlyKeys(value, ['tool', 'columns'])) return null;
      options = { tool: 'trim' };
      break;
    case 'width': {
      const { alphanumeric, katakana } = value;
      if (
        !onlyKeys(value, ['tool', 'columns', 'alphanumeric', 'katakana']) ||
        !oneOf(WIDTH_CHANGES, alphanumeric) ||
        !oneOf(WIDTH_CHANGES, katakana)
      ) {
        return null;
      }
      options = { tool: 'width', alphanumeric, katakana };
      break;
    }
    case 'case': {
      const { to } = value;
      if (!onlyKeys(value, ['tool', 'columns', 'to']) || (to !== 'upper' && to !== 'lower')) return null;
      options = { tool: 'case', to };
      break;
    }
    case 'lineBreaks': {
      const { joinWith } = value;
      if (
        !onlyKeys(value, ['tool', 'columns', 'joinWith']) ||
        (joinWith !== 'space' && joinWith !== 'none')
      ) {
        return null;
      }
      options = { tool: 'lineBreaks', joinWith };
      break;
    }
    case 'zeroPad': {
      const { digits } = value;
      if (!onlyKeys(value, ['tool', 'columns', 'digits']) || typeof digits !== 'number') return null;
      options = { tool: 'zeroPad', digits };
      break;
    }
    case 'replace': {
      const { find, replacement, matchCase, regex } = value;
      if (
        !onlyKeys(value, ['tool', 'columns', 'find', 'replacement', 'matchCase', 'regex']) ||
        typeof find !== 'string' ||
        typeof replacement !== 'string' ||
        replacement.length > MAX_PATTERN_LENGTH ||
        typeof matchCase !== 'boolean' ||
        typeof regex !== 'boolean'
      ) {
        return null;
      }
      options = { tool: 'replace', find, replacement, matchCase, regex };
      break;
    }
    default:
      return null;
  }
  // The digit range, an empty or too long search, and a pattern that does not compile.
  return makeCleaner(options).ok ? options : null;
}

function readStep(value: unknown, headerRow: boolean, first: boolean): CsvStep | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value.tool === 'removeLeadingNotes') {
    // The notes are the rows above the table, so no other step can come before.
    return first && onlyKeys(value, ['tool']) ? { tool: 'removeLeadingNotes' } : null;
  }
  const columns = readColumns(value.columns, headerRow);
  if (!columns) {
    return null;
  }
  if (value.tool === 'removeDuplicateRows') {
    return onlyKeys(value, ['tool', 'columns']) ? { tool: 'removeDuplicateRows', columns } : null;
  }
  if (!oneOf(CLEAN_UP_TOOLS, value.tool)) {
    return null;
  }
  const options = readCleanUpOptions(value);
  return options ? { ...options, columns } : null;
}

/**
 * Steps done to a file, in the order they were done, as one set: its first
 * row, or why they cannot be one. Remove Notes Above Table must come first,
 * since it removes the rows above the table the other steps work on; the
 * other steps must all have been done with row 1 as headings, or all
 * without. Remove Notes Above Table does not use row 1, so it goes with
 * either.
 */
export function joinSteps(
  done: ReadonlyArray<{ step: CsvStep; headerRow: boolean }>,
): { headerRow: boolean } | { problem: 'none' | 'notesNotFirst' | 'mixedFirstRow' } {
  if (done.slice(1).some(({ step }) => step.tool === 'removeLeadingNotes')) {
    return { problem: 'notesNotFirst' };
  }
  const naming = done.filter(({ step }) => step.tool !== 'removeLeadingNotes');
  const headerRow = (naming[0] ?? done[0])?.headerRow;
  if (headerRow === undefined) {
    return { problem: 'none' };
  }
  return naming.some((item) => item.headerRow !== headerRow) ? { problem: 'mixedFirstRow' } : { headerRow };
}

/** Why steps could not be read: which step (from 0), or null when the problem is outside the steps. */
export interface CsvStepsProblem {
  step: number | null;
}

/**
 * Steps read from untrusted data (a steps file's contents, or steps kept on
 * this device), or the first problem found. Every key must be known and
 * every value valid: nothing is dropped or defaulted, so steps that run are
 * exactly the steps that were shown.
 */
export function readCsvSteps(value: unknown): { steps: CsvSteps } | { problem: CsvStepsProblem } {
  const outside = { problem: { step: null } };
  if (!isRecord(value) || typeof value.headerRow !== 'boolean' || !Array.isArray(value.steps)) {
    return outside;
  }
  const name = cleanStepsName(value.name);
  if (name === '' || value.steps.length === 0 || value.steps.length > CSV_STEPS_MAX_STEPS) {
    return outside;
  }
  const { headerRow } = value;
  const steps: CsvStep[] = [];
  for (const [index, item] of value.steps.entries()) {
    const step = readStep(item, headerRow, index === 0);
    if (!step) {
      return { problem: { step: index } };
    }
    steps.push(step);
  }
  return { steps: { name, headerRow, steps } };
}

// ---------------------------------------------------------------------------
// Columns: from a file to a step, and from a step to a file.

/**
 * The columns `indexes` (from 0) as a step names them. With `headings` (row
 * 1 of the file the step ran on), a column is named by its heading, unless
 * that heading is empty or another column has the same one: then, as
 * without headings, by its position.
 */
export function stepColumnsOf(indexes: readonly number[], headings: readonly string[] | null): StepColumn[] {
  const counts = new Map<string, number>();
  for (const heading of headings ?? []) {
    const key = headingKey(heading);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return indexes.map((index) => {
    const heading = headings?.[index];
    if (heading === undefined) {
      return { index };
    }
    const key = headingKey(heading);
    return key !== '' && counts.get(key) === 1 && heading.length <= CSV_STEPS_HEADING_MAX
      ? { heading }
      : { index };
  });
}

/** Where a column the steps name is in a file. */
export type ColumnLookup =
  | { key: string; column: StepColumn; status: 'found'; index: number }
  | { key: string; column: StepColumn; status: 'missing' }
  | { key: string; column: StepColumn; status: 'ambiguous'; candidates: number[] };

/**
 * Each column `steps` name, once, in the order they first appear, looked up
 * in a file whose headings are `headings` (one value per column; its length
 * is the file's column count): row 1, or the first row after the notes when
 * the steps start with Remove Notes Above Table. See {@link lookUpStepColumns}.
 */
export function lookUpColumns(steps: CsvSteps, headings: readonly string[]): ColumnLookup[] {
  return lookUpStepColumns(steps.steps.flatMap(stepColumns), headings);
}

/**
 * Each of `columns`, once, in the order they first appear, looked up in a
 * file whose headings are `headings` (one value per column; its length is
 * the file's column count). A heading is found when exactly one column has
 * it, ignoring only the whitespace before and after; no similar heading is
 * guessed. A position is found when the file has that column.
 */
export function lookUpStepColumns(
  columns: Iterable<StepColumn>,
  headings: readonly string[],
): ColumnLookup[] {
  const byHeading = new Map<string, number[]>();
  headings.forEach((heading, index) => {
    const key = headingKey(heading);
    const list = byHeading.get(key);
    if (list) {
      list.push(index);
    } else {
      byHeading.set(key, [index]);
    }
  });
  const lookups: ColumnLookup[] = [];
  const seen = new Set<string>();
  for (const column of columns) {
    const key = stepColumnKey(column);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if ('index' in column) {
      lookups.push(
        column.index < headings.length
          ? { key, column, status: 'found', index: column.index }
          : { key, column, status: 'missing' },
      );
      continue;
    }
    const found = byHeading.get(headingKey(column.heading)) ?? [];
    if (found.length === 1) {
      lookups.push({ key, column, status: 'found', index: found[0] });
    } else if (found.length === 0) {
      lookups.push({ key, column, status: 'missing' });
    } else {
      lookups.push({ key, column, status: 'ambiguous', candidates: found });
    }
  }
  return lookups;
}

/** A step with its columns as positions in one file. */
export type ResolvedCsvStep =
  | { kind: 'cleanUp'; options: CleanUpOptions; columns: number[] }
  | { kind: 'removeDuplicateRows'; columns: number[] }
  | { kind: 'removeLeadingNotes' };

/** The clean-up settings of a step, without its columns. */
export function optionsOf(step: CleanUpOptions & { columns: StepColumn[] }): CleanUpOptions {
  switch (step.tool) {
    case 'trim':
      return { tool: 'trim' };
    case 'width':
      return { tool: 'width', alphanumeric: step.alphanumeric, katakana: step.katakana };
    case 'case':
      return { tool: 'case', to: step.to };
    case 'lineBreaks':
      return { tool: 'lineBreaks', joinWith: step.joinWith };
    case 'zeroPad':
      return { tool: 'zeroPad', digits: step.digits };
    case 'replace':
      return {
        tool: 'replace',
        find: step.find,
        replacement: step.replacement,
        matchCase: step.matchCase,
        regex: step.regex,
      };
  }
}

/**
 * `steps` with every column at its position in one file: `columnAt` maps
 * each column's {@link stepColumnKey} to a position, from the lookup and the
 * user's own choices. Each step's columns come out ascending and once each.
 * Null while any column has no position, so nothing runs half matched.
 */
export function resolveCsvSteps(
  steps: CsvSteps,
  columnAt: ReadonlyMap<string, number>,
): ResolvedCsvStep[] | null {
  const resolved: ResolvedCsvStep[] = [];
  for (const step of steps.steps) {
    if (step.tool === 'removeLeadingNotes') {
      resolved.push({ kind: 'removeLeadingNotes' });
      continue;
    }
    const columns = new Set<number>();
    for (const column of step.columns) {
      const index = columnAt.get(stepColumnKey(column));
      if (index === undefined || !Number.isInteger(index) || index < 0) {
        return null;
      }
      columns.add(index);
    }
    const sorted = [...columns].sort((a, b) => a - b);
    resolved.push(
      step.tool === 'removeDuplicateRows'
        ? { kind: 'removeDuplicateRows', columns: sorted }
        : { kind: 'cleanUp', options: optionsOf(step), columns: sorted },
    );
  }
  return resolved;
}
