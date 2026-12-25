// SPDX-License-Identifier: MIT
/**
 * A worksheet's `conditionalFormats` key in `.rsf`
 * (`src/core/rsf/conditional-formats.ts`,
 * knowledge/formats/rsf/json-document.md#conditional-formats): what the
 * writer spells, what the reader refuses, the rules it skips so a later
 * release can add kinds, and the file a release before the key reads.
 */
import { describe, expect, it } from 'vitest';
import {
  decodeRsfWorkbook,
  encodeRsfWorkbook,
  type RsfWorkbookData,
  type RsfWorksheetData,
} from '../../../src/core/rsf/codec';
import { RsfDocument } from '../../../src/core/rsf/document';
import {
  MAX_CONDITIONAL_FORMAT_RULES,
  type CellConditionalFormat,
} from '../../../src/core/workbook/conditional/rule';
import { MAX_OPERAND_LENGTH } from '../../../src/core/workbook/rules/operand';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';

const sheet: RsfWorksheetData = {
  id: 's1',
  name: 'Sheet1',
  rowCount: 40,
  columnCount: 4,
  cells: [
    [1, 2, '120'],
    [2, 2, '80'],
  ],
};

const formats: CellConditionalFormat[] = [
  {
    top: 1,
    left: 2,
    bottom: 39,
    right: 2,
    stop: true,
    rule: {
      kind: 'compare',
      numbersOnly: true,
      operator: 'greaterThan',
      value1: '100',
      style: { backgroundColor: '#fde2e1' },
    },
  },
  {
    top: 1,
    left: 2,
    bottom: 39,
    right: 2,
    stop: true,
    rule: {
      kind: 'compare',
      numbersOnly: true,
      operator: 'between',
      value1: '10',
      value2: '20',
      style: { backgroundColor: '#ffffff', textColor: '#000000' },
    },
  },
  {
    top: 1,
    left: 0,
    bottom: 39,
    right: 0,
    stop: true,
    rule: { kind: 'repeat', which: 'duplicate', style: { textColor: '#b42318' } },
  },
  {
    top: 1,
    left: 1,
    bottom: 1,
    right: 1,
    stop: true,
    rule: { kind: 'text', operator: 'contains', text: '至急', style: { textColor: '#b42318' } },
  },
  {
    top: 1,
    left: 3,
    bottom: 39,
    right: 3,
    stop: true,
    rule: {
      kind: 'colorScale',
      stops: [
        { type: 'min', color: '#ffffff' },
        { type: 'max', color: '#2e7d32' },
      ],
    },
  },
];

