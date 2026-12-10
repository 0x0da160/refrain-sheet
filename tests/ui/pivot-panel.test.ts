// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The pivot table panel (`PivotDialogs.showPivot`). Opened on a pivot table
 * sheet, it starts from that sheet's settings and offers Update This Sheet;
 * opened anywhere else, it offers only Create in New Sheet. Its lists of row
 * fields, values and filters build the request, and a preview follows each
 * change.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PivotDialogInput, PivotPreviewOutcome } from '../../src/app/commands';
import { getLocale, setLocale } from '../../src/app/i18n';
import { simplePivotRequest, type PivotRequest } from '../../src/core/pivot';
import { PivotDialogs } from '../../src/ui/dialogs/pivot';

const COLUMNS = ['date', 'region', 'item', 'amount'];

const PREVIEW: PivotPreviewOutcome = {
  ok: true,
  rows: [['Sum of amount'], ['region', 'amount'], ['East', '1,200'], ['Total', '1,200']],
  kinds: ['title', 'header', 'body', 'total'],
  labelCols: 1,
  totalRows: 4,
  totalCols: 2,
  summarizedRows: 3,
  sourceRows: 4,
  ignored: 0,
};

function pivotInput(overrides: Partial<PivotDialogInput> = {}): PivotDialogInput {
  return {
    columns: COLUMNS,
    dateFields: [true, false, false, false],
    numberFields: [false, false, false, true],
    sourceRows: 4,
    initial: null,
    create: vi.fn(() => ({ ok: true as const, sheetName: 'Pivot Table', ignored: 0 })),
    update: null,
    preview: vi.fn(() => PREVIEW),
    filterLabels: vi.fn(() => ({ labels: ['East', 'West', null], truncated: false })),
    ...overrides,
  };
}

function panelOf(): HTMLElement {
  return document.querySelector('.side-panel') as HTMLElement;
}

/** A control by its accessible name. */
function named<T extends HTMLElement>(label: string): T {
  const found = panelOf().querySelector<T>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`no control named ${label}`);
  return found;
}

function buttonNamed(label: string): HTMLButtonElement | undefined {
  return Array.from(panelOf().querySelectorAll('button')).find(
    (button) => button.textContent === label || button.getAttribute('aria-label') === label,
  );
}

