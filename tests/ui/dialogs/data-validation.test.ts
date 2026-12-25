// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The data-validation side panel: the fields of each kind of rule, which
 * cells it is for, its messages, and what it says while something is missing
 * or a long list is cut (#296).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DataValidationDialogInput, DataValidationDialogResult } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import {
  MAX_VALIDATION_LIST_VALUES,
  type ValidationSettings,
} from '../../../src/core/workbook/validation/rule';
import { chooseDataValidation } from '../../../src/ui/dialogs/data-validation';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
});
afterEach(() => {
  setLocale(locale);
  document.querySelectorAll('.side-panel').forEach((n) => n.remove());
});

const text = (key: string, words?: Record<string, string | number>): string =>
  t(`dialog.dataValidation.${key}`, words);

/** The panel, open for `B2:B20` unless `more` says otherwise. */
function open(more: Partial<DataValidationDialogInput> = {}) {
  const result = chooseDataValidation({
    rangeLabel: 'B2:B20',
    firstCell: 'B2',
    existing: null,
    columns: { label: 'B:B', checked: false, headerRow: true },
    ...more,
  });
  const panel = document.querySelector<HTMLElement>('.side-panel')!;
  const field = <T extends HTMLElement = HTMLInputElement>(name: string): T =>
    panel.querySelector<T>(`#validation-${name}`)!;
  const change = (element: HTMLElement, type: string): void => {
    element.dispatchEvent(new Event(type, { bubbles: true }));
  };
  const button = (label: string): HTMLButtonElement => {
    const found = [...panel.querySelectorAll('button')].find((own) => own.textContent === text(label));
    if (!found) throw new Error(`button "${label}" not found`);
    return found;
  };
  const isShown = (name: string): boolean => !field(name).closest('[hidden]');
  return {
    field,
    button,
    isShown,
    fill(name: string, value: string): void {
      field(name).value = value;
      change(field(name), 'input');
    },
    pick(name: string, value: string): void {
      field<HTMLSelectElement>(name).value = value;
      change(field(name), 'change');
    },
    tick: (name: string): void => field(name).click(),
    error: (): string => panel.querySelector('.dialog-error')!.textContent ?? '',
    lead: (): string => panel.querySelector('.form-lead')!.textContent ?? '',
    notes: (): Array<string | null> => [...panel.querySelectorAll('.dialog-note')].map((n) => n.textContent),
    async cancel(): Promise<void> {
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(await result).toBeNull();
    },
    async applied(): Promise<Extract<DataValidationDialogResult, { action: 'apply' }>> {
      expect(button('apply').disabled).toBe(false);
      button('apply').click();
      const own = await result;
      if (own?.action !== 'apply') throw new Error('expected an applied rule');
      return own;
    },
    result,
  };
}

/** What applying the panel gives, opened with `existing` and left as it is. */
const unchanged = async (existing: ValidationSettings): Promise<ValidationSettings> =>
  (await open({ existing }).applied()).settings;

describe('a list written out', () => {
  const values = (length: number): string[] => Array.from({ length }, (_, i) => `v${i}`);
  const truncated = (): string => text('listTruncated', { n: MAX_VALIDATION_LIST_VALUES });

  it('shows no truncation note and applies every value when within the cap', async () => {
    const panel = open();
    panel.fill('values', ' a\nb\n\nc\na');
    expect(panel.error()).toBe('');
    expect(panel.notes()).not.toContain(truncated());
    expect(await panel.applied()).toEqual({
      action: 'apply',
      settings: { rule: { kind: 'list', values: ['a', 'b', 'c'] } },
      scope: 'range',
    });
  });

  it('shows a truncation note and keeps only the first values when the cap is exceeded', async () => {
    const panel = open();
    panel.fill('values', values(MAX_VALIDATION_LIST_VALUES + 100).join('\n'));
    expect(panel.notes()).toContain(truncated());
    // Apply is not blocked by truncation itself, only by a rule that is missing something.
    const { settings } = await panel.applied();
    expect(settings.rule).toEqual({ kind: 'list', values: values(MAX_VALIDATION_LIST_VALUES) });
  });

  it('clears the truncation note again once the list is trimmed back under the cap', async () => {
    const panel = open();
    panel.fill('values', values(MAX_VALIDATION_LIST_VALUES + 5).join('\n'));
    expect(panel.notes()).toContain(truncated());
    panel.fill('values', 'a\nb');
    expect(panel.notes()).not.toContain(truncated());
    await panel.cancel();
  });

  it('says what is missing only once something was changed', async () => {
    const panel = open();
    // Just opened: the list is empty, Apply waits, but nothing is wrong yet.
    expect(panel.error()).toBe('');
    expect(panel.button('apply').disabled).toBe(true);
    panel.fill('values', 'a');
    panel.fill('values', '');
    expect(panel.error()).toBe(text('incomplete.list'));
    await panel.cancel();
  });
});

