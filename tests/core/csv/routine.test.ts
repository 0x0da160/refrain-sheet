// SPDX-License-Identifier: MIT
/**
 * Routines (knowledge/formats/csv-check-sheets.md, decision 9): saved steps
 * that also hold the headings of the file they are for, a check sheet and
 * save settings. The steps file holds them as version 3, read as untrusted
 * data like the rest of it; a routine is offered for a file whose headings
 * it holds, says what differs from last time, and runs on a file's bytes
 * away from any open tab (`src/core/csv/routine-run.ts`).
 */
import { describe, expect, it } from 'vitest';
import type { CsvCheckSheet } from '../../../src/core/csv/check';
import {
  matchesRoutine,
  routineDifferences,
  routineFor,
  routineHeadings,
  saveOptionsFor,
  saveSettingsOf,
  type RoutineFile,
} from '../../../src/core/csv/routine';
import type { CsvSteps } from '../../../src/core/csv/steps';
import { isRoutine, parseCsvStepsFile, serializeCsvSteps } from '../../../src/core/csv/steps-file';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { runStepsOnBytes } from '../../../src/core/csv/routine-run';
import { enc, utf8 } from '../../support/helpers';

await initCsvEngine();

const shiftJis = (bytes: Uint8Array): string => new TextDecoder('shift_jis').decode(bytes);

const check: CsvCheckSheet = {
  name: 'ignored',
  headerRow: true,
  file: { lineEndings: 'crlf' },
  key: [{ heading: 'ID' }],
  columns: [{ column: { heading: '氏名' }, required: true, unique: false, maxChars: 4 }],
};

const routine: CsvSteps = {
  name: '会員の月次取り込み',
  headerRow: true,
  steps: [
    { tool: 'trim', columns: [{ heading: '氏名' }] },
    { tool: 'zeroPad', digits: 4, columns: [{ heading: 'ID' }] },
  ],
  match: { headings: ['ID', '氏名', 'メール'] },
  check: { ...check, name: '会員の月次取り込み' },
  save: { encoding: 'shift_jis', bom: false, lineEndings: 'crlf' },
};

function fileText(changes: Record<string, unknown>, base: CsvSteps = routine): string {
  const data = JSON.parse(serializeCsvSteps(base)) as Record<string, unknown>;
  return JSON.stringify({ ...data, ...changes });
}

function problemOf(text: string): unknown {
  const read = parseCsvStepsFile(text);
  return 'problem' in read ? read.problem : null;
}

describe('the steps file, version 3', () => {
  it('writes a routine as version 3 and reads every part back', () => {
    const text = serializeCsvSteps(routine);
    const data = JSON.parse(text) as Record<string, unknown>;
    expect(data.version).toBe(3);
    expect(Object.keys(data)).toEqual([
      'type',
      'version',
      'name',
      'headerRow',
      'match',
      'steps',
      'check',
      'save',
    ]);
    // The check sheet's rules only: its name and header row are the routine's.
    expect(Object.keys(data.check as object)).toEqual(['file', 'key', 'columns']);
    expect(parseCsvStepsFile(text)).toEqual({ steps: routine });
  });

  it('keeps steps without routine parts at the oldest version that holds them', () => {
    const plain: CsvSteps = { name: 'x', headerRow: true, steps: routine.steps };
    expect(JSON.parse(serializeCsvSteps(plain)).version).toBe(1);
    expect(JSON.parse(serializeCsvSteps(plain))).not.toHaveProperty('match');
    expect(isRoutine(plain)).toBe(false);
    expect(isRoutine({ ...plain, save: routine.save })).toBe(true);
    expect(JSON.parse(serializeCsvSteps({ ...plain, save: routine.save })).version).toBe(3);
  });

  it('reads each routine part on its own', () => {
    const plain: CsvSteps = { name: 'x', headerRow: true, steps: routine.steps };
    for (const part of [{ match: routine.match }, { check: routine.check }, { save: routine.save }]) {
      const steps = { ...plain, ...part } as CsvSteps;
      const read = parseCsvStepsFile(serializeCsvSteps(steps));
      expect('steps' in read && read.steps).toEqual(
        'check' in part ? { ...steps, check: { ...check, name: 'x' } } : steps,
      );
    }
  });

  it('refuses routine parts in an older version', () => {
    expect(problemOf(fileText({ version: 2 }))).toEqual({ kind: 'invalid', step: null });
    expect(problemOf(fileText({ version: 4 }))).toEqual({ kind: 'newer-version' });
  });

  it('refuses a malformed match', () => {
    const bad = [
      { headings: [] },
      { headings: ['ID', 3] },
      { headings: ['x'.repeat(1025)] },
      { headings: Array.from({ length: 257 }, (_, i) => `c${i}`) },
      { headings: ['ID'], extra: true },
      ['ID'],
    ];
    for (const match of bad) {
      expect(problemOf(fileText({ match }))).toEqual({ kind: 'invalid', step: null });
    }
    // Headings name row 1, so a routine without a header row has none.
    expect(problemOf(fileText({ headerRow: false, steps: [], check: undefined }))).toEqual({
      kind: 'invalid',
      step: null,
    });
  });

  it('refuses a check sheet whose rules do not pass the check sheet reader', () => {
    expect(problemOf(fileText({ check: { file: {}, columns: [], name: 'x' } }))).toEqual({
      kind: 'invalid',
      step: null,
    });
    expect(problemOf(fileText({ check: { file: { encoding: 'utf-16' }, columns: [] } }))).toEqual({
      kind: 'invalid',
      step: null,
    });
  });

  it('refuses unknown save settings, and a BOM outside UTF-8', () => {
    const bad = [
      { encoding: 'utf-16', bom: false, lineEndings: 'crlf' },
      { encoding: 'utf-8', bom: 'yes', lineEndings: 'crlf' },
      { encoding: 'utf-8', bom: false, lineEndings: 'nel' },
      { encoding: 'shift_jis', bom: true, lineEndings: 'crlf' },
      { encoding: 'utf-8', bom: false, lineEndings: 'lf', delimiter: 'tab' },
      { encoding: 'utf-8', bom: false },
    ];
    for (const save of bad) {
      expect(problemOf(fileText({ save }))).toEqual({ kind: 'invalid', step: null });
    }
  });
});

