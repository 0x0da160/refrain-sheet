// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The dialogs of the commands that change the table of a CSV file as a whole
 * or make other files of it: Split Column, Add Columns from Another CSV,
 * Split CSV File and Join CSV Files. What each asks its command to count,
 * says of the count, and resolves with.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import type {
  AddColumnsDialogInput,
  FileJoinDialogInput,
  FileSplitDialogInput,
  FileSplitOutline,
  SplitColumnDialogInput,
} from '../../../../src/app/ports/ui-port';
import type { LookupOptions, LookupOutline } from '../../../../src/core/csv/column-lookup';
import type { JoinFileOutline } from '../../../../src/core/csv/join-files';
import type { SplitOptions, SplitOutline } from '../../../../src/core/csv/split-column';
import type { FileSplit } from '../../../../src/core/csv/split-file';
import { Dialogs } from '../../../../src/ui/dialogs';
import { shimDialogElement } from '../../../support/dialog-shim';

const COLUMNS = [
  { letter: 'A', heading: 'id' },
  { letter: 'B', heading: 'name' },
  { letter: 'C', heading: '<b>x</b>' },
];

function openDialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  return dialogs[dialogs.length - 1];
}

function button(root: Element, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) throw new Error(`button ${label} not found`);
  return found;
}

/** The field with the label `label`. */
function field<T extends HTMLElement>(root: Element, label: string): T {
  const found = Array.from(root.querySelectorAll('label')).find((l) => l.textContent?.startsWith(label));
  const control = found?.querySelector<T>('input, select') ?? root.querySelector<T>(`#${found?.htmlFor}`);
  if (!control) throw new Error(`field ${label} not found`);
  return control;
}

function set(control: HTMLInputElement | HTMLSelectElement, value: string, event: 'input' | 'change'): void {
  control.value = value;
  control.dispatchEvent(new Event(event, { bubbles: true }));
}

function toggle(box: HTMLInputElement): void {
  box.checked = !box.checked;
  box.dispatchEvent(new Event('change', { bubbles: true }));
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const status = (root: Element): string => root.querySelector('[role="status"]')!.textContent;
const cells = (root: Element): string[][] =>
  Array.from(root.querySelectorAll('.data-table tr')).map((tr) =>
    Array.from(tr.children).map((cell) => cell.textContent),
  );

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
  shimDialogElement();
});
afterEach(() => {
  vi.useRealTimers();
  setLocale(locale);
});

