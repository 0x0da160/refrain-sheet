// SPDX-License-Identifier: MIT
/**
 * Saved steps for a CSV file (`src/core/csv/steps.ts`): the steps file is
 * read as untrusted data, so anything unknown, malformed or over a limit
 * refuses the whole file; and a step's columns are found in another file by
 * heading or by position, never by a guess.
 */
import { describe, expect, it } from 'vitest';
import {
  CSV_STEPS_FILE_MAX_BYTES,
  CSV_STEPS_FILE_TYPE,
  parseCsvStepsFile,
  serializeCsvSteps,
} from '../../../src/core/csv/steps-file';
import {
  CSV_STEPS_MAX_COLUMNS,
  CSV_STEPS_MAX_STEPS,
  CSV_STEPS_NAME_MAX,
  cleanStepsName,
  joinSteps,
  lookUpColumns,
  readCsvSteps,
  removesLeadingNotes,
  resolveCsvSteps,
  stepColumnKey,
  stepColumns,
  stepColumnsOf,
  type CsvStep,
  type CsvSteps,
} from '../../../src/core/csv/steps';
import { MAX_PATTERN_LENGTH } from '../../../src/core/search';

const monthly: CsvSteps = {
  name: '社員一覧の月次整形',
  headerRow: true,
  steps: [
    { tool: 'zeroPad', digits: 6, columns: [{ heading: '社員番号' }] },
    { tool: 'trim', columns: [{ heading: '氏名' }, { heading: '部署' }] },
    { tool: 'width', alphanumeric: 'half', katakana: 'full', columns: [{ heading: '氏名' }] },
    { tool: 'case', to: 'lower', columns: [{ heading: 'メール' }] },
    { tool: 'lineBreaks', joinWith: 'space', columns: [{ heading: '備考' }] },
    {
      tool: 'replace',
      find: '^株式会社\\s*',
      replacement: '',
      matchCase: true,
      regex: true,
      columns: [{ index: 5 }],
    },
    { tool: 'removeDuplicateRows', columns: [{ heading: '社員番号' }] },
  ],
};

/** A steps file's text with `steps` replaced, the rest as `monthly`. */
function fileWith(changes: Record<string, unknown>): string {
  const base = JSON.parse(serializeCsvSteps(monthly)) as Record<string, unknown>;
  return JSON.stringify({ ...base, ...changes });
}

/** A steps file whose only step is `step`. */
function fileWithStep(step: unknown, headerRow = true): string {
  return fileWith({ headerRow, steps: [step] });
}

function problemOf(text: string): unknown {
  const read = parseCsvStepsFile(text);
  return 'problem' in read ? read.problem : null;
}