const file = (changes: Partial<RoutineFile> = {}): RoutineFile => ({
  headings: ['ID', '氏名', 'メール'],
  encoding: 'shift_jis',
  hasBom: false,
  lineEndings: { crlf: 10, lf: 0, cr: 0 },
  ...changes,
});

describe('matching a file with a routine', () => {
  it('matches its headings in order, ignoring only the whitespace around each', () => {
    expect(matchesRoutine(routine, [' ID', '氏名 ', 'メール'])).toBe(true);
    expect(matchesRoutine(routine, ['ID', 'メール', '氏名'])).toBe(false);
    expect(matchesRoutine(routine, ['ID', '氏名'])).toBe(false);
    expect(matchesRoutine(routine, ['id', '氏名', 'メール'])).toBe(false);
    // A row longer than row 1 adds columns without a heading.
    expect(matchesRoutine(routine, ['ID', '氏名', 'メール', '', ' '])).toBe(true);
    expect(routineHeadings([' a', '', 'b ', '', ''])).toEqual(['a', '', 'b']);
    expect(matchesRoutine({ ...routine, match: undefined }, ['ID', '氏名', 'メール'])).toBe(false);
  });

  it('offers the first routine with the headings', () => {
    const other: CsvSteps = { ...routine, name: 'other', match: { headings: ['a'] } };
    const second: CsvSteps = { ...routine, name: 'second' };
    const headings = (): string[] => ['ID', '氏名', 'メール'];
    expect(routineFor([other, routine, second], headings)).toBe(routine);
    expect(routineFor([other, { ...routine, match: undefined }], headings)).toBeNull();
  });

  it('finds nothing to say about a file like last time', () => {
    expect(routineDifferences(routine, file())).toEqual([]);
    expect(routineDifferences({ name: 'x', headerRow: true, steps: [] }, file({ headings: [] }))).toEqual([]);
  });

  it('says which headings were added, removed or moved', () => {
    expect(routineDifferences(routine, file({ headings: ['ID', '氏名', '電話', ''] }))).toEqual([
      { kind: 'headings', added: ['電話'], removed: ['メール'], moved: false },
    ]);
    expect(routineDifferences(routine, file({ headings: ['氏名', 'ID', 'メール'] }))).toEqual([
      { kind: 'headings', added: [], removed: [], moved: true },
    ]);
  });

  it('says how the encoding, BOM and line endings differ from the save settings', () => {
    expect(
      routineDifferences(
        routine,
        file({ encoding: 'utf-8', hasBom: true, lineEndings: { crlf: 2, lf: 7, cr: 1 } }),
      ),
    ).toEqual([
      { kind: 'encoding', expected: 'shift_jis', actual: 'utf-8' },
      { kind: 'bom', expected: false },
      { kind: 'lineEndings', expected: 'crlf', others: 8 },
    ]);
  });

  it('takes the save settings from a file, with the line ending most records end with', () => {
    expect(saveSettingsOf(file())).toEqual({ encoding: 'shift_jis', bom: false, lineEndings: 'crlf' });
    expect(
      saveSettingsOf(file({ encoding: 'utf-8', hasBom: true, lineEndings: { crlf: 1, lf: 3, cr: 0 } })),
    ).toEqual({
      encoding: 'utf-8',
      bom: true,
      lineEndings: 'lf',
    });
    expect(saveSettingsOf(file({ lineEndings: { crlf: 0, lf: 1, cr: 2 } })).lineEndings).toBe('cr');
    expect(saveSettingsOf(file({ lineEndings: { crlf: 0, lf: 0, cr: 0 } })).lineEndings).toBe('crlf');
    expect(saveOptionsFor({ encoding: 'utf-8', bom: true, lineEndings: 'lf' })).toEqual({
      encoding: 'utf-8',
      bom: 'add',
      lineEnding: 'lf',
    });
    expect(saveOptionsFor(routine.save!)).toEqual({
      encoding: 'shift_jis',
      bom: 'remove',
      lineEnding: 'crlf',
    });
  });
});