/** What only the later kinds of rule can say. */
const later: CellConditionalFormat[] = [
  {
    ...{ top: 0, left: 0, bottom: 5, right: 3 },
    areas: [
      { top: 0, left: 0, bottom: 1, right: 0 },
      { top: 4, left: 2, bottom: 5, right: 3 },
    ],
    toEnd: true,
    rule: { kind: 'repeat', which: 'duplicate', style: { bold: false, strike: true } },
  },
  ...[
    { kind: 'compare', operator: 'notBetween', value1: '=B1', value2: '2026-01-01', style: {} } as const,
    {
      kind: 'compare',
      operator: 'greaterThan',
      value1: '5',
      style: { textColor: '#112233', borderTop: '#445566', borderTopWidth: 'medium' },
    } as const,
    { kind: 'text', operator: 'endsWith', text: '=$B$1', style: { italic: true } } as const,
    { kind: 'content', holds: 'notError', style: { fillPattern: 'gray125' } } as const,
    { kind: 'period', period: 'lastWeek', style: { backgroundColor: '#ffffff' } } as const,
    { kind: 'repeat', which: 'unique', style: { backgroundColor: '#ffffff' } } as const,
    { kind: 'rank', from: 'bottom', count: 10, percent: true, style: { underline: true } } as const,
    { kind: 'average', side: 'below', equal: true, style: { textColor: '#000000' } } as const,
    { kind: 'average', side: 'above', deviations: 2, style: { textColor: '#000000' } } as const,
    {
      kind: 'formula',
      formula: '=MOD(ROW(),2)=0',
      style: { numberFormat: { kind: 'percent', decimals: 1, thousands: false } },
    } as const,
  ].map((rule) => ({ top: 1, left: 1, bottom: 2, right: 2, rule })),
  {
    ...{ top: 1, left: 1, bottom: 2, right: 2 },
    rule: {
      kind: 'colorScale',
      stops: [
        { type: 'min', color: '#ff0000' },
        { type: 'percentile', value: '50', color: '#ffff00' },
        { type: 'max', color: '#00ff00' },
      ],
    },
  },
  {
    ...{ top: 1, left: 1, bottom: 2, right: 2 },
    rule: {
      kind: 'dataBar',
      min: { type: 'auto' },
      max: { type: 'formula', value: '=$A$1' },
      color: '#0000ff',
    },
  },
  {
    ...{ top: 1, left: 1, bottom: 2, right: 2 },
    rule: {
      ...({ kind: 'dataBar', min: { type: 'min' }, max: { type: 'max' }, color: '#0000ff' } as const),
      ...({
        gradient: true,
        border: '#000001',
        negativeColor: '#000002',
        negativeBorder: '#000003',
      } as const),
      ...({ axis: 'middle', axisColor: '#000004', fromRight: true, barOnly: true } as const),
      ...{ shortest: 10, longest: 90 },
    },
  },
  {
    ...{ top: 1, left: 1, bottom: 2, right: 2 },
    rule: {
      kind: 'iconSet',
      set: '3Arrows',
      limits: [
        { type: 'percent', value: '33', above: true },
        { type: 'number', value: '67' },
      ],
      reverse: true,
      iconOnly: true,
      icons: [null, { set: '5Boxes', index: 4 }, { set: '3Arrows', index: 2 }],
    },
  },
];

const withFormats = (rules: CellConditionalFormat[] = formats): RsfWorkbookData => ({
  delimiter: ',',
  activeSheetId: 's1',
  sheets: [{ ...sheet, conditionalFormats: rules }],
});

/** The JSON tree of a file with `formats`, for building files a writer never would. */
const tree = () => rsfTree(encodeRsfWorkbook(withFormats()));

function decodeWith(entries: unknown, change?: (sheet: Record<string, unknown>) => void) {
  const t = tree();
  t.sheets[0].conditionalFormats = entries;
  change?.(t.sheets[0]);
  return decodeRsfWorkbook(rsfFromTree(t));
}

