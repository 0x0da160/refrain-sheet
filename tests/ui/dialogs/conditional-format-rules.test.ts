// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The Conditional Formatting panel lists every rule on the sheet under the
 * one being edited: its range, what it looks for, a swatch, which one is the
 * selected range's, and a button that clears it. The list follows the sheet
 * while the panel is open and stops listening when it closes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import type { ConditionalFormatRuleEntry, ConditionalFormatRuleList } from '../../../src/app/commands';
import { Dialogs } from '../../../src/ui/dialogs';
import { describeRule } from '../../../src/ui/dialogs/conditional-format-rules';

beforeEach(() => setLocale('en'));
afterEach(() => document.querySelectorAll('.side-panel').forEach((n) => n.remove()));

function fakeList(initial: ConditionalFormatRuleEntry[]) {
  let entries = initial;
  let listener: (() => void) | null = null;
  const stop = vi.fn(() => {
    listener = null;
  });
  const list: ConditionalFormatRuleList = {
    entries: () => entries,
    remove: vi.fn((index: number) => {
      entries = entries.filter((_, i) => i !== index);
      listener?.();
    }),
    onChange: (fn) => {
      listener = fn;
      return stop;
    },
  };
  return { list, stop, set: (next: ConditionalFormatRuleEntry[]) => ((entries = next), listener?.()) };
}

const rows = (): string[] =>
  Array.from(document.querySelectorAll('.cf-rule .cf-rule-text')).map((row) =>
    Array.from(row.children)
      .map((part) => part.textContent)
      .join(' | '),
  );

describe('the rule list', () => {
  it('lists each rule with its range and condition, and marks the selected range', async () => {
    const { list } = fakeList([
      {
        rangeLabel: 'A1:A9',
        rule: { kind: 'cellValue', operator: 'greaterThan', value1: '1000', style: { textColor: '#c00000' } },
        current: false,
      },
      {
        rangeLabel: 'B1:B9',
        rule: { kind: 'duplicate', style: { backgroundColor: '#ffeeee' } },
        current: true,
      },
      {
        rangeLabel: 'C1:C9',
        rule: { kind: 'colorScale', minColor: '#ffffff', maxColor: '#00aa00' },
        current: false,
      },
    ]);
    const promise = new Dialogs().chooseConditionalFormat({
      rangeLabel: 'B1:B9',
      existing: null,
      rules: list,
    });
    expect(document.querySelector('.cf-rules .form-section-title')!.textContent).toBe(
      t('dialog.conditionalFormat.rulesOnSheet', { n: 3 }),
    );
    expect(rows()).toEqual([
      'A1:A9 | Greater than 1000',
      `B1:B9 | ${t('dialog.conditionalFormat.kindDuplicate')} | ${t('dialog.conditionalFormat.thisRange')}`,
      `C1:C9 | ${t('dialog.conditionalFormat.kindColorScale')}`,
    ]);
    const swatches = Array.from(document.querySelectorAll<HTMLElement>('.cf-rule-swatch'));
    expect(swatches[0]!.style.color).toBe('rgb(192, 0, 0)');
    expect(swatches[2]!.style.backgroundImage).toContain('linear-gradient');
    document
      .querySelector('.side-panel')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
  });

  it('clears a rule from its button, follows the sheet, and stops listening when closed', async () => {
    const { list, stop, set } = fakeList([
      {
        rangeLabel: 'A1:A9',
        rule: { kind: 'duplicate', style: { backgroundColor: '#ffeeee' } },
        current: false,
      },
    ]);
    const promise = new Dialogs().chooseConditionalFormat({
      rangeLabel: 'B1:B9',
      existing: null,
      rules: list,
    });
    const clear = document.querySelector<HTMLButtonElement>('.cf-rule button')!;
    expect(clear.getAttribute('aria-label')).toBe(
      t('dialog.conditionalFormat.removeRule', { range: 'A1:A9' }),
    );
    clear.click();
    expect(list.remove).toHaveBeenCalledWith(0);
    expect(rows()).toEqual([]);
    expect(document.querySelector<HTMLElement>('.cf-rules .empty-state')!.hidden).toBe(false);
    set([
      {
        rangeLabel: 'B1:B9',
        rule: { kind: 'duplicate', style: { backgroundColor: '#ffeeee' } },
        current: true,
      },
    ]);
    expect(rows()).toHaveLength(1);
    document
      .querySelector('.side-panel')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
    expect(stop).toHaveBeenCalled();
  });

  it('shows no list when the caller gives none', async () => {
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A1', existing: null });
    expect(document.querySelector('.cf-rules')).toBeNull();
    document
      .querySelector('.side-panel')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
  });

  it('describes each condition in words', () => {
    const style = { backgroundColor: '#ffeeee' };
    expect(describeRule({ kind: 'cellValue', operator: 'between', value1: '1', value2: '9', style })).toBe(
      'Between 1 and 9',
    );
    expect(describeRule({ kind: 'cellValue', operator: 'textContains', value1: 'ok', style })).toBe(
      'Text contains "ok"',
    );
    setLocale('ja');
    expect(describeRule({ kind: 'cellValue', operator: 'lessThan', value1: '5', style })).toBe(
      '5 より小さい',
    );
  });
});