describe('the steps file', () => {
  it('reads back exactly what it wrote, every tool included', () => {
    const text = serializeCsvSteps(monthly);
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toMatchObject({ type: CSV_STEPS_FILE_TYPE, version: 1 });
    expect(parseCsvStepsFile(text)).toEqual({ steps: monthly });
  });

  it('writes only the keys it knows, so an object with more still reads back', () => {
    const extra = {
      ...monthly,
      steps: [{ tool: 'trim', columns: [{ heading: '氏名', note: 'x' }], note: 'x' }],
    } as unknown as CsvSteps;
    const read = parseCsvStepsFile(serializeCsvSteps(extra));
    expect(read).toEqual({
      steps: { ...monthly, steps: [{ tool: 'trim', columns: [{ heading: '氏名' }] }] },
    });
  });

  it('accepts a byte order mark before the JSON', () => {
    expect(parseCsvStepsFile(`\uFEFF${serializeCsvSteps(monthly)}`)).toEqual({ steps: monthly });
  });

  it('turns away text that is not JSON, other JSON, and a newer version', () => {
    expect(problemOf('{')).toEqual({ kind: 'not-json' });
    expect(problemOf('[]')).toEqual({ kind: 'not-steps' });
    expect(problemOf(JSON.stringify({ type: 'refrain-sheet.markdown-theme', version: 1 }))).toEqual({
      kind: 'not-steps',
    });
    expect(problemOf(fileWith({ version: '1' }))).toEqual({ kind: 'not-steps' });
    expect(problemOf(fileWith({ version: 0 }))).toEqual({ kind: 'not-steps' });
    expect(problemOf(fileWith({ version: 1.5 }))).toEqual({ kind: 'not-steps' });
    expect(problemOf(fileWith({ version: 4 }))).toEqual({ kind: 'newer-version' });
  });

  it('refuses text over the size limit before parsing it', () => {
    const padding = ' '.repeat(CSV_STEPS_FILE_MAX_BYTES);
    expect(problemOf(`${serializeCsvSteps(monthly)}${padding}`)).toEqual({ kind: 'too-large' });
  });

  it('refuses an unknown key at the top, in a step, or in a column', () => {
    expect(problemOf(fileWith({ run: true }))).toEqual({ kind: 'invalid', step: null });
    expect(problemOf(fileWithStep({ tool: 'trim', columns: [{ index: 0 }], after: 'x' }))).toEqual({
      kind: 'invalid',
      step: 0,
    });
    expect(problemOf(fileWithStep({ tool: 'trim', columns: [{ index: 0, heading: 'a' }] }))).toEqual({
      kind: 'invalid',
      step: 0,
    });
    // JSON.parse makes "__proto__" an own key, so it is refused like any other.
    expect(problemOf('{"type":"refrain-sheet.csv-steps","version":1,"__proto__":{}}')).toEqual({
      kind: 'invalid',
      step: null,
    });
  });

  it('names the first step it could not read, and reads none of the others', () => {
    const steps = [
      { tool: 'trim', columns: [{ index: 0 }] },
      { tool: 'trim', columns: [{ index: 1 }] },
      { tool: 'runScript', columns: [{ index: 2 }] },
    ];
    expect(problemOf(fileWith({ steps }))).toEqual({ kind: 'invalid', step: 2 });
  });

  it('refuses a missing or empty name, no steps, and too many steps', () => {
    expect(problemOf(fileWith({ name: '' }))).toEqual({ kind: 'invalid', step: null });
    expect(problemOf(fileWith({ name: 7 }))).toEqual({ kind: 'invalid', step: null });
    expect(problemOf(fileWith({ steps: [] }))).toEqual({ kind: 'invalid', step: null });
    expect(problemOf(fileWith({ headerRow: 'yes' }))).toEqual({ kind: 'invalid', step: null });
    const many = Array.from({ length: CSV_STEPS_MAX_STEPS + 1 }, () => ({
      tool: 'trim',
      columns: [{ index: 0 }],
    }));
    expect(problemOf(fileWith({ steps: many }))).toEqual({ kind: 'invalid', step: null });
    expect(problemOf(fileWith({ steps: many.slice(1) }))).toBeNull();
  });
});

describe('the settings of each tool', () => {
  const invalid = (step: unknown, headerRow = true): void => {
    expect(problemOf(fileWithStep(step, headerRow))).toEqual({ kind: 'invalid', step: 0 });
  };
  const valid = (step: unknown, headerRow = true): void => {
    expect(problemOf(fileWithStep(step, headerRow))).toBeNull();
  };
  const columns = [{ index: 0 }];

  it('takes only the values each setting allows', () => {
    valid({ tool: 'width', alphanumeric: 'keep', katakana: 'half', columns });
    invalid({ tool: 'width', alphanumeric: 'wide', katakana: 'half', columns });
    invalid({ tool: 'width', alphanumeric: 'half', columns });
    invalid({ tool: 'case', to: 'title', columns });
    invalid({ tool: 'lineBreaks', joinWith: '\n', columns });
    invalid({ tool: 'trim', columns, digits: 3 });
  });

  it('checks zero padding and replacement as their dialogs do', () => {
    valid({ tool: 'zeroPad', digits: 30, columns });
    invalid({ tool: 'zeroPad', digits: 31, columns });
    invalid({ tool: 'zeroPad', digits: 0, columns });
    invalid({ tool: 'zeroPad', digits: 2.5, columns });
    invalid({ tool: 'zeroPad', digits: '6', columns });
    const replace = { tool: 'replace', find: 'a', replacement: 'b', matchCase: false, regex: false, columns };
    valid(replace);
    invalid({ ...replace, find: '' });
    invalid({ ...replace, find: 'x'.repeat(MAX_PATTERN_LENGTH + 1) });
    invalid({ ...replace, replacement: 'x'.repeat(MAX_PATTERN_LENGTH + 1) });
    invalid({ ...replace, regex: true, find: '(' });
    invalid({ ...replace, matchCase: 'no' });
  });

  it('needs one to the most columns, each named once, by a heading only when there is a header row', () => {
    invalid({ tool: 'trim', columns: [] });
    invalid({ tool: 'trim', columns: 'A' });
    invalid({ tool: 'trim' });
    invalid({ tool: 'trim', columns: [{ index: 0 }, { index: 0 }] });
    invalid({ tool: 'trim', columns: [{ heading: '氏名' }, { heading: ' 氏名 ' }] });
    invalid({ tool: 'trim', columns: [{ heading: '　' }] });
    invalid({ tool: 'trim', columns: [{ index: -1 }] });
    invalid({ tool: 'trim', columns: [{ index: 1.5 }] });
    invalid({ tool: 'trim', columns: [{ index: 16_384 }] });
    valid({ tool: 'trim', columns: [{ index: 16_383 }] });
    invalid({ tool: 'trim', columns: [{ heading: '氏名' }] }, false);
    valid({ tool: 'trim', columns: [{ index: 3 }] }, false);
    const most = Array.from({ length: CSV_STEPS_MAX_COLUMNS }, (_, index) => ({ index }));
    valid({ tool: 'removeDuplicateRows', columns: most });
    invalid({ tool: 'removeDuplicateRows', columns: [...most, { index: CSV_STEPS_MAX_COLUMNS }] });
  });
});