describe('the Split Column dialog', () => {
  function input(outline: Partial<SplitOutline> = {}): SplitColumnDialogInput & { preview: Asked } {
    return {
      columns: COLUMNS,
      column: 1,
      hiddenRows: 0,
      likelySeparator: (column) => (column === 1 ? ' ' : ','),
      preview: vi.fn(async (_options: SplitOptions) => ({
        rows: 1234,
        columns: 2,
        undecodable: 0,
        samples: [{ row: 1, value: 'Ann <b>Lee</b>', parts: ['Ann', '<b>Lee</b>'] }],
        ...outline,
      })),
    };
  }
  type Asked = ReturnType<typeof vi.fn<(options: SplitOptions) => Promise<SplitOutline | null>>>;

  it('starts with the likely separator, shows what the values become, and resolves with the options', async () => {
    const asked = input();
    const choice = new Dialogs().chooseSplitColumn(asked);
    const dialog = openDialog();
    expect(button(dialog, 'Split Column').disabled).toBe(true);
    expect(status(dialog)).toBe(t('csvTable.counting'));
    await settle();
    expect(status(dialog)).toBe('Values that are divided: 1,234. The column becomes 2 columns.');
    expect(cells(dialog)).toEqual([
      [t('dialog.validation.row'), 'Value', 'Part 1', 'Part 2'],
      ['2', 'Ann <b>Lee</b>', 'Ann', '<b>Lee</b>'],
    ]);
    expect(dialog.querySelector('table b')).toBeNull();
    expect(dialog.textContent).not.toContain('Rows a filter hides');
    button(dialog, 'Split into 2 Columns').click();
    const options = { column: 1, separator: ' ', mergeRuns: false, most: 100, headerRow: true };
    expect(await choice).toEqual(options);
    expect(asked.preview.mock.calls).toEqual([[options]]);
  });

  it('proposes a separator for another column, but keeps one that was typed', async () => {
    const asked = input();
    void new Dialogs().chooseSplitColumn(asked);
    const dialog = openDialog();
    const column = field<HTMLSelectElement>(dialog, 'Column');
    const separator = field<HTMLSelectElement>(dialog, 'Divide at');
    expect([column.value, separator.value]).toEqual(['1', ' ']);
    set(column, '0', 'change');
    expect(separator.value).toBe(',');

    set(separator, 'other', 'change');
    await settle();
    expect(status(dialog)).toBe(t('splitColumn.noSeparator'));
    expect(dialog.querySelector('[role="status"]')!.className).toBe('dialog-error');
    expect(button(dialog, 'Split Column').disabled).toBe(true);
    const other = field<HTMLInputElement>(dialog, t('splitColumn.otherText'));
    expect(document.activeElement).toBe(other);
    vi.useFakeTimers();
    set(other, ' / ', 'input');
    await vi.runAllTimersAsync();
    set(column, '1', 'change');
    await vi.runAllTimersAsync();
    expect(asked.preview).toHaveBeenLastCalledWith(expect.objectContaining({ column: 1, separator: ' / ' }));
  });

  it('counts anew for every option, and names the columns by their letters without headings', async () => {
    const asked = input({ columns: 3 });
    void new Dialogs().chooseSplitColumn(asked);
    const dialog = openDialog();
    const column = field<HTMLSelectElement>(dialog, 'Column');
    expect(Array.from(column.options, (option) => option.text)).toEqual(['A: id', 'B: name', 'C: <b>x</b>']);
    toggle(field(dialog, t('splitColumn.headerRow')));
    expect(Array.from(column.options, (option) => option.text)).toEqual(['A', 'B', 'C']);
    toggle(field(dialog, t('splitColumn.mergeRuns')));
    vi.useFakeTimers();
    set(field<HTMLInputElement>(dialog, 'Columns at most'), '3', 'input');
    await vi.runAllTimersAsync();
    expect(asked.preview).toHaveBeenLastCalledWith({
      column: 1,
      separator: ' ',
      mergeRuns: true,
      most: 3,
      headerRow: false,
    });
    expect(dialog.textContent).toContain(t('splitColumn.atMost', { n: 3 }));
  });

  it.each(['', '1', '101', '2.5'])('takes no "%s" for the number of columns', async (most) => {
    const asked = input();
    const choice = new Dialogs().chooseSplitColumn(asked);
    const dialog = openDialog();
    await settle();
    vi.useFakeTimers();
    const limit = field<HTMLInputElement>(dialog, 'Columns at most');
    set(limit, most, 'input');
    await vi.runAllTimersAsync();
    expect(status(dialog)).toBe('Enter a whole number from 2 to 100.');
    limit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(asked.preview).toHaveBeenCalledTimes(1);
    button(dialog, 'Cancel').click();
    expect(await choice).toBeNull();
  });

  it('says what stays whole, and when nothing divides', async () => {
    void new Dialogs().chooseSplitColumn({ ...input({ undecodable: 2 }), hiddenRows: 7 });
    await settle();
    expect(openDialog().textContent).toContain('Rows a filter hides are not divided (7).');
    expect(openDialog().textContent).toContain('cannot be read are not divided (2).');

    void new Dialogs().chooseSplitColumn(input({ rows: 0, columns: 1, samples: [] }));
    await settle();
    expect(status(openDialog())).toBe(t('splitColumn.none'));
    expect(button(openDialog(), 'Split Column').disabled).toBe(true);
    expect(openDialog().querySelector('.data-table')).toBeNull();
  });

  it('leaves the button off until the count for the newest options is in', async () => {
    const waiting: Array<(outline: SplitOutline | null) => void> = [];
    const asked = {
      ...input(),
      preview: () => new Promise<SplitOutline | null>((resolve) => waiting.push(resolve)),
    };
    void new Dialogs().chooseSplitColumn(asked);
    const dialog = openDialog();
    toggle(field(dialog, t('splitColumn.mergeRuns')));
    waiting[0]({ rows: 9, columns: 9, undecodable: 0, samples: [] });
    await settle();
    expect(status(dialog)).toBe(t('csvTable.counting'));
    expect(button(dialog, 'Split Column').disabled).toBe(true);
    waiting[1]({ rows: 1, columns: 2, undecodable: 0, samples: [] });
    await settle();
    expect(button(dialog, 'Split into 2 Columns').disabled).toBe(false);
  });
});

