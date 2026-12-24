// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The fields of the Conditional Formatting panel for each kind of rule. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConditionalFormatDialogResult } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import type { ConditionalFormatRule, ConditionalStyle } from '../../../src/core/workbook/conditional/rule';
import { Dialogs } from '../../../src/ui/dialogs';
import {
  CF_DEFAULT_BACKGROUND,
  CF_DEFAULT_BAR_COLOR,
  CF_DEFAULT_NEGATIVE_BAR_COLOR,
  CF_DEFAULT_SCALE_MAX_COLOR,
  CF_DEFAULT_SCALE_MIN_COLOR,
  CF_DEFAULT_TEXT,
} from '../../../src/ui/document-colors';
import { everyRule } from '../../support/conditional-rules';

beforeEach(() => setLocale('en'));
afterEach(() => document.querySelectorAll('.side-panel').forEach((n) => n.remove()));

/** The panel for a range, with the rule that is on it. */
class Panel {
  private readonly result: Promise<ConditionalFormatDialogResult | null>;

  constructor(existing: ConditionalFormatRule | null = null, stop = false) {
    this.result = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A9', existing, stop });
  }

  field<T extends HTMLElement = HTMLInputElement>(id: string): T {
    return document.querySelector<T>(`#${id}`)!;
  }

  set(id: string, value: string | boolean): this {
    const field = this.field<HTMLInputElement>(id);
    if (typeof value === 'boolean') field.checked = value;
    else field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return this;
  }

  get button(): HTMLButtonElement {
    const label = t('dialog.conditionalFormat.apply');
    return [...document.querySelectorAll('button')].find((own) => own.textContent === label)!;
  }

  /** What is applied, or null while the panel waits for more. */
  async apply(): Promise<ConditionalFormatDialogResult | null> {
    if (this.button.disabled) {
      return null;
    }
    this.button.click();
    return this.result;
  }

  async rule(): Promise<ConditionalFormatRule | null> {
    const result = await this.apply();
    return result?.action === 'apply' ? result.rule : null;
  }
}

const usual = { backgroundColor: CF_DEFAULT_BACKGROUND, textColor: CF_DEFAULT_TEXT };