describe('names', () => {
  it('drops control characters, collapses spaces and caps the length', () => {
    expect(cleanStepsName('  月次\n\t整形  ')).toBe('月次 整形');
    expect(cleanStepsName('あ'.repeat(CSV_STEPS_NAME_MAX + 5))).toBe('あ'.repeat(CSV_STEPS_NAME_MAX));
    expect(cleanStepsName(null)).toBe('');
  });

  it('reads steps kept on this device with the same checks', () => {
    expect(
      readCsvSteps({
        name: '  月次  ',
        headerRow: false,
        steps: [{ tool: 'trim', columns: [{ index: 0 }] }],
      }),
    ).toEqual({
      steps: { name: '月次', headerRow: false, steps: [{ tool: 'trim', columns: [{ index: 0 }] }] },
    });
    expect(readCsvSteps('steps')).toEqual({ problem: { step: null } });
  });
});

describe('columns', () => {
  it('names a column by its heading unless the heading is empty or repeated', () => {
    const headings = ['社員番号', '氏名', '', 'メモ', 'メモ ', '部署'];
    expect(stepColumnsOf([0, 1, 2, 3, 4, 5, 9], headings)).toEqual([
      { heading: '社員番号' },
      { heading: '氏名' },
      { index: 2 },
      { index: 3 },
      { index: 4 },
      { heading: '部署' },
      { index: 9 },
    ]);
    expect(stepColumnsOf([0, 1], null)).toEqual([{ index: 0 }, { index: 1 }]);
  });

  it('finds each named column once, by heading wherever it moved, or by position', () => {
    const lookups = lookUpColumns(monthly, ['氏名', ' 社員番号 ', '部署', 'メール', '備考', '会社']);
    expect(lookups.map((l) => [l.key, l.status, 'index' in l ? l.index : null])).toEqual([
      ['h:社員番号', 'found', 1],
      ['h:氏名', 'found', 0],
      ['h:部署', 'found', 2],
      ['h:メール', 'found', 3],
      ['h:備考', 'found', 4],
      ['i:5', 'found', 5],
    ]);
  });

  it('never guesses: a missing heading, a repeated one, or a column the file has not', () => {
    const lookups = lookUpColumns(monthly, ['社員番号', '氏名', '氏名', 'Mail', '備考']);
    const status = Object.fromEntries(lookups.map((l) => [l.key, l]));
    expect(status['h:社員番号']).toMatchObject({ status: 'found', index: 0 });
    expect(status['h:氏名']).toMatchObject({ status: 'ambiguous', candidates: [1, 2] });
    expect(status['h:部署']).toMatchObject({ status: 'missing' });
    expect(status['h:メール']).toMatchObject({ status: 'missing' });
    expect(status['i:5']).toMatchObject({ status: 'missing' });
  });

  it('resolves steps only when every column has a position, each step ascending and once each', () => {
    const steps: CsvSteps = {
      name: 'x',
      headerRow: true,
      steps: [
        { tool: 'trim', columns: [{ heading: 'B' }, { heading: 'A' }] },
        { tool: 'removeDuplicateRows', columns: [{ heading: 'A' }, { index: 0 }] },
      ],
    };
    const at = new Map([
      [stepColumnKey({ heading: 'A' }), 0],
      [stepColumnKey({ heading: 'B' }), 3],
    ]);
    expect(resolveCsvSteps(steps, at)).toBeNull();
    at.set(stepColumnKey({ index: 0 }), 0);
    expect(resolveCsvSteps(steps, at)).toEqual([
      { kind: 'cleanUp', options: { tool: 'trim' }, columns: [0, 3] },
      { kind: 'removeDuplicateRows', columns: [0] },
    ]);
  });

  it('keeps every clean-up setting and none of the columns in the options', () => {
    const lookups = lookUpColumns(monthly, ['社員番号', '氏名', '部署', 'メール', '備考', '会社']);
    const at = new Map(lookups.flatMap((l) => (l.status === 'found' ? [[l.key, l.index] as const] : [])));
    const resolved = resolveCsvSteps(monthly, at);
    expect(resolved?.map((step) => (step.kind === 'cleanUp' ? step.options : step.kind))).toEqual([
      { tool: 'zeroPad', digits: 6 },
      { tool: 'trim' },
      { tool: 'width', alphanumeric: 'half', katakana: 'full' },
      { tool: 'case', to: 'lower' },
      { tool: 'lineBreaks', joinWith: 'space' },
      { tool: 'replace', find: '^株式会社\\s*', replacement: '', matchCase: true, regex: true },
      'removeDuplicateRows',
    ]);
  });
});