describe('the Add Columns from Another CSV dialog', () => {
  function input(outline: Partial<LookupOutline> = {}): AddColumnsDialogInput {
    return {
      name: '<i>items</i>.csv',
      columns: COLUMNS,
      otherColumns: [
        { letter: 'A', heading: 'price' },
        { letter: 'B', heading: 'id' },
      ],
      key: 0,
      otherKey: 1,
      preview: vi.fn(async (_options: LookupOptions) => ({
        rows: 10,
        matched: 10,
        unmatched: [],
        withoutKey: 0,
        repeated: 0,
        repeats: [],
        undecodable: 0,
        ...outline,
      })),
    };
  }
  const boxes = (dialog: Element): HTMLInputElement[] =>
    Array.from(dialog.querySelectorAll<HTMLInputElement>('.check-row input'));

  it('adds every column but the one with the keys', async () => {
    const choice = new Dialogs().chooseAddColumns(input());
    const dialog = openDialog();
    expect(boxes(dialog).map((box) => box.checked)).toEqual([true, false]);
    expect(dialog.querySelector('i')).toBeNull();
    await settle();
    expect(status(dialog)).toBe('Rows that are found: 10 of 10.');
    button(dialog, 'Add Columns (1)').click();
    expect(await choice).toEqual({ key: 0, otherKey: 1, columns: [0], headerRow: true });
  });

  it('leaves the column out that holds the keys when another one does', async () => {
    const asked = input();
    void new Dialogs().chooseAddColumns(asked);
    const dialog = openDialog();
    set(field<HTMLSelectElement>(dialog, 'Column to match in "'), '0', 'change');
    expect(boxes(dialog).map((box) => box.checked)).toEqual([false, true]);
    set(field<HTMLSelectElement>(dialog, 'Column to match in this file'), '2', 'change');
    toggle(field(dialog, t('addColumns.headerRow')));
    await settle();
    expect(asked.preview).toHaveBeenLastCalledWith({ key: 2, otherKey: 0, columns: [1], headerRow: false });
    expect(Array.from(dialog.querySelectorAll('.check-row'), (row) => row.textContent)).toEqual(['A', 'B']);
  });

  it('asks for a column to add', async () => {
    void new Dialogs().chooseAddColumns(input());
    const dialog = openDialog();
    toggle(boxes(dialog)[0]);
    await settle();
    expect(status(dialog)).toBe(t('addColumns.noColumns'));
    expect(button(dialog, 'Add Columns').disabled).toBe(true);
  });

  it('names the rows that need a look', async () => {
    void new Dialogs().chooseAddColumns(
      input({
        matched: 6,
        unmatched: [
          { row: 4, key: '007' },
          { row: 8, key: 'x'.repeat(60) },
        ],
        withoutKey: 1,
        repeated: 1,
        repeats: [{ row: 12, key: '<b>9</b>' }],
        undecodable: 2,
      }),
    );
    await settle();
    const dialog = openDialog();
    expect(status(dialog)).toBe('Rows that are found: 6 of 10.');
    expect(dialog.textContent).toContain('Rows not found in "<i>items</i>.csv": 3.');
    expect(dialog.textContent).toContain('Rows with nothing to look up: 1.');
    expect(dialog.textContent).toContain('Values that are in several rows of "<i>items</i>.csv": 1.');
    expect(dialog.textContent).toContain('left empty (2).');
    expect(Array.from(dialog.querySelectorAll('li'), (li) => li.textContent)).toEqual([
      'Row 5: 007',
      `Row 9: ${'x'.repeat(40)}…`,
      'Row 13: <b>9</b>',
    ]);
    expect(dialog.querySelector('li b')).toBeNull();
  });

  it('adds nothing when no row is found', async () => {
    void new Dialogs().chooseAddColumns(input({ matched: 0, unmatched: [{ row: 1, key: 'a' }] }));
    await settle();
    expect(status(openDialog())).toBe(t('addColumns.none', { name: '<i>items</i>.csv' }));
    expect(button(openDialog(), 'Add Columns').disabled).toBe(true);
    expect(openDialog().querySelectorAll('li')).toHaveLength(0);
  });
});