function choose(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

/** What Create in New Sheet sends now. */
function created(input: PivotDialogInput): PivotRequest {
  buttonNamed('Create in New Sheet')!.click();
  const calls = vi.mocked(input.create).mock.calls;
  return calls[calls.length - 1][0];
}

/** Dismisses the panel the way a person does, so the promise settles. */
async function close(promise: Promise<void>): Promise<void> {
  panelOf().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await promise;
}

describe('PivotDialogs.showPivot', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
  });

  afterEach(() => {
    vi.useRealTimers();
    setLocale(locale);
    document.body.innerHTML = '';
  });

  it('starts a new summary from the first field by month and the sum of the last field of numbers, and offers Create only', async () => {
    const input = pivotInput();
    const promise = new PivotDialogs().showPivot(input);
    expect(named<HTMLSelectElement>('Row field 1').value).toBe('0');
    expect(named<HTMLSelectElement>('Column field (optional)').value).toBe('');
    expect(named<HTMLSelectElement>('Value 1').value).toBe('3');
    expect(buttonNamed('Update This Sheet')).toBeUndefined();
    expect(created(input)).toEqual({
      ...simplePivotRequest(0, null, 3, 'sum'),
      rows: [{ field: 0, dateGroup: 'month' }],
    });
    await close(promise);
  });

  it('adds up the last field of numbers, not a text field after it, and counts rows when no field holds numbers', async () => {
    const withNote = pivotInput({
      columns: [...COLUMNS, 'note'],
      dateFields: [true, false, false, false, false],
      numberFields: [false, false, false, true, false],
    });
    const first = new PivotDialogs().showPivot(withNote);
    expect(named<HTMLSelectElement>('Value 1').value).toBe('3');
    expect(created(withNote).values).toEqual([{ field: 3, aggregation: 'sum', showAs: 'value' }]);
    await close(first);

    const textOnly = pivotInput({ numberFields: [false, false, false, false] });
    const second = new PivotDialogs().showPivot(textOnly);
    expect(created(textOnly).values).toEqual([{ field: 0, aggregation: 'count', showAs: 'value' }]);
    await close(second);
  });

  it('previews the summary a moment after it opens and after each change, with the source rows it covers', async () => {
    const input = pivotInput();
    const promise = new PivotDialogs().showPivot(input);
    expect(input.preview).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(input.preview).toHaveBeenCalledTimes(1);
    const table = panelOf().querySelector('.pivot-preview-table')!;
    expect(Array.from(table.querySelectorAll('th')).map((cell) => cell.textContent)).toEqual([
      'region',
      'amount',
    ]);
    expect(Array.from(table.querySelectorAll('tbody tr')).map((row) => row.textContent)).toEqual([
      'East1,200',
      'Total1,200',
    ]);
    expect(table.querySelector('tbody tr:last-child')!.className).toBe('pivot-preview-strong');
    expect(panelOf().querySelector('.pivot-preview-note')!.textContent).toBe(
      'Summarizes 3 of 4 data rows. The result is 4 rows by 2 columns.',
    );

    // Quick changes build one preview.
    choose(named<HTMLSelectElement>('Summarize by'), 'average');
    choose(named<HTMLSelectElement>('Show as'), 'percentOfTotal');
    vi.advanceTimersByTime(250);
    expect(input.preview).toHaveBeenCalledTimes(2);
    expect(vi.mocked(input.preview).mock.calls[1][0].values).toEqual([
      { field: 3, aggregation: 'average', showAs: 'percentOfTotal' },
    ]);
    await close(promise);
  });

  it('shows why a preview cannot be made', async () => {
    const preview = vi.fn((): PivotPreviewOutcome => ({
      ok: false,
      error: { code: 'tooManyRows', params: { max: 2000000 } },
    }));
    const promise = new PivotDialogs().showPivot(pivotInput({ preview }));
    vi.advanceTimersByTime(250);
    expect(panelOf().querySelector('.pivot-preview-note')!.textContent).toBe(
      'This sheet has more than 2,000,000 data rows, and a pivot table reads at most 2,000,000.',
    );
    expect(panelOf().querySelector('.pivot-preview-table')).toBeNull();
    await close(promise);
  });

  it('adds, moves and removes row fields, and offers date grouping only for a field of dates', async () => {
    const input = pivotInput();
    const promise = new PivotDialogs().showPivot(input);
    buttonNamed('Add Row Field')!.click();
    expect(named<HTMLSelectElement>('Row field 2').value).toBe('1');
    const dateSelects = () =>
      Array.from(panelOf().querySelectorAll<HTMLSelectElement>('[aria-label="Group dates by"]'));
    // The first row field (dates) shows its grouping; the second (regions) and the column field do not.
    expect(dateSelects().map((select) => select.hidden)).toEqual([false, true, true]);

    buttonNamed('Move region up')!.click();
    expect(created(input).rows).toEqual([
      { field: 1, dateGroup: null },
      { field: 0, dateGroup: 'month' },
    ]);
    choose(dateSelects()[1], 'year');
    buttonNamed('Add Row Field')!.click();
    expect(buttonNamed('Add Row Field')!.disabled).toBe(true);
    buttonNamed('Remove region')!.click();
    expect(created(input).rows).toEqual([
      { field: 0, dateGroup: 'year' },
      { field: 2, dateGroup: null },
    ]);
    await close(promise);
  });

  it('sets the column field, several values, the order, the limit, subtotals and totals', async () => {
    const input = pivotInput();
    const promise = new PivotDialogs().showPivot(input);
    choose(named<HTMLSelectElement>('Column field (optional)'), '0');
    buttonNamed('Add Value')!.click();
    choose(named<HTMLSelectElement>('Value 2'), '2');
    const aggregations = panelOf().querySelectorAll<HTMLSelectElement>('[aria-label="Summarize by"]');
    choose(aggregations[1], 'countDistinct');
    choose(named<HTMLSelectElement>('Order of rows'), 'valueDesc');
    const limit = panelOf().querySelector<HTMLInputElement>('input[type="number"]')!;
    limit.value = '5';
    limit.dispatchEvent(new Event('input'));
    const checks = panelOf().querySelectorAll<HTMLInputElement>('.form-choices input[type="checkbox"]');
    checks[0].click();
    expect(created(input)).toEqual({
      rows: [{ field: 0, dateGroup: 'month' }],
      column: { field: 0, dateGroup: 'month' },
      values: [
        { field: 3, aggregation: 'sum', showAs: 'value' },
        { field: 2, aggregation: 'countDistinct', showAs: 'value' },
      ],
      filters: [],
      sort: 'valueDesc',
      limit: 5,
      subtotals: false,
      totals: true,
    });
    // A limit that is not a whole number of 1 or more is no limit.
    limit.value = '0';
    limit.dispatchEvent(new Event('input'));
    expect(created(input).limit).toBeNull();
    await close(promise);
  });

  it('filters out the values a person unchecks, and offers the labels of the chosen field', async () => {
    const input = pivotInput();
    const promise = new PivotDialogs().showPivot(input);
    buttonNamed('Add Filter')!.click();
    // The filter starts on the first row field (dates), grouped by year.
    expect(input.filterLabels).toHaveBeenLastCalledWith(0, 'year');
    choose(named<HTMLSelectElement>('Filter field 1'), '1');
    expect(input.filterLabels).toHaveBeenLastCalledWith(1, null);
    const boxes = () => Array.from(panelOf().querySelectorAll<HTMLLabelElement>('.filter-value'));
    expect(boxes().map((box) => box.textContent)).toEqual(['East', 'West', '(Blank)']);
    boxes()[2].querySelector('input')!.click();
    boxes()[0].querySelector('input')!.click();
    expect(created(input).filters).toEqual([{ field: 1, dateGroup: null, exclude: ['East', null] }]);

    buttonNamed('Select All')!.click();
    expect(created(input).filters[0].exclude).toEqual([]);
    const search = panelOf().querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'we';
    search.dispatchEvent(new Event('input'));
    expect(boxes().map((box) => box.textContent)).toEqual(['West']);
    buttonNamed('Clear All')!.click();
    expect(created(input).filters[0].exclude).toEqual(['West']);
    await close(promise);
  });

  it('reopens a pivot table sheet with its settings, and updates it from the panel', async () => {
    const initial: PivotRequest = { ...simplePivotRequest(1, 2, 3, 'sum'), sort: 'labelDesc', totals: false };
    const update = vi.fn(() => ({
      ok: true as const,
      sheetName: 'Pivot Table',
      ignored: 0,
      mode: 'updated' as const,
    }));
    const promise = new PivotDialogs().showPivot(pivotInput({ initial, update }));
    const status = panelOf().querySelector('[role="status"].dialog-note')!;
    expect(status.textContent).toBe('');
    expect(named<HTMLSelectElement>('Column field (optional)').value).toBe('2');
    expect(named<HTMLSelectElement>('Order of rows').value).toBe('labelDesc');

    choose(named<HTMLSelectElement>('Summarize by'), 'average');
    buttonNamed('Update This Sheet')!.click();
    expect(update).toHaveBeenCalledWith({
      ...initial,
      values: [{ field: 3, aggregation: 'average', showAs: 'value' }],
    });
    expect(status.textContent).toBe('Updated the pivot table on "Pivot Table".');
    await close(promise);
  });

  it('starts from the defaults when the sheet’s fields no longer exist in the table', async () => {
    const initial = simplePivotRequest(9, null, 2, 'max');
    const input = pivotInput({ initial, update: vi.fn() });
    const promise = new PivotDialogs().showPivot(input);
    expect(named<HTMLSelectElement>('Row field 1').value).toBe('0');
    expect(named<HTMLSelectElement>('Value 1').value).toBe('3');
    expect(named<HTMLSelectElement>('Summarize by').value).toBe('sum');
    await close(promise);
  });

  it('reports an unchanged pivot table, and a refused update, in the status line', async () => {
    const initial = simplePivotRequest(1, null, 3, 'sum');
    const update = vi
      .fn()
      .mockReturnValueOnce({
        ok: true as const,
        sheetName: 'Pivot Table',
        ignored: 2,
        mode: 'unchanged' as const,
      })
      .mockReturnValueOnce({ ok: false as const, error: { code: 'updateFailed', params: {} } });
    const promise = new PivotDialogs().showPivot(pivotInput({ initial, update }));
    const status = panelOf().querySelector('p.dialog-note[aria-live="polite"][role]') as HTMLElement;

    buttonNamed('Update This Sheet')!.click();
    expect(status.textContent).toBe(
      'The pivot table already shows the current data. Left out of the sum, average, minimum, maximum, and median because they are not numbers: 2.',
    );
    expect(status.getAttribute('role')).toBe('status');

    buttonNamed('Update This Sheet')!.click();
    expect(status.textContent).toBe(
      'The pivot table could not be updated. The sheet may be locked, or the file may be protected.',
    );
    expect(status.getAttribute('role')).toBe('alert');
    await close(promise);
  });

  it('turns everything off, and says why, for a table with no columns', async () => {
    const input = pivotInput({ columns: [], dateFields: [], numberFields: [], sourceRows: 0 });
    const promise = new PivotDialogs().showPivot(input);
    expect(buttonNamed('Create in New Sheet')!.disabled).toBe(true);
    expect(buttonNamed('Add Row Field')!.disabled).toBe(true);
    expect(panelOf().querySelector('[role="alert"]')!.textContent).toBe(
      'This sheet has no columns. Put field names in the first row, with the data below them.',
    );
    vi.advanceTimersByTime(250);
    expect(input.preview).not.toHaveBeenCalled();
    await close(promise);
  });
});
