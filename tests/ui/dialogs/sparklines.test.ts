// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The sparklines side panel: its fields, what it says while something is missing, and what it applies. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { SparklinesDialogInput, SparklinesDialogResult } from '../../../src/app/ports/ui-port';
import type { SparklineLook } from '../../../src/core/workbook/sparkline/rule';
import { chooseSparklines } from '../../../src/ui/dialogs/sparklines';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
});
afterEach(() => setLocale(locale));

const text = (key: string): string => t(`dialog.sparklines.${key}`);

function open(more: Partial<SparklinesDialogInput> = {}) {
  const result = chooseSparklines({
    ranges: { source: 'B2:E5', cells: 'F2:F5' },
    where: null,
    look: null,
    check: ({ source, cells }) => (source === '' ? 'source' : cells === '' ? 'cells' : null),
    ...more,
  });
  const panel = document.querySelector<HTMLElement>('.side-panel')!;
  const field = (name: string): HTMLInputElement => panel.querySelector(`#sparklines-${name}`)!;
  const button = (label: string): HTMLButtonElement | undefined =>
    [...panel.querySelectorAll('button')].find((own) => own.textContent === text(label));
  return {
    field,
    button,
    isShown: (name: string): boolean => !field(name).closest('[hidden]'),
    set(name: string, value: string): void {
      field(name).value = value;
      field(name).dispatchEvent(new Event('change', { bubbles: true }));
    },
    error: (): string => panel.querySelector('.dialog-error')!.textContent ?? '',
    lead: (): string => panel.querySelector('.form-lead')!.textContent ?? '',
    press(label: string): Promise<SparklinesDialogResult | null> {
      button(label)!.click();
      return result;
    },
  };
}

const FULL: SparklineLook = {
  kind: 'line',
  color: '#123456',
  width: 1.25,
  marks: { high: '#000001', all: '#000002' },
  axis: '#000003',
  blanks: 'span',
  min: 'same',
  max: 12.5,
  withHidden: true,
  reverse: true,
};

describe('the sparklines panel', () => {
  it('applies a plain line for the ranges it starts with', async () => {
    const panel = open();
    expect(panel.lead()).toBe(text('lead'));
    expect(panel.button('clear')).toBeUndefined();
    expect(await panel.press('apply')).toEqual({
      action: 'apply',
      ranges: { source: 'B2:E5', cells: 'F2:F5' },
      look: { kind: 'line', color: '#2a78d6' },
    });
  });

  it('gives back every look as it was when nothing is changed', async () => {
    const panel = open({ look: FULL, where: 'F2:F5', ranges: null });
    expect(panel.lead()).toContain('F2:F5');
    expect(panel.field('source')).toBeNull();
    expect(await panel.press('apply')).toEqual({ action: 'apply', ranges: null, look: FULL });
  });

  it('clears the ones that are there', async () => {
    expect(await open({ look: FULL, where: 'F2' }).press('clear')).toEqual({ action: 'clear' });
  });

  it('shows the fields of each kind', () => {
    const panel = open();
    const shown = (): string[] => ['width', 'all-enable', 'min', 'min-number'].filter(panel.isShown);
    expect(shown()).toEqual(['width', 'all-enable', 'min']);
    panel.set('kind', 'bars');
    panel.set('min', 'number');
    expect(shown()).toEqual(['min', 'min-number']);
    panel.set('kind', 'winLoss');
    expect(shown()).toEqual([]);
  });

  it('waits for ranges and numbers, and says what is missing once something was changed', () => {
    const start = open({ ranges: { source: '', cells: 'F2' } });
    expect([start.error(), start.button('apply')!.disabled]).toEqual(['', true]);
    start.set('source', 'B2:E2');
    expect([start.error(), start.button('apply')!.disabled]).toEqual(['', false]);
    start.set('cells', '');
    expect(start.error()).toBe(text('problem.cells'));
    start.set('cells', 'F2');
    start.set('max', 'number');
    expect(start.error()).toBe(text('problem.limit'));
    start.set('max-number', '1e3');
    expect(start.button('apply')!.disabled).toBe(false);
  });
});