describe('the fields of a rule', () => {
  it('give back every rule as it was when nothing is changed', async () => {
    for (const { rule, stop } of everyRule()) {
      // A rule without any look is one only when it stops the others.
      const stops = stop === true || ('style' in rule && Object.keys(rule.style).length === 0);
      const result = await new Panel(rule, stops).apply();
      expect(result).toEqual({ action: 'apply', rule, ...(stops ? { stop: true } : {}) });
    }
  });

  it('make a new rule of each kind', async () => {
    const made = (kind: string, fields: Record<string, string | boolean>): Promise<unknown> => {
      const panel = new Panel().set('cf-kind', kind);
      Object.entries(fields).forEach(([id, value]) => panel.set(id, value));
      return panel.rule();
    };
    expect(await made('compare', { 'cf-operator': 'between', 'cf-value1': '1', 'cf-value2': '=B1' })).toEqual(
      {
        ...{ kind: 'compare', operator: 'between', value1: '1', value2: '=B1', numbersOnly: true },
        style: usual,
      },
    );
    expect(await made('text', { 'cf-text-operator': 'endsWith', 'cf-text': 'x' })).toEqual({
      ...{ kind: 'text', operator: 'endsWith', text: 'x', style: usual },
    });
    expect(await made('period', { 'cf-period': 'lastWeek' })).toEqual({
      ...{ kind: 'period', period: 'lastWeek', style: usual },
    });
    expect(await made('content', { 'cf-content': 'error' })).toEqual({
      ...{ kind: 'content', holds: 'error', style: usual },
    });
    expect(await made('repeat', { 'cf-repeat': 'unique' })).toEqual({
      ...{ kind: 'repeat', which: 'unique', style: usual },
    });
    expect(await made('rank', { 'cf-rank-from': 'bottom', 'cf-rank-percent': true })).toEqual({
      ...{ kind: 'rank', from: 'bottom', count: 10, percent: true, style: usual },
    });
    expect(await made('average', { 'cf-average': 'belowEqual', 'cf-deviations': '1' })).toEqual({
      ...{ kind: 'average', side: 'below', equal: true, deviations: 1, style: usual },
    });
    // The = is put in where it was left out.
    expect(await made('formula', { 'cf-formula': 'A1>B1' })).toEqual({
      ...{ kind: 'formula', formula: '=A1>B1', style: usual },
    });
    expect(await made('colorScale', {})).toEqual({
      kind: 'colorScale',
      stops: [
        { type: 'min', color: CF_DEFAULT_SCALE_MIN_COLOR },
        { type: 'max', color: CF_DEFAULT_SCALE_MAX_COLOR },
      ],
    });
    expect(
      await made('colorScale', { 'cf-mid-enable': true, 'cf-mid-type': 'number', 'cf-mid-value': '0' }),
    ).toMatchObject({ stops: [{ type: 'min' }, { type: 'number', value: '0' }, { type: 'max' }] });
    expect(await made('dataBar', { 'cf-bar-min-type': 'number', 'cf-bar-min-value': '0' })).toEqual({
      ...{ kind: 'dataBar', min: { type: 'number', value: '0' }, max: { type: 'auto' }, gradient: true },
      ...{ color: CF_DEFAULT_BAR_COLOR, negativeColor: CF_DEFAULT_NEGATIVE_BAR_COLOR },
    });
    expect(
      await made('iconSet', {
        ...{ 'cf-icon-set': '4Rating', 'cf-icon-1-type': 'number', 'cf-icon-1-value': '9' },
        ...{ 'cf-icon-1-above': 'above', 'cf-icon-only': true },
      }),
    ).toEqual({
      ...{ kind: 'iconSet', set: '4Rating', iconOnly: true },
      limits: [
        { type: 'percent', value: '25' },
        { type: 'percent', value: '50' },
        { type: 'number', value: '9', above: true },
      ],
    });
  });

  it('wait for what is missing or makes no sense', async () => {
    const waits = (kind: string, fields: Record<string, string | boolean>): boolean => {
      const panel = new Panel().set('cf-kind', kind);
      Object.entries(fields).forEach(([id, value]) => panel.set(id, value));
      const { disabled } = panel.button;
      document.querySelectorAll('.side-panel').forEach((n) => n.remove());
      return disabled;
    };
    expect(waits('compare', { 'cf-value1': 'ten' })).toBe(true);
    expect(waits('compare', { 'cf-value1': 'ten', 'cf-numbers': false })).toBe(false);
    expect(waits('compare', { 'cf-operator': 'equal', 'cf-value1': 'ten' })).toBe(false);
    expect(waits('compare', { 'cf-operator': 'between', 'cf-value1': '1' })).toBe(true);
    expect(waits('text', {})).toBe(true);
    expect(waits('rank', { 'cf-rank-count': '0' })).toBe(true);
    expect(waits('rank', { 'cf-rank-count': '101', 'cf-rank-percent': true })).toBe(true);
    expect(waits('average', { 'cf-deviations': '-1' })).toBe(true);
    expect(waits('formula', { 'cf-formula': ' ' })).toBe(true);
    expect(waits('colorScale', { 'cf-min-type': 'number' })).toBe(true);
    expect(waits('dataBar', { 'cf-bar-max-type': 'percent', 'cf-bar-max-value': 'x' })).toBe(true);
    expect(waits('iconSet', { 'cf-icon-2-value': '' })).toBe(true);
    expect(waits('repeat', { 'cf-bg-enable': false, 'cf-text-enable': false })).toBe(true);
    expect(waits('repeat', { 'cf-bg-enable': false, 'cf-text-enable': false, 'cf-stop': true })).toBe(false);
  });

  it('keep the parts of a look they have no field for, until its color is another one', async () => {
    const style: ConditionalStyle = {
      ...({ fillPattern: 'gray125', patternColor: '#111111', backgroundColor: '#ffffff' } as const),
      ...({ borderTop: '#222222', borderTopWidth: 'thick', underline: true, doubleUnderline: true } as const),
      numberFormat: { kind: 'percent', decimals: 0, thousands: false },
    };
    const rule = { kind: 'repeat', which: 'duplicate', style } as const;
    expect(await new Panel(rule).set('cf-bold', true).rule()).toEqual({
      ...rule,
      style: { ...style, bold: true },
    });
    const painted = new Panel(rule).set('cf-bg-color', '#00FF00').set('cf-border-color', '#333333');
    expect(await painted.set('cf-underline', false).rule()).toEqual({
      ...rule,
      style: {
        ...{ backgroundColor: '#00ff00', borderTop: '#333333', borderTopWidth: 'thick' },
        numberFormat: style.numberFormat,
      },
    });
  });

  it('show the icons in the order they stand for, and keep limits for a set of as many', () => {
    const panel = new Panel().set('cf-kind', 'iconSet').set('cf-icon-1-value', '80');
    const pictures = (): string[] =>
      [...document.querySelectorAll('.cf-icon-picture')].map((own) => own.innerHTML);
    const before = pictures();
    expect(before).toHaveLength(3);
    panel.set('cf-icon-reverse', true);
    expect(pictures()).toEqual([...before].reverse());
    panel.set('cf-icon-set', '3Flags');
    expect(panel.field('cf-icon-1-value').value).toBe('80');
    panel.set('cf-icon-set', '5Arrows');
    expect(pictures()).toHaveLength(5);
    expect(panel.field('cf-icon-1-value').value).toBe('80');
    expect(panel.field('cf-icon-4-value').value).toBe('20');
  });
});
