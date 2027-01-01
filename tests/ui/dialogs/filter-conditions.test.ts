// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The Filter panel's newer conditions — dates (fixed and relative), top and
 * bottom N or N %, above and below average, wildcard patterns — and the
 * "ignore case and width" choice, plus the row counts beside each listed
 * value in the panel and the column menu, the column menu's loose search,
 * and its Reapply button.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColumnMenuInput, FilterDialogInput } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { ColumnFilter } from '../../../src/core/workbook/filter';
import { openColumnMenu } from '../../../src/ui/column-menu';
import { Dialogs } from '../../../src/ui/dialogs';

function filterInput(overrides: Partial<FilterDialogInput> = {}): FilterDialogInput {
  return {
    col: 1,
    colLetter: 'B',
    header: 'when',
    rangeLabel: 'A1:B6',
    headerRow: true,
    hasActiveFilter: false,
    existing: null,
    otherColumns: 0,
    values: ['2025-04-01', '2025-04-15', '2025-05-02'],
    counts: [2, 1, 3],
    valuesTruncated: false,
    ...overrides,
  };
}

const panel = (): HTMLElement => document.querySelector<HTMLElement>('.side-panel')!;
const button = (root: HTMLElement, label: string): HTMLButtonElement =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === label)!;
const opSelect = (): HTMLSelectElement =>
  panel().querySelector<HTMLSelectElement>(`select[aria-label="${t('dialog.filter.condition')}"]`)!;
const field = (labelKey: string): HTMLInputElement =>
  panel().querySelector<HTMLInputElement>(`input[aria-label="${t(labelKey)}"]`)!;
const unitSelect = (): HTMLSelectElement =>
  panel().querySelector<HTMLSelectElement>(`select[aria-label="${t('dialog.filter.unit')}"]`)!;
const foldBox = (): HTMLInputElement =>
  [...panel().querySelectorAll<HTMLLabelElement>('label')]
    .find((label) => label.textContent?.includes(t('dialog.filter.fold')))!
    .querySelector('input')!;