describe('.rsf conditionalFormats: writing and reading', () => {
  it('round-trips every kind of rule, in order, rules on the same range included', () => {
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(withFormats()));
    expect(decoded.ok && decoded.data.sheets[0].conditionalFormats).toEqual(formats);
  });

  it('writes each rule as its A1 range and the rule, lowercase colors, value2 only for between', () => {
    const upper = withFormats([
      {
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        stop: true,
        rule: {
          kind: 'compare',
          numbersOnly: true,
          operator: 'equal',
          value1: '5',
          value2: 'stale',
          style: { textColor: '#ABCDEF' },
        },
      },
      {
        top: 0,
        left: 1,
        bottom: 2,
        right: 2,
        stop: true,
        rule: {
          kind: 'colorScale',
          stops: [
            { type: 'min', color: '#FFFFFF' },
            { type: 'max', color: '#000000' },
          ],
        },
      },
    ]);
    expect(rsfTree(encodeRsfWorkbook(upper)).sheets[0].conditionalFormats).toEqual([
      {
        range: 'A1:A1',
        rule: { kind: 'cellValue', operator: 'equal', value1: '5', style: { textColor: '#abcdef' } },
      },
      { range: 'B1:C3', rule: { kind: 'colorScale', minColor: '#ffffff', maxColor: '#000000' } },
    ]);
  });

  it('round-trips the later kinds, several ranges, and rules that do not stop the others', () => {
    const file = encodeRsfWorkbook(withFormats(later));
    const decoded = decodeRsfWorkbook(file);
    expect(decoded.ok && decoded.data.sheets[0].conditionalFormats).toEqual(later);
    const entries = rsfTree(file).sheets[0].conditionalFormats as Array<Record<string, unknown>>;
    expect(entries[0]).toEqual({
      range: 'A1:D6',
      areas: ['A1:A2', 'C5:D6'],
      stop: false,
      toEnd: true,
      rule: { kind: 'repeat', which: 'duplicate', style: { strike: true, bold: false } },
    });
    // No word of the first releases for a rule that is more than they knew.
    const kinds = entries.map(({ rule }) => (rule as { kind: string }).kind);
    expect(kinds.filter((kind) => ['cellValue', 'duplicate', 'colorScale'].includes(kind))).toEqual([]);
  });

  it('writes a rule with the words of the first releases where they say all of it', () => {
    const style = { textColor: '#ff0000' };
    const kindOf = (rule: CellConditionalFormat['rule']): unknown => {
      const file = encodeRsfWorkbook(withFormats([{ top: 0, left: 0, bottom: 0, right: 0, rule }]));
      const decoded = decodeRsfWorkbook(file);
      expect(decoded.ok && decoded.data.sheets[0].conditionalFormats?.[0].rule).toEqual(rule);
      const [entry] = rsfTree(file).sheets[0].conditionalFormats as Array<{ rule: Record<string, unknown> }>;
      return [entry.rule.kind, entry.rule.operator, entry.rule.value1 ?? entry.rule.text];
    };
    const over = { kind: 'compare', operator: 'greaterThan', style } as const;
    expect(kindOf({ ...over, value1: '5', numbersOnly: true })).toEqual(['cellValue', 'greaterThan', '5']);
    expect(kindOf({ ...over, value1: '5' })).toEqual(['compare', 'greaterThan', '5']);
    expect(kindOf({ ...over, value1: '1,000', numbersOnly: true })).toEqual([
      ...['compare', 'greaterThan', '1,000'],
    ]);
    const text = { kind: 'text', operator: 'contains', style } as const;
    // Those looked for the text itself, * and ? included.
    expect(kindOf({ ...text, text: '5~*' })).toEqual(['cellValue', 'textContains', '5*']);
    expect(kindOf({ ...text, text: '5*' })).toEqual(['text', 'contains', '5*']);
    expect(kindOf({ ...text, text: '=A1' })).toEqual(['text', 'contains', '=A1']);
    expect(kindOf({ kind: 'repeat', which: 'duplicate', style: { bold: true } })).toEqual([
      ...['repeat', undefined, undefined],
    ]);
  });

  it('writes no key for a worksheet without rules, so its file is as before', () => {
    const plain = { delimiter: ',' as const, activeSheetId: 's1', sheets: [sheet] };
    expect(rsfTree(encodeRsfWorkbook(plain)).sheets[0].conditionalFormats).toBeUndefined();
    expect(rsfTree(encodeRsfWorkbook(withFormats([]))).sheets[0].conditionalFormats).toBeUndefined();
  });

  it('reads colors in any case as lowercase', () => {
    const decoded = decodeWith([
      { range: 'A1:A2', rule: { kind: 'duplicate', style: { backgroundColor: '#FFCC00' } } },
    ]);
    expect(decoded.ok && decoded.data.sheets[0].conditionalFormats?.[0].rule).toEqual({
      kind: 'repeat',
      which: 'duplicate',
      style: { backgroundColor: '#ffcc00' },
    });
  });

  it('opens a file of a release before the key with the same cells and no rules', () => {
    const t = tree();
    delete t.sheets[0].conditionalFormats;
    const decoded = decodeRsfWorkbook(rsfFromTree(t));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.sheets[0].cells).toEqual(sheet.cells);
    expect(decoded.data.sheets[0].conditionalFormats).toBeUndefined();
  });
});