describe('the other kinds of rule', () => {
  it('build a required whole-number rule for entire columns below the header', async () => {
    const panel = open();
    panel.pick('kind', 'integer');
    panel.pick('operator', 'greaterThanOrEqual');
    expect(panel.isShown('value2')).toBe(false);
    panel.fill('value1', '1');
    panel.tick('required');
    panel.tick('columns');
    expect(panel.lead()).toBe(text('columnsRange', { columns: 'B:B' }));
    expect(await panel.applied()).toEqual({
      action: 'apply',
      settings: { rule: { kind: 'integer', operator: 'greaterThanOrEqual', value1: '1' }, required: true },
      scope: { headerRow: true },
    });
  });

  it('ask for a text length, and for values of the kind', async () => {
    const panel = open();
    panel.pick('kind', 'textLength');
    expect(panel.button('apply').disabled).toBe(true);
    expect(panel.error()).toBe(text('incomplete.measured'));
    expect(panel.field('operator').querySelector('[value="any"]')).toHaveProperty('disabled', true);
    panel.pick('operator', 'lessThanOrEqual');
    panel.fill('value1', '10');
    expect(panel.button('apply').disabled).toBe(false);
    panel.fill('value1', 'ten');
    expect(panel.button('apply').disabled).toBe(true);
    panel.pick('kind', 'date');
    panel.fill('value1', '=TODAY()');
    expect((await panel.applied()).settings.rule).toEqual({
      kind: 'date',
      operator: 'lessThanOrEqual',
      value1: '=TODAY()',
    });
  });

  it('allow every number, date and time without limits', async () => {
    const panel = open();
    panel.pick('kind', 'time');
    panel.pick('operator', 'any');
    expect(panel.isShown('value1')).toBe(false);
    expect((await panel.applied()).settings).toEqual({ rule: { kind: 'time' } });
  });

  it('put two limits that were typed the wrong way round in order', async () => {
    const panel = open();
    panel.pick('kind', 'date');
    panel.fill('value1', '2026-12-31');
    panel.fill('value2', '2026-01-01');
    expect((await panel.applied()).settings.rule).toEqual({
      kind: 'date',
      operator: 'between',
      value1: '2026-01-01',
      value2: '2026-12-31',
    });
  });

  it('take cells and formulas with or without the sign they begin with', async () => {
    const list = open();
    list.pick('kind', 'source');
    expect(list.button('apply').disabled).toBe(true);
    list.fill('source', 'Lists!$A$2:$A$9');
    list.tick('shows-list');
    expect((await list.applied()).settings).toEqual({
      rule: { kind: 'source', formula: '=Lists!$A$2:$A$9' },
      hidesList: true,
    });
    const own = open();
    own.pick('kind', 'formula');
    own.fill('formula', '=B2>A2');
    expect((await own.applied()).settings.rule).toEqual({ kind: 'formula', formula: '=B2>A2' });
  });

  it('take any value when there is a message to show', async () => {
    const panel = open();
    panel.pick('kind', 'any');
    expect(panel.error()).toBe(text('incomplete.any'));
    expect(['required', 'shows-list', 'reaction'].map(panel.isShown)).toEqual([false, false, false]);
    panel.fill('prompt-title', 'Code');
    panel.fill('prompt-text', 'Two letters\nand a number');
    expect((await panel.applied()).settings).toEqual({
      rule: { kind: 'any' },
      prompt: { title: 'Code', text: 'Two letters\nand a number' },
    });
  });
});

describe('what happens to a value that breaks the rule', () => {
  it('has a reaction, and words of its own unless nothing is said', async () => {
    const panel = open();
    panel.fill('values', 'a');
    panel.pick('reaction', 'warning');
    panel.fill('error-text', 'Really?');
    expect((await panel.applied()).settings).toEqual({
      rule: { kind: 'list', values: ['a'] },
      reaction: 'warning',
      error: { text: 'Really?' },
    });
    const silent = open();
    silent.pick('reaction', 'none');
    expect(silent.isShown('error-text')).toBe(false);
    await silent.cancel();
  });
});

describe('an existing rule', () => {
  it('comes back as it was when nothing is changed', async () => {
    const all: ValidationSettings[] = [
      { rule: { kind: 'list', values: ['a', 'b'] }, hidesList: true },
      { rule: { kind: 'source', formula: '=$A$1:$A$3' }, required: true },
      { rule: { kind: 'number' } },
      { rule: { kind: 'number', operator: 'notBetween', value1: '=B1', value2: '1,000' } },
      { rule: { kind: 'textLength', operator: 'greaterThanOrEqual', value1: '2' }, required: true },
      { rule: { kind: 'formula', formula: '=B2>1' }, reaction: 'information', error: { title: 'Hm' } },
      { rule: { kind: 'any' }, prompt: { text: 'Hello' } },
    ];
    for (const settings of all) {
      expect(await unchanged(settings)).toEqual(settings);
    }
  });

  it('is offered for its columns when it is a column rule', async () => {
    const panel = open({
      existing: { rule: { kind: 'textLength', operator: 'lessThan', value1: '2' }, required: true },
      columns: { label: 'B:B', checked: true, headerRow: false },
    });
    expect(panel.field('header').checked).toBe(false);
    expect((await panel.applied()).scope).toEqual({ headerRow: false });
  });

  it('can be changed or cleared on all of its cells', async () => {
    const existing: ValidationSettings = { rule: { kind: 'number' } };
    const all = { label: 'A1:A9, C1:C9', checked: true };
    const panel = open({ existing, all });
    expect(panel.lead()).toBe(text('range', { range: 'A1:A9, C1:C9' }));
    expect(panel.field('columns').disabled).toBe(true);
    expect((await panel.applied()).scope).toBe('all');
    const other = open({ existing, all });
    other.tick('all');
    expect(other.lead()).toBe(text('range', { range: 'B2:B20' }));
    other.button('clear').click();
    expect(await other.result).toEqual({ action: 'clear', scope: 'range' });
  });
});
