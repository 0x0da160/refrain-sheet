// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Format > Number Format… with a format code: typing one, its preview, and what is applied. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import type { NumberFormatDatePreview } from '../../../src/app/commands';
import type { NumberFormat } from '../../../src/core/workbook/cell/style';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

beforeEach(() => {
  setLocale('en');
  shimDialogElement();
});

afterEach(() => {
  setLocale('en');
  document.body.textContent = '';
});

function open(current: NumberFormat | null, sample: number | null, dates?: NumberFormatDatePreview) {
  const result = new Dialogs().chooseNumberFormat(current, sample, dates);
  const popover = document.querySelector<HTMLElement>('.number-format-popover')!;
  const field = <T extends HTMLElement>(id: string): T => popover.querySelector<T>(`#format-number-${id}`)!;
  const set = (id: string, value: string): void => {
    const control = field<HTMLInputElement | HTMLSelectElement>(id);
    control.value = value;
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
  };
  const apply = [...popover.querySelectorAll('button')].find(
    (button) => button.textContent === t('dialog.numberFormat.apply'),
  )!;
  return {
    result,
    popover,
    field,
    set,
    apply,
    lines: () => [...field('preview').children].map((line) => line.textContent),
    label: () => popover.querySelector('label[for="format-number-preview"]')!.textContent,
    problem: () => popover.querySelector('.dialog-error')!.textContent,
  };
}

const simple = (more: Partial<NumberFormat> = {}): NumberFormat => ({
  ...{ kind: 'number', decimals: 0, thousands: true },
  ...more,
});

describe('a format code', () => {
  it('starts from what the fields say, and takes their place', async () => {
    const { field, set, lines, label, popover, result } = open(simple({ decimals: 2 }), 1234.5);
    expect(field('code').closest<HTMLElement>('.form-section')!.hidden).toBe(true);
    set('kind', 'code');
    expect(field<HTMLInputElement>('code').value).toBe('#,##0.00');
    expect(field('code').closest<HTMLElement>('.form-section')!.hidden).toBe(false);
    expect(field('symbol').closest<HTMLElement>('.form-section')!.hidden).toBe(true);
    expect(label()).toBe(t('dialog.numberFormat.preview'));
    expect(lines()).toEqual(['1,234.50']);
    popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await result).toBeNull();
  });

  it('is chosen for a cell that has one, and previews every kind of number it tells apart', async () => {
    const current = simple({ code: '#,##0;[Red]-#,##0;"-"' });
    const { field, lines, apply, result } = open(current, -1234);
    expect(field<HTMLSelectElement>('kind').value).toBe('code');
    expect(lines()).toEqual(['1,234', '-1,234', '-']);
    const colors = [...field('preview').children].map((line) => (line as HTMLElement).style.color);
    expect(colors).toEqual(['', 'rgb(255, 0, 0)', '']);
    apply.click();
    expect(await result).toEqual({ action: 'apply', format: current });
  });

  it('is written as files have it, however it is typed', async () => {
    const { set, lines, apply, result } = open(null, 1980);
    set('kind', 'code');
    set('code', '#,##0円;[赤]-#,##0円');
    expect(lines()).toEqual(['1,980円', '-1,980円', '0円']);
    apply.click();
    expect(await result).toEqual({
      action: 'apply',
      format: simple({ code: '#,##0"円";[Red]-#,##0"円"' }),
    });
  });

  it('that a simple format says as well is kept as that, and General is no format', async () => {
    const percent = open(null, null);
    percent.set('kind', 'code');
    percent.set('code', '0.0%');
    expect(percent.label()).toBe(t('dialog.numberFormat.previewExample'));
    percent.apply.click();
    expect(await percent.result).toEqual({
      action: 'apply',
      format: { kind: 'percent', decimals: 1, thousands: false },
    });
    const general = open(simple(), 5);
    general.set('kind', 'code');
    general.set('code', 'General');
    general.apply.click();
    expect(await general.result).toEqual({ action: 'clear' });
  });

  it('cannot be applied while it cannot be read, and says so', async () => {
    const { set, field, problem, apply, lines, popover, result } = open(null, 5);
    set('kind', 'code');
    set('code', 'qq0');
    expect(problem()).toBe(t('dialog.numberFormat.codeUnreadable'));
    expect(field('code').getAttribute('aria-invalid')).toBe('true');
    expect(lines()).toEqual([]);
    expect(apply.disabled).toBe(true);
    field('code').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(document.contains(popover)).toBe(true);
    set('code', ' ');
    expect(problem()).toBe(t('dialog.numberFormat.codeMissing'));
    set('kind', 'number');
    expect(apply.disabled).toBe(false);
    set('kind', 'code');
    set('code', '0"kg"');
    expect(problem()).toBe('');
    field('code').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(await result).toEqual({ action: 'apply', format: simple({ thousands: false, code: '0"kg"' }) });
  });

  it('can be chosen from examples in the display language, each one readable', async () => {
    for (const locale of ['en', 'ja'] as const) {
      setLocale(locale);
      const { set, field, apply, problem, popover, result } = open(null, 1234);
      set('kind', 'code');
      const examples = [...field<HTMLSelectElement>('examples').options].slice(1);
      expect(examples.length).toBeGreaterThan(5);
      for (const { value, textContent } of examples) {
        set('examples', value);
        expect(field<HTMLInputElement>('code').value).toBe(value);
        expect(problem()).toBe('');
        expect(apply.disabled).toBe(false);
        expect(textContent).toContain(value);
        expect(textContent).not.toMatch(/^\s/); // after what it makes of an example
      }
      popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await result;
    }
  });

  it('previews a date with the cell’s date, a time with an example, and text with the cell’s text', async () => {
    const { set, lines, label, popover, result } = open(null, null, {
      sample: 46380,
      language: 'ja',
      text: '2026/12/24',
    });
    set('kind', 'code');
    set('code', 'yyyy年m月d日');
    expect(lines()).toEqual(['2026年12月24日']);
    expect(label()).toBe(t('dialog.numberFormat.preview'));
    set('code', '@様');
    expect(lines()).toEqual(['2026/12/24様']);
    popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await result;
    const empty = open(null, null, { sample: null, language: 'ja' });
    empty.set('kind', 'code');
    empty.set('code', 'h:mm AM/PM');
    expect(empty.lines()).toEqual(['1:30 PM']);
    expect(empty.label()).toBe(t('dialog.numberFormat.previewExample'));
    empty.set('code', '@"様"');
    expect(empty.lines()).toEqual([`${t('dialog.numberFormat.exampleText')}様`]);
    empty.popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await empty.result;
  });
});