describe('the Split CSV File dialog', () => {
  function input(more: Partial<FileSplitDialogInput> = {}, outline: Partial<FileSplitOutline> = {}) {
    const preview = vi.fn(async (_split: FileSplit) => ({
      count: 12,
      files: [
        { name: 'list-01.csv', rows: 1000 },
        { name: 'list-02.csv', rows: 1000 },
      ],
      ...outline,
    }));
    return { columns: COLUMNS, column: 2, rows: 11_501, toFolder: true, preview, ...more };
  }

  it('proposes a round number of rows and names the first files', async () => {
    const asked = input();
    const choice = new Dialogs().chooseFileSplit(asked);
    const dialog = openDialog();
    expect(field<HTMLInputElement>(dialog, 'Rows in each file').value).toBe('10000');
    await settle();
    expect(status(dialog)).toBe('New files: 12.');
    expect(cells(dialog)).toEqual([
      ['File', 'Rows'],
      ['list-01.csv', '1,000'],
      ['list-02.csv', '1,000'],
    ]);
    expect(dialog.textContent).toContain('And 10 more.');
    expect(dialog.textContent).toContain(t('splitFile.toFolder'));
    button(dialog, 'Split into 12 Files…').click();
    expect(await choice).toEqual({ by: 'rows', rows: 10_000, headerRow: true });
  });

  it.each([
    [2, '1'],
    [3, '1'],
    [11, '10'],
    [12, '10'],
    [100_000, '10000'],
  ])('proposes for %i rows files of %s', (rows, proposed) => {
    void new Dialogs().chooseFileSplit(input({ rows }));
    expect(field<HTMLInputElement>(openDialog(), 'Rows in each file').value).toBe(proposed);
  });

  it('splits by the values of a column, and says that a ZIP file is downloaded', async () => {
    const asked = input({ toFolder: false }, { count: 2 });
    const choice = new Dialogs().chooseFileSplit(asked);
    const dialog = openDialog();
    const shown = (label: string): boolean => field(dialog, label).closest<HTMLElement>('[hidden]') === null;
    expect([shown('Rows in each file'), shown('Column')]).toEqual([true, false]);
    set(field<HTMLSelectElement>(dialog, 'Split by'), 'column', 'change');
    expect([shown('Rows in each file'), shown('Column')]).toEqual([false, true]);
    set(field<HTMLSelectElement>(dialog, 'Column'), '0', 'change');
    toggle(field(dialog, t('splitFile.headerRow')));
    await settle();
    expect(dialog.textContent).toContain(t('splitFile.toZip'));
    expect(dialog.textContent).not.toContain('more.');
    button(dialog, 'Split into 2 Files').click();
    expect(await choice).toEqual({ by: 'column', column: 0, headerRow: false });
  });

  it.each(['', '0', '-1', '1.5'])('takes no "%s" for the number of rows', async (rows) => {
    const asked = input();
    void new Dialogs().chooseFileSplit(asked);
    const dialog = openDialog();
    vi.useFakeTimers();
    set(field<HTMLInputElement>(dialog, 'Rows in each file'), rows, 'input');
    await vi.runAllTimersAsync();
    expect(status(dialog)).toBe(t('splitFile.badRows'));
    expect(button(dialog, 'Split File').disabled).toBe(true);
  });

  it.each<[Partial<FileSplitOutline>, string]>([
    [
      { count: null, files: [] },
      'This would make more than 1,000 files. Choose larger files or another column.',
    ],
    [{ count: 1, files: [{ name: 'list-01.csv', rows: 3 }] }, 'All rows would be in one file.'],
    [{ count: 0, files: [] }, 'All rows would be in one file.'],
  ])('splits nothing into %o', async (outline, text) => {
    void new Dialogs().chooseFileSplit(input({}, outline));
    await settle();
    expect(status(openDialog())).toBe(text);
    expect(button(openDialog(), 'Split File').disabled).toBe(true);
    expect(openDialog().querySelector('.data-table')).toBeNull();
  });
});

