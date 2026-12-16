// SPDX-License-Identifier: MIT
/**
 * The steps file (docs/proposals/csv-steps.md and, for routines,
 * docs/proposals/csv-check-sheets.md): saved steps as JSON text, written by
 * Save as Steps and read back by Run Steps and from this device.
 *
 * Versions: 1 holds the steps; 2 adds Remove Notes Above Table; 3 makes the
 * steps a routine, with three optional keys: `match` (row 1's headings of a
 * file of the routine's shape), `check` (the rules of a check sheet,
 * `src/core/csv-check.ts`) and `save` (how the file is saved). A file is
 * written as the oldest version that holds what it has, so steps without
 * any of these stay version 1 or 2, and an older app says a newer file is
 * from a newer version instead of calling it broken.
 *
 * A steps file may come from someone else, so it is untrusted data: anything
 * unknown, malformed or over a limit refuses the whole file.
 */
import { CHECK_RULES_KEYS, checkRulesForFile, readCsvCheckSheet, type CsvCheckSheet } from './csv-check';
import {
  CSV_STEPS_MAX_COLUMNS,
  cleanStepsName,
  optionsOf,
  readCsvSteps,
  removesLeadingNotes,
  type CsvStep,
  type CsvSteps,
  type CsvStepsSaveSettings,
} from './csv-steps';
import type { EncodingId } from './csv/encoding';

/** What a steps file's `type` says, so any other JSON file is turned away. */
export const CSV_STEPS_FILE_TYPE = 'refrain-sheet.csv-steps';
/** The file format's newest version. A file from a newer version is refused, not read in part. */
const CSV_STEPS_FILE_VERSION = 3;
/** The longest steps file read, in characters (the UI also checks the file's size in bytes): room for a routine's check sheet and headings. */
export const CSV_STEPS_FILE_MAX_BYTES = 256 * 1024;
/** The longest heading a routine's `match` holds, in characters. */
const MATCH_HEADING_MAX = 1024;

