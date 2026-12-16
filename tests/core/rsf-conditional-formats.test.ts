// SPDX-License-Identifier: MIT
/**
 * A worksheet's `conditionalFormats` key in `.rsf`
 * (`src/core/workbook/rsf-conditional-formats.ts`,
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
} from '../../src/core/workbook/rsf-codec';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import {
  MAX_CONDITIONAL_FORMAT_RULES,
  MAX_CONDITIONAL_FORMAT_VALUE_LENGTH,
  type CellConditionalFormat,
} from '../../src/core/workbook/conditional-format';
import { rsfFromTree, rsfTree } from '../rsf-single-sheet';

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
    rule: {
      kind: 'cellValue',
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
    rule: {
      kind: 'cellValue',
      operator: 'between',
      value1: '10',
      value2: '20',
      style: { backgroundColor: '#ffffff', textColor: '#000000' },
    },
  },
  { top: 1, left: 0, bottom: 39, right: 0, rule: { kind: 'duplicate', style: { textColor: '#b42318' } } },
  {
    top: 1,
    left: 1,
    bottom: 1,
    right: 1,
    rule: { kind: 'cellValue', operator: 'textContains', value1: '至急', style: { textColor: '#b42318' } },
  },
  {
    top: 1,
    left: 3,
    bottom: 39,
    right: 3,
    rule: { kind: 'colorScale', minColor: '#ffffff', maxColor: '#2e7d32' },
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
        rule: {
          kind: 'cellValue',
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
        rule: { kind: 'colorScale', minColor: '#FFFFFF', maxColor: '#000000' },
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
      kind: 'duplicate',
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
      { range: 'A1:A2', rule: { kind: 'dataBar', color: '#ff0000' } },
      { range: 'A1:A2', rule: { kind: 'cellValue', operator: 'notBetween', value1: '1', value2: '2' } },
      { range: 'B1:B2', rule: { kind: 'duplicate', style: { textColor: '#ff0000' } } },
    ]);
    expect(decoded.ok && decoded.data.sheets[0].conditionalFormats).toEqual([
      { top: 0, left: 1, bottom: 1, right: 1, rule: { kind: 'duplicate', style: { textColor: '#ff0000' } } },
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
    ['a style with no color', [{ range: 'A1:A1', rule: { kind: 'duplicate', style: {} } }]],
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
            value1: 'x'.repeat(MAX_CONDITIONAL_FORMAT_VALUE_LENGTH + 1),
            style,
          },
        },
      ],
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

  it('refuses more than 64 entries as too-large, even ones it would skip', () => {
    const entries = Array.from({ length: MAX_CONDITIONAL_FORMAT_RULES + 1 }, () => ({
      range: 'A1:A1',
      rule: { kind: 'dataBar' },
    }));
    const decoded = decodeWith(entries);
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toBe('too-large');
  });

  it('accepts exactly 64 rules', () => {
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
      rule: { kind: 'duplicate', style: { textColor: '#000000' } },
    };
    doc.setConditionalFormatsOn(undefined, [...formats, outside]);
    const again = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(again.ok && again.doc.conditionalFormats).toEqual(formats);
  });

  it('keeps the last 64 rules applied when a worksheet holds more', () => {
    const many: CellConditionalFormat[] = Array.from(
      { length: MAX_CONDITIONAL_FORMAT_RULES + 2 },
      (_, i) => ({
        top: i % 40,
        left: 0,
        bottom: i % 40,
        right: 0,
        rule: { kind: 'cellValue', operator: 'equal', value1: String(i), style: { textColor: '#000000' } },
      }),
    );
    const opened = RsfDocument.fromBytes(encodeRsfWorkbook(withFormats([])), 't.rsf');
    if (!opened.ok) throw new Error('open failed');
    opened.doc.setConditionalFormatsOn(undefined, many);
    const again = RsfDocument.fromBytes(opened.doc.toBytes(), 't.rsf');
    expect(again.ok && again.doc.conditionalFormats).toEqual(many.slice(2));
  });
});