function choose(op: string): void {
  opSelect().value = op;
  opSelect().dispatchEvent(new Event('change'));
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

/** Apply the panel and return the column it resolved with. */
async function applied(promise: Promise<unknown>): Promise<ColumnFilter | null> {
  button(panel(), t('dialog.filter.apply')).click();
  const result = (await promise) as { action: string; column: ColumnFilter | null };
  expect(result.action).toBe('apply');
  return result.column;
}

describe('the Filter panel conditions', () => {
  const locale = getLocale();
  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
  });
  afterEach(() => {
    setLocale(locale);
    document.querySelectorAll('.side-panel').forEach((n) => n.remove());
  });

  it('groups the operators by kind', () => {
    void new Dialogs().chooseFilter(filterInput());
    const groups = [...opSelect().querySelectorAll('optgroup')].map((g) => g.label);
    expect(groups).toEqual(['Text', 'Number', 'Date', 'Rank']);
  });

  it('a fixed date range uses date fields and needs both dates', async () => {
    const promise = new Dialogs().chooseFilter(filterInput());
    choose('dateBetween');
    expect(field('dialog.filter.value').type).toBe('date');
    expect(field('dialog.filter.value2').hidden).toBe(false);
    type(field('dialog.filter.value'), '2025-04-01');
    expect(button(panel(), t('dialog.filter.apply')).disabled).toBe(true);
    expect(panel().textContent).toContain(t('dialog.filter.conditionIncomplete'));
    type(field('dialog.filter.value2'), '2025-04-30');
    expect(button(panel(), t('dialog.filter.apply')).disabled).toBe(false);
    expect(await applied(promise)).toEqual({
      col: 1,
      join: 'and',
      conditions: [{ kind: 'date', op: 'dateBetween', value: '2025-04-01', value2: '2025-04-30' }],
      values: null,
    });
  });

  it('relative dates need no value, and "the last N days" asks for N', async () => {
    let promise = new Dialogs().chooseFilter(filterInput());
    choose('thisMonth');
    expect(field('dialog.filter.value').hidden).toBe(true);
    expect((await applied(promise))?.conditions).toEqual([{ kind: 'date', op: 'thisMonth' }]);

    promise = new Dialogs().chooseFilter(filterInput());
    choose('lastDays');
    const count = field('dialog.filter.count');
    expect(count.hidden).toBe(false);
    type(count, '0');
    expect(button(panel(), t('dialog.filter.apply')).disabled).toBe(true);
    type(count, '7');
    expect((await applied(promise))?.conditions).toEqual([{ kind: 'date', op: 'lastDays', days: 7 }]);
  });

  it('top starts at 10 items and can be a percentage', async () => {
    const promise = new Dialogs().chooseFilter(filterInput());
    choose('top');
    expect(field('dialog.filter.count').value).toBe('10');
    expect(unitSelect().hidden).toBe(false);
    unitSelect().value = 'percent';
    unitSelect().dispatchEvent(new Event('change'));
    type(field('dialog.filter.count'), '25');
    expect((await applied(promise))?.conditions).toEqual([
      { kind: 'rank', op: 'top', count: 25, percent: true },
    ]);
  });

  it('a percentage above 100 is not accepted', () => {
    void new Dialogs().chooseFilter(filterInput());
    choose('bottom');
    unitSelect().value = 'percent';
    unitSelect().dispatchEvent(new Event('change'));
    type(field('dialog.filter.count'), '150');
    expect(button(panel(), t('dialog.filter.apply')).disabled).toBe(true);
  });

  it('above average needs nothing else', async () => {
    const promise = new Dialogs().chooseFilter(filterInput());
    choose('aboveAverage');
    expect(field('dialog.filter.count').hidden).toBe(true);
    expect((await applied(promise))?.conditions).toEqual([{ kind: 'rank', op: 'aboveAverage' }]);
  });

  it('shows a saved date or rank condition again', () => {
    void new Dialogs().chooseFilter(
      filterInput({
        existing: {
          col: 1,
          join: 'or',
          conditions: [
            { kind: 'date', op: 'dateAfter', value: '2025-04-10' },
            { kind: 'rank', op: 'bottom', count: 5 },
          ],
          values: null,
        },
      }),
    );
    const selects = [
      ...panel().querySelectorAll<HTMLSelectElement>(`select[aria-label="${t('dialog.filter.condition')}"]`),
    ];
    expect(selects.map((s) => s.value)).toEqual(['dateAfter', 'bottom']);
    const values = [
      ...panel().querySelectorAll<HTMLInputElement>(`input[aria-label="${t('dialog.filter.value')}"]`),
    ];
    expect(values[0].value).toBe('2025-04-10');
    expect(values[0].type).toBe('date');
    const counts = [
      ...panel().querySelectorAll<HTMLInputElement>(`input[aria-label="${t('dialog.filter.count')}"]`),
    ];
    expect(counts[1].value).toBe('5');
  });

  it('a new column compares text loosely; unticking makes it exact', async () => {
    let promise = new Dialogs().chooseFilter(filterInput());
    expect(foldBox().checked).toBe(true);
    choose('matches');
    type(field('dialog.filter.value'), 'tok*');
    expect(await applied(promise)).toEqual({
      col: 1,
      join: 'and',
      conditions: [{ kind: 'text', op: 'matches', value: 'tok*' }],
      values: null,
      fold: true,
    });

    promise = new Dialogs().chooseFilter(filterInput());
    foldBox().checked = false;
    choose('equals');
    type(field('dialog.filter.value'), 'Tokyo');
    expect((await applied(promise))?.fold).toBeUndefined();
  });

  it('a text condition saved before the choice existed stays exact', () => {
    void new Dialogs().chooseFilter(
      filterInput({
        existing: {
          col: 1,
          join: 'and',
          conditions: [{ kind: 'text', op: 'equals', value: 'x' }],
          values: null,
        },
      }),
    );
    expect(foldBox().checked).toBe(false);
  });

  it('the choice is not saved for a column without text conditions', async () => {
    const promise = new Dialogs().chooseFilter(filterInput());
    choose('numGreater');
    type(field('dialog.filter.value'), '1,000');
    expect(await applied(promise)).toEqual({
      col: 1,
      join: 'and',
      conditions: [{ kind: 'number', op: 'numGreater', value: 1000 }],
      values: null,
    });
  });

  it('lists how many rows hold each value', () => {
    void new Dialogs().chooseFilter(filterInput({ values: ['a', 'b'], counts: [1234, 1] }));
    const counts = [...panel().querySelectorAll<HTMLElement>('.check-row-count')];
    expect(counts.map((c) => c.textContent)).toEqual(['1,234', '1']);
    expect(counts[0].getAttribute('aria-label')).toBe('1,234 rows');
  });

  it('shows no counts when none are given', () => {
    void new Dialogs().chooseFilter(filterInput({ counts: undefined }));
    expect(panel().querySelector('.check-row-count')).toBeNull();
  });
});

describe('the column menu counts, search and Reapply', () => {
  const locale = getLocale();
  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
  });
  afterEach(() => setLocale(locale));

  const input = (overrides: Partial<ColumnMenuInput> = {}): ColumnMenuInput => ({
    col: 2,
    colLetter: 'C',
    header: 'color',
    anchor: { left: 10, top: 10, right: 30, bottom: 30 },
    values: ['', 'Red', 'yellow'],
    counts: [4, 2, 1],
    valuesTruncated: false,
    selected: null,
    hasConditions: false,
    hasColumnFilter: false,
    hasFilter: true,
    sorted: null,
    ...overrides,
  });
  const menu = (): HTMLElement => document.querySelector<HTMLElement>('.column-menu')!;

  it('shows each value with its row count', async () => {
    const promise = openColumnMenu(input());
    const counts = [...menu().querySelectorAll<HTMLElement>('.check-row-count')];
    expect(counts.map((c) => c.textContent)).toEqual(['4', '2', '1']);
    menu().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await promise).toBeNull();
  });

  it('searches ignoring case and full-width letters', async () => {
    const promise = openColumnMenu(input());
    const search = menu().querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'ＲＥＤ';
    search.dispatchEvent(new Event('input'));
    const shown = [...menu().querySelectorAll<HTMLElement>('.check-row-text')].map((s) => s.textContent);
    expect(shown).toEqual(['Red']);
    menu().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
  });

  it('Reapply resolves at once', async () => {
    const promise = openColumnMenu(input());
    const reapply = [...menu().querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('columnMenu.reapply')),
    )!;
    reapply.click();
    expect(await promise).toEqual({ action: 'reapply' });
  });
});