describe('.rsf conditionalFormats: rules a later release may add', () => {
  it('skips a rule of an unknown kind or operator and opens the file with the rest', () => {
    const decoded = decodeWith([
      { range: 'A1:A2', rule: { kind: 'sparkle', color: '#ff0000' } },
      { range: 'A1:A2', rule: { kind: 'cellValue', operator: 'roughly', value1: '1', value2: '2' } },
      { range: 'A1:A2', rule: { kind: 'compare', operator: 'roughly', style: 1 } },
      { range: 'A1:A2', rule: { kind: 'period', period: 'nextYear', style: { bold: true } } },
      { range: 'A1:A2', rule: { kind: 'iconSet', set: '9Moons', limits: [] } },
      {
        range: 'A1:A2',
        rule: { kind: 'dataBar', min: { type: 'median' }, max: { type: 'max' }, color: '#ff0000' },
      },
      { range: 'B1:B2', rule: { kind: 'duplicate', style: { textColor: '#ff0000' } } },
    ]);
    expect(decoded.ok && decoded.data.sheets[0].conditionalFormats).toEqual([
      {
        top: 0,
        left: 1,
        bottom: 1,
        right: 1,
        stop: true,
        rule: { kind: 'repeat', which: 'duplicate', style: { textColor: '#ff0000' } },
      },
    ]);
  });

  it('ignores a key on a rule it does not know, as for any unknown key', () => {
    const decoded = decodeWith([
      {
        range: 'A1:A2',
        stopIfTrue: true,
        rule: { kind: 'duplicate', style: { textColor: '#ff0000' }, bold: true },
      },
    ]);
    expect(decoded.ok && decoded.data.sheets[0].conditionalFormats).toHaveLength(1);
  });
});

describe('.rsf conditionalFormats: what the reader refuses', () => {
  const style = { backgroundColor: '#ff0000' };
  it.each([
    ['not a list', { range: 'A1:A1' }],
    ['an entry that is not an object', ['A1:A1']],
    ['a lowercase range', [{ range: 'a1:A1', rule: { kind: 'duplicate', style } }]],
    ['a range with $', [{ range: '$A$1:A1', rule: { kind: 'duplicate', style } }]],
    ['a reversed range', [{ range: 'A2:A1', rule: { kind: 'duplicate', style } }]],
    ['a single reference', [{ range: 'A1', rule: { kind: 'duplicate', style } }]],
    ['a range outside the worksheet', [{ range: 'A1:Z99', rule: { kind: 'duplicate', style } }]],
    ['no rule', [{ range: 'A1:A1' }]],
    ['a kind that is not a string', [{ range: 'A1:A1', rule: { kind: 3, style } }]],
    ['no style', [{ range: 'A1:A1', rule: { kind: 'duplicate' } }]],
    [
      'a color that is not #rrggbb',
      [{ range: 'A1:A1', rule: { kind: 'duplicate', style: { textColor: 'red' } } }],
    ],
    [
      'a short color',
      [{ range: 'A1:A1', rule: { kind: 'colorScale', minColor: '#fff', maxColor: '#000000' } }],
    ],
    ['a missing color', [{ range: 'A1:A1', rule: { kind: 'colorScale', minColor: '#ffffff' } }]],
    [
      'a comparison with no number',
      [{ range: 'A1:A1', rule: { kind: 'cellValue', operator: 'greaterThan', value1: 'ten', style } }],
    ],
    [
      'between with no second value',
      [{ range: 'A1:A1', rule: { kind: 'cellValue', operator: 'between', value1: '1', style } }],
    ],
    [
      'a blank search text',
      [{ range: 'A1:A1', rule: { kind: 'cellValue', operator: 'textContains', value1: '  ', style } }],
    ],
    [
      'a value that is not a string',
      [{ range: 'A1:A1', rule: { kind: 'cellValue', operator: 'equal', value1: 5, style } }],
    ],
    [
      'an operator that is not a string',
      [{ range: 'A1:A1', rule: { kind: 'cellValue', value1: '5', style } }],
    ],
    [
      'a value over 2,000 characters',
      [
        {
          range: 'A1:A1',
          rule: {
            kind: 'cellValue',
            operator: 'textContains',
            value1: 'x'.repeat(MAX_OPERAND_LENGTH + 1),
            style,
          },
        },
      ],
    ],
    ['a flag that is not one', [{ range: 'A1:A1', stop: 1, rule: { kind: 'duplicate', style } }]],
    [
      'one range where several are to be',
      [{ range: 'A1:A1', areas: ['A1:A1'], rule: { kind: 'repeat', which: 'unique', style } }],
    ],
    [
      'a range that is not the one around the others',
      [{ range: 'A1:B2', areas: ['A1:A1', 'B1:B1'], rule: { kind: 'repeat', which: 'unique', style } }],
    ],
    ['a count of nothing', [{ range: 'A1:A1', rule: { kind: 'rank', from: 'top', count: 0, style } }]],
    ['a formula without =', [{ range: 'A1:A1', rule: { kind: 'formula', formula: 'A1', style } }]],
    [
      'a bar without a color',
      [{ range: 'A1:A1', rule: { kind: 'dataBar', min: { type: 'min' }, max: { type: 'max' } } }],
    ],
    [
      'fewer limits than icons need',
      [{ range: 'A1:A1', rule: { kind: 'iconSet', set: '3Flags', limits: [{ type: 'max' }] } }],
    ],
  ])('refuses %s as bad-shape', (_, entries) => {
    const decoded = decodeWith(entries);
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toBe('bad-shape');
  });

  it('refuses the key on a source worksheet', () => {
    const decoded = decodeWith([{ range: 'A1:A1', rule: { kind: 'duplicate', style } }], (s) => {
      s.kind = 'markdown';
      delete s.rows;
      delete s.cols;
      delete s.cells;
      s.lines = ['# Notes'];
    });
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toBe('bad-shape');
  });

  it('refuses more than 1,000 entries as too-large, even ones it would skip', () => {
    const entries = Array.from({ length: MAX_CONDITIONAL_FORMAT_RULES + 1 }, () => ({
      range: 'A1:A1',
      rule: { kind: 'sparkle' },
    }));
    const decoded = decodeWith(entries);
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toBe('too-large');
  });

  it('accepts exactly 1,000 rules', () => {
    const entries = Array.from({ length: MAX_CONDITIONAL_FORMAT_RULES }, () => ({
      range: 'A1:A1',
      rule: { kind: 'duplicate', style },
    }));
    expect(decodeWith(entries).ok).toBe(true);
  });
});