describe('Remove Notes Above Table', () => {
  const notes: CsvStep = { tool: 'removeLeadingNotes' };
  const report: CsvSteps = {
    name: 'GA4 monthly',
    headerRow: true,
    steps: [notes, { tool: 'trim', columns: [{ heading: 'Event name' }] }],
  };

  it('is written as a step with no columns, in a version 2 file, and reads back', () => {
    const text = serializeCsvSteps(report);
    const file = JSON.parse(text) as { version: number; steps: unknown[] };
    expect(file.version).toBe(2);
    expect(file.steps[0]).toEqual({ tool: 'removeLeadingNotes' });
    expect(parseCsvStepsFile(text)).toEqual({ steps: report });
    // Steps without it stay version 1, so an app that knows only version 1 still reads them.
    expect(JSON.parse(serializeCsvSteps(monthly))).toMatchObject({ version: 1 });
    expect(parseCsvStepsFile(fileWith({ version: 2 }))).toEqual({ steps: monthly });
  });

  it('is refused anywhere but first, with any other key, and in a version 1 file', () => {
    const trim = { tool: 'trim', columns: [{ index: 0 }] };
    expect(problemOf(fileWith({ version: 2, steps: [trim, notes] }))).toEqual({ kind: 'invalid', step: 1 });
    expect(problemOf(fileWith({ version: 2, steps: [notes, notes] }))).toEqual({ kind: 'invalid', step: 1 });
    expect(
      problemOf(fileWith({ version: 2, steps: [{ tool: 'removeLeadingNotes', columns: [{ index: 0 }] }] })),
    ).toEqual({ kind: 'invalid', step: 0 });
    expect(problemOf(fileWith({ version: 1, steps: [notes, trim] }))).toEqual({ kind: 'invalid', step: 0 });
    expect(problemOf(fileWith({ version: 2, headerRow: false, steps: [notes] }))).toBeNull();
  });

  it('names no columns, and resolves to a step that names none', () => {
    expect(stepColumns(notes)).toEqual([]);
    expect(removesLeadingNotes(report)).toBe(true);
    expect(removesLeadingNotes(monthly)).toBe(false);
    const lookups = lookUpColumns(report, ['Event name', 'Event count']);
    expect(lookups.map((l) => [l.key, l.status])).toEqual([['h:Event name', 'found']]);
    expect(resolveCsvSteps(report, new Map([['h:Event name', 0]]))).toEqual([
      { kind: 'removeLeadingNotes' },
      { kind: 'cleanUp', options: { tool: 'trim' }, columns: [0] },
    ]);
  });

  it('joins with steps done either way with row 1, but only as the first step', () => {
    const trim = (headerRow: boolean) => ({
      step: { tool: 'trim', columns: [{ index: 0 }] } as CsvStep,
      headerRow,
    });
    const removed = { step: notes, headerRow: true };
    expect(joinSteps([removed, trim(false)])).toEqual({ headerRow: false });
    expect(joinSteps([removed, trim(true)])).toEqual({ headerRow: true });
    expect(joinSteps([removed])).toEqual({ headerRow: true });
    expect(joinSteps([trim(true), removed])).toEqual({ problem: 'notesNotFirst' });
    expect(joinSteps([removed, trim(true), trim(false)])).toEqual({ problem: 'mixedFirstRow' });
    expect(joinSteps([])).toEqual({ problem: 'none' });
  });
});