describe('the Join CSV Files dialog', () => {
  const good = (name: string, rows: number): JoinFileOutline => ({ name, rows, problem: null });

  it('shows the files in their order and joins them', async () => {
    const outline = vi.fn<FileJoinDialogInput['outline']>((headerRow) => ({
      files: [good('1<b>.csv', headerRow ? 1999 : 2000), good('2.csv', headerRow ? 1 : 2)],
      rows: headerRow ? 2000 : 2002,
      mixesLineEndings: !headerRow,
    }));
    const choice = new Dialogs().confirmFileJoin({ outline });
    const dialog = openDialog();
    expect(cells(dialog)).toEqual([
      ['File', 'Rows', 'Check'],
      ['1<b>.csv', '1,999', 'OK'],
      ['2.csv', '1', 'OK'],
    ]);
    expect(status(dialog)).toBe('Files: 2. Rows: 2,000.');
    expect(dialog.textContent).not.toContain(t('joinFiles.lineEndings'));
    toggle(field(dialog, t('joinFiles.headerRow')));
    expect(status(dialog)).toBe('Files: 2. Rows: 2,002.');
    expect(dialog.textContent).toContain(t('joinFiles.lineEndings'));
    button(dialog, 'Join Files').click();
    expect(await choice).toEqual({ headerRow: false });
  });

  it.each<[NonNullable<JoinFileOutline['problem']>, string]>([
    [{ kind: 'unsafeEncoding', encoding: 'UTF-16' }, 'It may be in UTF-16, where'],
    [{ kind: 'quotes', row: 1200 }, 'Row 1,200 has a broken quotation mark.'],
    [
      { kind: 'encoding', encoding: 'shift_jis', expected: 'utf-8' },
      'The encoding is Shift_JIS / CP932; the others are in UTF-8.',
    ],
    [{ kind: 'delimiter', delimiter: ';', expected: ',' }, 'The delimiter is Semicolon'],
    [{ kind: 'notes', rows: 3 }, 'It has notes above the table (3 rows). Remove them first.'],
    [{ kind: 'columns', columns: 5, expected: 4 }, 'It has 5 columns; the first file has 4.'],
    [
      { kind: 'heading', column: 1, heading: '<b>N</b>', expected: 'name' },
      'The heading of column B is "<b>N</b>"; the first file has "name".',
    ],
  ])('joins nothing while a file does not fit: %o', async (problem, text) => {
    const files = [good('1.csv', 2), { name: '2.csv', rows: 2, problem }];
    const choice = new Dialogs().confirmFileJoin({
      outline: () => ({ files, rows: 4, mixesLineEndings: false }),
    });
    const dialog = openDialog();
    expect(cells(dialog)[2][2]).toContain(text);
    expect(dialog.querySelector('table b')).toBeNull();
    expect(status(dialog)).toContain('Files that cannot be joined as they are: 1.');
    expect(button(dialog, 'Join Files').disabled).toBe(true);
    button(dialog, 'Cancel').click();
    expect(await choice).toBeNull();
  });
});
