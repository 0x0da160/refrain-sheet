// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The Conditional Formatting panel lists every rule on the sheet under the
 * one being edited, the one that counts first at the top: its ranges, what it
 * looks for, a swatch, which one is the selected range's, and buttons to
 * change, reorder and remove it. The list follows the sheet while the panel is
 * open and stops listening when it closes.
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
    move: vi.fn((index: number, by: 1 | -1) => {
      const next = [...entries];
      next.splice(index + by, 0, ...next.splice(index, 1));
      entries = next;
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

const named = (label: string): HTMLButtonElement =>
  document.querySelector<HTMLButtonElement>(`.cf-rule button[aria-label="${label}"]`)!;

const escape = (): boolean =>
  document
    .querySelector('.side-panel')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

describe('the rule list', () => {
  it('lists each rule with its range and condition, and marks the selected range', async () => {
    const { list } = fakeList([
      {
        rangeLabel: 'A1:A9',
        rule: { kind: 'compare', operator: 'greaterThan', value1: '1000', style: { textColor: '#c00000' } },
        current: false,
      },
      {
        rangeLabel: 'B1:B9',
        rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ffeeee' } },
        current: true,
      },
      {
        rangeLabel: 'C1:C9',
        rule: {
          kind: 'colorScale',
          stops: [
            { type: 'min', color: '#ffffff' },
            { type: 'max', color: '#00aa00' },
          ],
        },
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
      `C1:C9 | ${t('dialog.conditionalFormat.kindColorScale')}`,
      `B1:B9 | ${t('dialog.conditionalFormat.kindDuplicate')} | ${t('dialog.conditionalFormat.thisRange')}`,
      'A1:A9 | Greater than 1000',
    ]);
    const swatches = Array.from(document.querySelectorAll<HTMLElement>('.cf-rule-swatch'));
    expect(swatches[2]!.style.color).toBe('rgb(192, 0, 0)');
    expect(swatches[0]!.style.backgroundImage).toContain('linear-gradient');
    escape();
    await promise;
  });

  it('clears a rule from its button, follows the sheet, and stops listening when closed', async () => {
    const { list, stop, set } = fakeList([
      {
        rangeLabel: 'A1:A9',
        rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ffeeee' } },
        current: false,
      },
    ]);
    const promise = new Dialogs().chooseConditionalFormat({
      rangeLabel: 'B1:B9',
      existing: null,
      rules: list,
    });
    const clear = named(t('dialog.conditionalFormat.removeRule', { range: 'A1:A9' }));
    clear.click();
    expect(list.remove).toHaveBeenCalledWith(0);
    expect(rows()).toEqual([]);
    expect(document.querySelector<HTMLElement>('.cf-rules .empty-state')!.hidden).toBe(false);
    set([
      {
        rangeLabel: 'B1:B9',
        rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ffeeee' } },
        current: true,
      },
    ]);
    expect(rows()).toHaveLength(1);
    escape();
    await promise;
    expect(stop).toHaveBeenCalled();
  });

  it('puts a rule before or after another one, and changes one with the form', async () => {
    const [red, blue] = ['#ff0000', '#0000ff'];
    const { list } = fakeList(
      [red, blue].map((color, i) => ({
        rangeLabel: `A${i + 1}:A9`,
        rule: { kind: 'compare', operator: 'lessThan', value1: `${i}`, style: { textColor: color } },
        current: false,
      })),
    );
    const promise = new Dialogs().chooseConditionalFormat({
      rangeLabel: 'B1:B9',
      existing: null,
      rules: list,
    });
    const label = (key: string, range: string): string => t(`dialog.conditionalFormat.${key}`, { range });
    expect(named(label('raiseRule', 'A2:A9')).disabled).toBe(true);
    expect(named(label('lowerRule', 'A1:A9')).disabled).toBe(true);
    named(label('raiseRule', 'A1:A9')).click();
    expect(list.move).toHaveBeenCalledWith(0, 1);
    expect(rows()).toEqual(['A1:A9 | Less than 0', 'A2:A9 | Less than 1']);
    named(label('editRule', 'A2:A9')).click();
    // The form is above the list, so it takes the focus.
    expect(document.activeElement?.id).toBe('cf-kind');
    const value = document.querySelector<HTMLInputElement>('#cf-value1')!;
    expect(value.value).toBe('1');
    value.value = '7';
    value.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector<HTMLButtonElement>('.side-panel .primary')!.click();
    expect(await promise).toMatchObject({
      action: 'apply',
      to: 0,
      rule: { kind: 'compare', operator: 'lessThan', value1: '7', style: { textColor: blue } },
    });
  });

  it('shows no list when the caller gives none', async () => {
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A1', existing: null });
    expect(document.querySelector('.cf-rules')).toBeNull();
    escape();
    await promise;
  });

  it('describes each condition in words', () => {
    const style = { backgroundColor: '#ffeeee' };
    expect(describeRule({ kind: 'compare', operator: 'between', value1: '1', value2: '9', style })).toBe(
      'Between 1 and 9',
    );
    expect(describeRule({ kind: 'text', operator: 'contains', text: 'ok', style })).toBe(
      'Text contains "ok"',
    );
    setLocale('ja');
    expect(describeRule({ kind: 'compare', operator: 'lessThan', value1: '5', style })).toBe('5 より小さい');
    setLocale('en');
    expect(describeRule({ kind: 'rank', from: 'top', count: 5, percent: true, style })).toBe('Top 5%');
    expect(describeRule({ kind: 'average', side: 'below', equal: true, style })).toBe(
      'Equal to or below average',
    );
    expect(describeRule({ kind: 'formula', formula: '=$A1>2', style })).toBe('Formula: =$A1>2');
  });
});
