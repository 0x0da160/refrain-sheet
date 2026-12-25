// SPDX-License-Identifier: MIT
/** Which conditional formatting rules a worksheet takes, whoever made them. */
import { describe, expect, it } from 'vitest';
import { validateConditionalFormat } from '../../../../src/core/workbook/conditional/check';
import type {
  CellConditionalFormat,
  ConditionalFormatRule,
} from '../../../../src/core/workbook/conditional/rule';
import { sameRules, isOnRange, placedOn } from '../../../../src/core/workbook/rules/area';
import { MAX_OPERAND_LENGTH } from '../../../../src/core/workbook/rules/operand';

const style = { backgroundColor: '#ff0000' };
const range = { top: 0, left: 0, bottom: 2, right: 0 };
const takes = (rule: ConditionalFormatRule, place: Partial<CellConditionalFormat> = {}): boolean =>
  validateConditionalFormat({ ...range, ...place, rule }, 5, 5) !== null;

const RULES: Record<string, ConditionalFormatRule[]> = {
  fine: [
    { kind: 'compare', operator: 'equal', value1: 'yes', style },
    { kind: 'compare', operator: 'greaterThan', value1: '=B1*2', numbersOnly: true, style },
    { kind: 'compare', operator: 'between', value1: '1', value2: '=NOSUCH(1)', style },
    { kind: 'text', operator: 'beginsWith', text: 'a', style },
    { kind: 'content', holds: 'blank', style },
    { kind: 'period', period: 'today', style },
    { kind: 'repeat', which: 'unique', style },
    { kind: 'rank', from: 'top', count: 1000, style },
    { kind: 'average', side: 'above', deviations: 2, style },
    // A rule that only stops the others.
    { kind: 'formula', formula: '=$A1>2', style: {} },
    {
      kind: 'colorScale',
      stops: [
        { type: 'min', color: '#ffffff' },
        { type: 'percentile', value: '50', color: '#ffff00' },
        { type: 'formula', value: '=MAX(A1:A9)', color: '#ff0000' },
      ],
    },
    { kind: 'dataBar', min: { type: 'auto' }, max: { type: 'percent', value: '90' }, color: '#0000ff' },
    { kind: 'iconSet', set: '3Arrows', limits: [{ type: 'percent', value: '33' }, { type: 'max' }] },
    {
      kind: 'iconSet',
      set: '3Arrows',
      limits: [
        { type: 'number', value: '1' },
        { type: 'number', value: '2' },
      ],
      icons: [null, { set: '5Boxes', index: 4 }, null],
    },
  ],
  wrong: [
    { kind: 'compare', operator: 'equal', value1: ' ', style },
    { kind: 'compare', operator: 'greaterThan', value1: 'abc', numbersOnly: true, style },
    { kind: 'compare', operator: 'between', value1: '1', style },
    { kind: 'text', operator: 'contains', text: '', style },
    {
      kind: 'text',
      operator: 'contains',
      text: 'x'.repeat(MAX_OPERAND_LENGTH + 1),
      style,
    },
    { kind: 'repeat', which: 'duplicate', style: { textColor: 'red' } },
    { kind: 'repeat', which: 'duplicate', style: { borderTop: 'red' } },
    { kind: 'rank', from: 'top', count: 0, style },
    { kind: 'rank', from: 'top', count: 1.5, style },
    { kind: 'rank', from: 'top', count: 101, percent: true, style },
    { kind: 'average', side: 'above', deviations: 0, style },
    { kind: 'formula', formula: 'A1>2', style },
    { kind: 'colorScale', stops: [{ type: 'min', color: '#ffffff' }] },
    {
      kind: 'colorScale',
      stops: [
        { type: 'min', color: '#ffffff' },
        { type: 'auto', color: '#ff0000' },
      ],
    },
    {
      kind: 'colorScale',
      stops: [
        { type: 'min', color: 'not-a-color' },
        { type: 'max', color: '#ff0000' },
      ],
    },
    { kind: 'dataBar', min: { type: 'number' }, max: { type: 'max' }, color: '#0000ff' },
    {
      kind: 'dataBar',
      min: { type: 'min' },
      max: { type: 'max' },
      color: '#0000ff',
      shortest: 60,
      longest: 50,
    },
    { kind: 'dataBar', min: { type: 'min' }, max: { type: 'max' }, color: '#0000ff', longest: 101 },
    { kind: 'iconSet', set: '3Arrows', limits: [{ type: 'percent', value: '33' }] },
    { kind: 'iconSet', set: 'toString' as '3Arrows', limits: [{ type: 'max' }, { type: 'max' }] },
    {
      kind: 'iconSet',
      set: '3Arrows',
      limits: [{ type: 'max' }, { type: 'max' }],
      icons: [null, { set: '3Flags', index: 3 }, null],
    },
  ],
};

describe('a rule for a worksheet', () => {
  it('is taken with values, colors and limits that make sense', () => {
    expect(RULES.fine.filter((rule) => !takes(rule))).toEqual([]);
    expect(RULES.wrong.filter((rule) => takes(rule))).toEqual([]);
  });

  it('is only taken for cells the worksheet has', () => {
    const [rule] = RULES.fine;
    expect(takes(rule, { bottom: 5 })).toBe(false);
    expect(takes(rule, { right: 5 })).toBe(false);
    expect(takes(rule, { top: 3 })).toBe(false);
    expect(takes(rule, { left: -1 })).toBe(false);
    const areas = [range, { top: 4, left: 4, bottom: 4, right: 4 }];
    expect(takes(rule, { bottom: 4, right: 4, areas })).toBe(true);
    expect(takes(rule, { bottom: 4, right: 4, areas: [...areas, { ...range, bottom: 9 }] })).toBe(false);
    expect(takes(rule, { areas: [] })).toBe(false);
  });
});

describe('the places of a rule', () => {
  const [rule] = RULES.fine;

  it('are its ranges, with the smallest range around them all beside them', () => {
    const cf = { ...range, rule, stop: true } as const;
    const two = placedOn(cf, [
      { top: 3, left: 2, bottom: 4, right: 2 },
      { top: 1, left: 3, bottom: 1, right: 4 },
    ])!;
    expect(two).toMatchObject({ top: 1, left: 2, bottom: 4, right: 4, stop: true });
    expect(isOnRange(two, two)).toBe(false);
    expect(placedOn(two, [range])).toEqual(cf);
    expect(placedOn(two, [])).toBeNull();
  });

  it('and what it does make two rules the same, whatever the order of their settings', () => {
    const cf: CellConditionalFormat = { ...range, rule };
    const other: CellConditionalFormat = {
      rule: { style: { ...style }, value1: 'yes', operator: 'equal', kind: 'compare', value2: undefined },
      ...range,
    };
    expect(sameRules([cf], [other])).toBe(true);
    expect(sameRules([cf], [{ ...cf, stop: true }])).toBe(false);
    expect(sameRules([cf], [])).toBe(false);
  });
});
