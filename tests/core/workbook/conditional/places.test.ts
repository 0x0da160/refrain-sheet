// SPDX-License-Identifier: MIT
/** Conditional formatting rules when rows and columns come, go and move, and worksheets get another name. */
import { describe, expect, it } from 'vitest';
import {
  type CellConditionalFormat,
  type ConditionalFormatRule,
  formatPlaces,
} from '../../../../src/core/workbook/conditional/rule';
import { placedOn } from '../../../../src/core/workbook/rules/area';
import type { PrintArea } from '../../../../src/core/print-layout';
import { printAreaToText } from '../../../../src/core/workbook/print-area';
import { readAreas } from '../../../../src/core/interchange/xlsx/area';

const style = { backgroundColor: '#ff0000' };

const on = (ranges: string, rule: ConditionalFormatRule, more = {}): CellConditionalFormat =>
  placedOn({ top: 0, left: 0, bottom: 0, right: 0, rule, ...more }, readAreas(ranges))!;
const formula = (ranges: string, text: string, more = {}): CellConditionalFormat =>
  on(ranges, { kind: 'formula', formula: text, style }, more);

/** The ranges and formulas of `rules`, as a person writes them. */
const written = (rules: readonly CellConditionalFormat[]): string[] =>
  rules.map(({ areas, rule, ...box }) => {
    const ranges = (areas ?? [box]).map((area: PrintArea) => printAreaToText(area)).join(' ');
    return `${ranges} ${'formula' in rule ? rule.formula : rule.kind}`;
  });

describe('the ranges and formulas of a rule', () => {
  it('make room for rows and columns, one cell of it or not', () => {
    const rules = [formula('B2:B5', '=B2>$D$9'), formula('A1 C7:C9', '=A1=1')];
    expect(written(formatPlaces.afterInsert(rules, 'S', 'row', 0, 2))).toEqual([
      ...['B4:B7 =B4>$D$11', 'A3:A3 C9:C11 =A3=1'],
    ]);
    expect(written(formatPlaces.afterInsert(rules, 'S', 'row', 3, 1))).toEqual([
      ...['B2:B6 =B2>$D$10', 'A1:A1 C8:C10 =A1=1'],
    ]);
    expect(written(formatPlaces.afterInsert(rules, 'S', 'col', 1, 1))).toEqual([
      ...['C2:C5 =C2>$E$9', 'A1:A1 D7:D9 =A1=1'],
    ]);
  });

  it('lose the rows and columns that are gone', () => {
    const rules = [formula('B2:B5', '=B2>$D$9'), formula('B2:B2', '=B2=1')];
    // The formula is for the first cell that is left.
    expect(written(formatPlaces.afterDelete(rules, 'S', 'row', 0, 2))).toEqual(['B1:B3 =B1>$D$7']);
    expect(written(formatPlaces.afterDelete(rules, 'S', 'row', 8, 1))).toEqual([
      'B2:B5 =B2>#REF!',
      'B2:B2 =B2=1',
    ]);
    expect(written(formatPlaces.afterDelete(rules, 'S', 'col', 1, 1))).toEqual([]);
  });

  it('keep what the other cells of the rule refer to where only the first one lost it', () => {
    // Each cell is compared with the one below; the one below the first is gone.
    const rules = [formula('B2:B9', '=B2>B3'), formula('B2:B3', '=B2>B4')];
    expect(written(formatPlaces.afterDelete(rules, 'S', 'row', 2, 1))).toEqual([
      'B2:B8 =B2>B3',
      'B2:B2 =B2>B3',
    ]);
    expect(written(formatPlaces.afterDelete(rules, 'S', 'row', 3, 1))).toEqual([
      'B2:B8 =B2>B3',
      'B2:B3 =B2>B3',
    ]);
    expect(written(formatPlaces.afterDelete([formula('B2:G2', '=B2>D2')], 'S', 'col', 3, 1))).toEqual([
      'B2:F2 =B2>D2',
    ]);
  });

  it('go with rows and columns that move', () => {
    const rules = [formula('B2:B3', '=B2>$A2'), formula('D8:D8', '=B2+D8')];
    expect(written(formatPlaces.afterMove(rules, 'S', 'row', 1, 2, 6))).toEqual([
      ...['B5:B6 =B5>$A5', 'D8:D8 =B5+D8'],
    ]);
    expect(written(formatPlaces.afterMove(rules, 'S', 'row', 7, 1, 0))).toEqual([
      ...['B3:B4 =B3>$A3', 'D1:D1 =B3+D1'],
    ]);
    expect(written(formatPlaces.afterMove(rules, 'S', 'col', 1, 1, 4))).toEqual([
      ...['D2:D3 =D2>$A2', 'C8:C8 =D2+C8'],
    ]);
  });

  it('grow with rows that are added below, for a rule that goes on to the end', () => {
    const rules = [formula('B1:B9', '=B1=1', { toEnd: true }), formula('B1:B9', '=B1=1')];
    expect(written(formatPlaces.afterInsert(rules, 'S', 'row', 9, 1))).toEqual([
      'B1:B10 =B1=1',
      'B1:B9 =B1=1',
    ]);
  });

  it('leave alone what is on another worksheet', () => {
    const rules = [formula('B2:B3', '=Other!A9>S!A9+$C9')];
    expect(written(formatPlaces.afterInsert(rules, 's', 'row', 5, 1))).toEqual([
      'B2:B3 =Other!A9>S!A10+$C10',
    ]);
  });

  it('are followed in values and limits too, and rules without any stay the same', () => {
    const rules: CellConditionalFormat[] = [
      on('A1:A3', { kind: 'compare', operator: 'between', value1: '=B1', value2: '5', style }),
      on('A1:A3', { kind: 'text', operator: 'contains', text: '=B2', style }),
      on('A1:A3', {
        kind: 'iconSet',
        set: '3Flags',
        limits: [
          { type: 'formula', value: '=$B$1' },
          { type: 'number', value: '7' },
        ],
      }),
    ];
    const after = formatPlaces.afterInsert(rules, 'S', 'row', 0, 1).map(({ rule }) => rule);
    expect(after[0]).toMatchObject({ value1: '=B2', value2: '5' });
    expect(after[1]).toMatchObject({ text: '=B3' });
    expect(after[2]).toMatchObject({ limits: [{ value: '=$B$2' }, { value: '7' }] });
    expect(formatPlaces.withFormulas(rules, (text) => text)).toBe(rules);
    const renamed = formatPlaces.withFormulas(rules, (text) => text.replace('B2', 'New!B2'));
    expect(renamed[0]).toBe(rules[0]);
    expect(renamed[1].rule).toMatchObject({ text: '=New!B2' });
  });
});