describe('running steps on the bytes of a file', () => {
  const input = utf8('ID,氏名,メール\n7, 山田 ,a@example.com\n12,佐藤花子さん,b@example.com\n');

  it('runs the steps, checks the result as written, and writes it in the save settings', async () => {
    const result = await runStepsOnBytes(input, routine);
    expect(result.problem).toBeNull();
    expect(result.counts).toEqual([1, 2]);
    expect(result.differences).toEqual([
      { kind: 'encoding', expected: 'shift_jis', actual: 'utf-8' },
      { kind: 'lineEndings', expected: 'crlf', others: 3 },
    ]);
    expect(shiftJis(result.output!)).toBe(
      'ID,氏名,メール\r\n0007,山田,a@example.com\r\n0012,佐藤花子さん,b@example.com\r\n',
    );
    // The written file has CRLF, so only the name over 4 characters fails.
    expect(result.check).toEqual({ rules: 1, cells: 1 });
    expect(input).toEqual(utf8('ID,氏名,メール\n7, 山田 ,a@example.com\n12,佐藤花子さん,b@example.com\n'));
  });

  it('keeps the file as it was read without save settings, changing only the edited fields', async () => {
    const steps: CsvSteps = { name: 'x', headerRow: true, steps: routine.steps };
    const result = await runStepsOnBytes(input, steps);
    expect(new TextDecoder().decode(result.output!)).toBe(
      'ID,氏名,メール\n0007,山田,a@example.com\n0012,佐藤花子さん,b@example.com\n',
    );
    expect(result.check).toBeNull();
    expect(result.differences).toEqual([]);
  });

  it('deletes rows as a run on an open file does', async () => {
    const steps: CsvSteps = {
      name: 'x',
      headerRow: true,
      steps: [{ tool: 'removeDuplicateRows', columns: [{ heading: 'ID' }] }],
    };
    const result = await runStepsOnBytes(utf8('ID,v\r\n1,a\r\n1,b\r\n2,c\r\n'), steps);
    expect(result.counts).toEqual([1]);
    expect(new TextDecoder().decode(result.output!)).toBe('ID,v\r\n1,a\r\n2,c\r\n');
  });

  it('runs nothing when a column is missing, saying which', async () => {
    const result = await runStepsOnBytes(utf8('ID,名前\n1,x\n'), routine);
    expect(result.problem).toEqual({ kind: 'columns', columns: [{ heading: '氏名' }] });
    expect(result.output).toBeNull();
    expect(result.counts).toEqual([]);
    expect(result.differences[0]).toMatchObject({ kind: 'headings', added: ['名前'] });
  });

  it('runs nothing on a file with problems opening would show first', async () => {
    const result = await runStepsOnBytes(utf8('ID,氏名,メール\n1,"x,y\n'), routine);
    expect(result.problem).toMatchObject({ kind: 'problems' });
    expect(result.output).toBeNull();
  });

  it('writes nothing when a cell cannot be held in the save encoding', async () => {
    const result = await runStepsOnBytes(utf8('ID,氏名,メール\n1,😀,x\n'), routine);
    expect(result.problem).toEqual({ kind: 'unrepresentable', cells: 1 });
    expect(result.output).toBeNull();
    expect(result.counts).toEqual([0, 1]);
    expect(result.check).not.toBeNull();
  });

  it('says so when a pattern takes too long to match a value', async () => {
    const pattern = '(a+)+\\1?b';
    const text = utf8(`v\n${'a'.repeat(3000)}\n`);
    const column = { heading: 'v' };
    const replacing: CsvSteps = {
      name: 'x',
      headerRow: true,
      steps: [
        { tool: 'trim', columns: [column] },
        { tool: 'replace', find: pattern, replacement: '', matchCase: true, regex: true, columns: [column] },
      ],
    };
    const stopped = await runStepsOnBytes(text, replacing);
    expect(stopped.problem).toEqual({ kind: 'tooSlow', step: 1 });
    expect(stopped.output).toBeNull();
    // A rule that could not be tested has not been met.
    const checking: CsvSteps = {
      name: 'x',
      headerRow: true,
      steps: [{ tool: 'trim', columns: [column] }],
      check: {
        name: 'x',
        headerRow: true,
        file: {},
        columns: [{ column, required: false, unique: false, regex: pattern }],
      },
    };
    expect((await runStepsOnBytes(text, checking)).check).toEqual({ rules: 1, cells: 0 });
  });

  it('reads a Shift_JIS file as opening it would', async () => {
    const result = await runStepsOnBytes(enc('ID,氏名,メール\r\n3,鈴木,c\r\n', 'shift_jis'), routine);
    expect(result.differences).toEqual([]);
    expect(shiftJis(result.output!)).toBe('ID,氏名,メール\r\n0003,鈴木,c\r\n');
    expect(result.check).toEqual({ rules: 0, cells: 0 });
  });
});