describe('RsfDocument: conditional formats in the saved file', () => {
  it('keeps the rules through save and open, and writes only rules that fit the worksheet', () => {
    const opened = RsfDocument.fromBytes(encodeRsfWorkbook(withFormats()), 't.rsf');
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const doc = opened.doc;
    expect(doc.conditionalFormats).toEqual(formats);
    const outside: CellConditionalFormat = {
      top: 100,
      left: 0,
      bottom: 120,
      right: 0,
      stop: true,
      rule: { kind: 'repeat', which: 'duplicate', style: { textColor: '#000000' } },
    };
    doc.setConditionalFormatsOn(undefined, [...formats, outside]);
    const again = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(again.ok && again.doc.conditionalFormats).toEqual(formats);
  });

  it('keeps the last 1,000 rules applied when a worksheet holds more', () => {
    const many: CellConditionalFormat[] = Array.from(
      { length: MAX_CONDITIONAL_FORMAT_RULES + 2 },
      (_, i) => ({
        top: i % 40,
        left: 0,
        bottom: i % 40,
        right: 0,
        stop: true,
        rule: {
          kind: 'compare',
          numbersOnly: true,
          operator: 'equal',
          value1: String(i),
          style: { textColor: '#000000' },
        },
      }),
    );
    const opened = RsfDocument.fromBytes(encodeRsfWorkbook(withFormats([])), 't.rsf');
    if (!opened.ok) throw new Error('open failed');
    opened.doc.setConditionalFormatsOn(undefined, many);
    const again = RsfDocument.fromBytes(opened.doc.toBytes(), 't.rsf');
    expect(again.ok && again.doc.conditionalFormats).toEqual(many.slice(2));
  });
});