const ENCODINGS: readonly EncodingId[] = ['utf-8', 'shift_jis', 'euc-jp'];
const LINE_ENDINGS: ReadonlyArray<CsvStepsSaveSettings['lineEndings']> = ['crlf', 'lf', 'cr'];
const BASE_KEYS = ['type', 'version', 'name', 'headerRow', 'steps'];
const ROUTINE_KEYS = ['match', 'check', 'save'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

/** True when `steps` are a routine: they hold a match, a check sheet or save settings. */
export function isRoutine(steps: CsvSteps): boolean {
  return steps.match !== undefined || steps.check !== undefined || steps.save !== undefined;
}

/** A step as a steps file holds it: its known keys only, the tool first and the columns last. */
function stepForFile(step: CsvStep): Record<string, unknown> {
  if (step.tool === 'removeLeadingNotes') {
    return { tool: 'removeLeadingNotes' };
  }
  const columns = step.columns.map((column) =>
    'heading' in column ? { heading: column.heading } : { index: column.index },
  );
  return step.tool === 'removeDuplicateRows'
    ? { tool: 'removeDuplicateRows', columns }
    : { ...optionsOf(step), columns };
}

/** The oldest file version that holds `steps` (see {@link CSV_STEPS_FILE_VERSION}). */
function fileVersionFor(steps: CsvSteps): number {
  return isRoutine(steps) ? 3 : removesLeadingNotes(steps) ? 2 : 1;
}

/** Steps as the text of a steps file: pretty-printed JSON, with a final newline. */
export function serializeCsvSteps(steps: CsvSteps): string {
  const file = {
    type: CSV_STEPS_FILE_TYPE,
    version: fileVersionFor(steps),
    name: cleanStepsName(steps.name),
    headerRow: steps.headerRow,
    match: steps.match && { headings: [...steps.match.headings] },
    steps: steps.steps.map(stepForFile),
    check: steps.check && checkRulesForFile(steps.check),
    save: steps.save && {
      encoding: steps.save.encoding,
      bom: steps.save.bom,
      lineEndings: steps.save.lineEndings,
    },
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Why a steps file could not be read. */
export type CsvStepsFileProblem =
  | { kind: 'too-large' }
  | { kind: 'not-json' }
  | { kind: 'not-steps' }
  | { kind: 'newer-version' }
  | { kind: 'invalid'; step: number | null };

/** A routine's headings, or null: only with a header row, at least one, each within its limit. */
function readMatch(value: unknown, headerRow: boolean): CsvSteps['match'] | null {
  if (!headerRow || !isRecord(value) || !onlyKeys(value, ['headings'])) {
    return null;
  }
  const { headings } = value;
  if (
    !Array.isArray(headings) ||
    headings.length === 0 ||
    headings.length > CSV_STEPS_MAX_COLUMNS ||
    !headings.every((heading) => typeof heading === 'string' && heading.length <= MATCH_HEADING_MAX)
  ) {
    return null;
  }
  return { headings: [...(headings as string[])] };
}

/** A routine's check sheet, named as the routine, or null when its rules do not pass the check sheet reader. */
function readCheck(value: unknown, name: string, headerRow: boolean): CsvCheckSheet | null {
  if (!isRecord(value) || !onlyKeys(value, CHECK_RULES_KEYS)) {
    return null;
  }
  const read = readCsvCheckSheet({ ...value, name, headerRow });
  return 'sheet' in read ? read.sheet : null;
}

/** A routine's save settings, or null: a known encoding and line ending, and a BOM only in UTF-8. */
function readSave(value: unknown): CsvStepsSaveSettings | null {
  if (!isRecord(value) || !onlyKeys(value, ['encoding', 'bom', 'lineEndings'])) {
    return null;
  }
  const { encoding, bom, lineEndings } = value;
  const known = ENCODINGS.find((id) => id === encoding);
  const ending = LINE_ENDINGS.find((id) => id === lineEndings);
  if (!known || !ending || typeof bom !== 'boolean' || (bom && known !== 'utf-8')) {
    return null;
  }
  return { encoding: known, bom, lineEndings: ending };
}

/** The routine parts of a version 3 file, or null when one of them does not pass. */
function readRoutine(data: Record<string, unknown>, steps: CsvSteps): CsvSteps | null {
  const routine: CsvSteps = { ...steps };
  if (data.match !== undefined) {
    const match = readMatch(data.match, steps.headerRow);
    if (!match) return null;
    routine.match = match;
  }
  if (data.check !== undefined) {
    const check = readCheck(data.check, steps.name, steps.headerRow);
    if (!check) return null;
    routine.check = check;
  }
  if (data.save !== undefined) {
    const save = readSave(data.save);
    if (!save) return null;
    routine.save = save;
  }
  return routine;
}

/**
 * Read a steps file's text: the steps, or why it is not a steps file this
 * version can read. A file must be a JSON object whose `type` is
 * {@link CSV_STEPS_FILE_TYPE} and whose `version` is one this reader knows;
 * then all of it must pass `readCsvSteps` (and, for a routine, the routine
 * readers), and hold only what its version has.
 */
export function parseCsvStepsFile(text: string): { steps: CsvSteps } | { problem: CsvStepsFileProblem } {
  if (text.length > CSV_STEPS_FILE_MAX_BYTES) {
    return { problem: { kind: 'too-large' } };
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { problem: { kind: 'not-json' } };
  }
  if (!isRecord(data) || data.type !== CSV_STEPS_FILE_TYPE || typeof data.version !== 'number') {
    return { problem: { kind: 'not-steps' } };
  }
  const version = data.version;
  if (!Number.isInteger(version) || version < 1 || version > CSV_STEPS_FILE_VERSION) {
    return {
      problem: version > CSV_STEPS_FILE_VERSION ? { kind: 'newer-version' } : { kind: 'not-steps' },
    };
  }
  if (!onlyKeys(data, version >= 3 ? [...BASE_KEYS, ...ROUTINE_KEYS] : BASE_KEYS)) {
    return { problem: { kind: 'invalid', step: null } };
  }
  const read = readCsvSteps({ name: data.name, headerRow: data.headerRow, steps: data.steps });
  if ('problem' in read) {
    return { problem: { kind: 'invalid', step: read.problem.step } };
  }
  if (removesLeadingNotes(read.steps) && version < 2) {
    return { problem: { kind: 'invalid', step: 0 } }; // a step this version of the file cannot hold
  }
  const routine = readRoutine(data, read.steps);
  return routine ? { steps: routine } : { problem: { kind: 'invalid', step: null } };
}
