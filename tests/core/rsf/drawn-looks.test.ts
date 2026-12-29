// SPDX-License-Identifier: MIT
/**
 * What a `.rsf` file may hold as the fills, the shadow, the table and the axes
 * of drawn objects, and as the picture behind cells
 * (knowledge/formats/rsf/json-document.md). The fixture `v2/drawn-looks.rsf`
 * has one of each.
 */
import { describe, expect, it } from 'vitest';
import { decodeRsfWorkbook, encodeRsfWorkbook, type RsfWorksheetData } from '../../../src/core/rsf/codec';
import type { ChartSpec } from '../../../src/core/workbook/sheet/charts';
import type { SheetObject } from '../../../src/core/workbook/sheet/objects';
import { png } from '../../support/xlsx-drawings';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';

const PLACE = { row: 0, col: 0, dx: 0, dy: 0, width: 30, height: 20 };
const BOX: SheetObject = { id: 'o1', name: 'Box', kind: 'rect', fill: '#112233', ...PLACE };
const CHART: ChartSpec = { type: 'bar', data: { categories: ['a'], series: [{ name: 'S', values: [1] }] } };
const STRIPES = { pattern: 'dkHorz', back: '#ffffff' };

type Tree = Record<string, unknown>;

/** What is read of a file with one object, or why it is refused, once `change` had its way with the JSON. */
function read(object: SheetObject, change: (own: Tree) => void): RsfWorksheetData | string {
  const tree = rsfTree(
    encodeRsfWorkbook({
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [{ id: 's1', name: 'S', rowCount: 3, columnCount: 3, cells: [], objects: [object] }],
      images: [{ id: 'p1', type: 'image/png', bytes: png(4) }],
    }),
  );
  change((tree.sheets[0] as unknown as { objects: Tree[] }).objects[0]);
  const decoded = decodeRsfWorkbook(rsfFromTree(tree));
  return decoded.ok ? decoded.data.sheets[0] : decoded.error;
}

const ofShape = (own: Tree): unknown => {
  const sheet = read(BOX, (object) => Object.assign(object, own));
  return typeof sheet === 'string' ? sheet : sheet.objects![0];
};
const ofChart = (own: Tree): unknown => {
  const sheet = read({ id: 'o1', name: 'Chart', kind: 'chart', ...PLACE, chart: CHART }, ({ chart }) =>
    Object.assign(chart as Tree, own),
  );
  return typeof sheet === 'string' ? sheet : sheet.objects![0].chart;
};

const SHADOW = { color: '#000000', clear: 50, blur: 4, distance: 3, angle: 45 };

describe('the looks of drawn objects in an .rsf file', () => {
  it('leave out what a later release says of them', () => {
    const later = { later: 1 };
    expect(ofShape({ fillPattern: { ...STRIPES, ...later }, shadow: { ...SHADOW, ...later } })).toMatchObject(
      {
        fillPattern: STRIPES,
        shadow: SHADOW,
      },
    );
    expect(ofShape({ shadow: { ...SHADOW, ...later } })).not.toHaveProperty('shadow.later');
    expect(ofChart({ table: { rows: true, ...later } })).toMatchObject({ table: { rows: true } });
    expect(ofChart({ table: { rows: true, ...later } })).not.toHaveProperty('table.later');
  });

  it.each<[string, Tree]>([
    ['a pattern the format does not have', { fillPattern: { pattern: 'stripes', back: '#ffffff' } }],
    [
      'a pattern named like a property of every object',
      { fillPattern: { pattern: 'toString', back: '#ffffff' } },
    ],
    ['a pattern on no color', { fillPattern: { pattern: 'dkHorz' } }],
    ['a pattern on a color with a name', { fillPattern: { pattern: 'dkHorz', back: 'white' } }],
    ['a pattern that is a text', { fillPattern: 'dkHorz' }],
    ['a shadow without a color', { shadow: { ...SHADOW, color: undefined } }],
    ['a shadow in capital letters', { shadow: { ...SHADOW, color: '#ABCDEF' } }],
    ['a shadow that is more than clear', { shadow: { ...SHADOW, clear: 101 } }],
    ['a shadow too far away', { shadow: { ...SHADOW, distance: 268 } }],
    ['a shadow with an edge too wide', { shadow: { ...SHADOW, blur: 134 } }],
    ['a shadow turned all the way', { shadow: { ...SHADOW, angle: 360 } }],
    ['a shadow that does not turn, and says so', { shadow: { ...SHADOW, turns: false } }],
  ])('fail the file with %s', (_, own) => {
    expect(ofShape(own)).toBe('bad-shape');
  });

  it.each<[string, Tree]>([
    ['fills that are no list', { fills: STRIPES }],
    ['a fill that is a color', { fills: ['#ffffff'] }],
    ['a fill of one color', { fills: [{ angle: 0, stops: [{ at: 0, color: '#ffffff' }] }] }],
    ['more fills than a chart has colors', { fills: Array(5000).fill(null) }],
    ['a fill of a value without a color', { points: [[{ at: 0, fill: STRIPES }]] }],
    ['a card with an unknown pattern', { cardFill: { pattern: 'x', back: '#ffffff' } }],
    ['a table that is a text', { table: 'rows' }],
    ['a table with lines that are no flag', { table: { rows: 1 } }],
    ['an axis at a side with a name', { yAxis: { opposite: 'right' } }],
    ['an axis that is not at the other side, and says so', { xAxis: { opposite: false } }],
    ['labels of more series than a chart has', { dataLabels: true, labels: { own: Array(300).fill({}) } }],
    ['labels of a series at an unknown place', { dataLabels: true, labels: { own: [{ place: 'here' }] } }],
    ['labels of a series that are a text', { dataLabels: true, labels: { own: ['value'] } }],
  ])('fail the file with %s', (_, own) => {
    expect(ofChart(own)).toBe('bad-shape');
  });
});

describe('the picture behind the cells in an .rsf file', () => {
  const withBackground = (background: unknown, more: Tree = {}): unknown => {
    const tree = rsfTree(
      encodeRsfWorkbook({
        delimiter: ',',
        activeSheetId: 's1',
        sheets: [
          { id: 's1', name: 'S', rowCount: 3, columnCount: 3, cells: [], background: 'p1' },
          { id: 's2', name: 'T', kind: 'text', rowCount: 1, columnCount: 1, cells: [[0, 0, 'x']] },
        ],
        images: [{ id: 'p1', type: 'image/png', bytes: png(4) }],
      }),
    );
    Object.assign(tree.sheets[0], { background }, more);
    const decoded = decodeRsfWorkbook(rsfFromTree(tree));
    return decoded.ok ? decoded.data.sheets[0].background : decoded.error;
  };

  it('is the id of one the file holds', () => {
    expect(withBackground('p1')).toBe('p1');
    expect(withBackground(undefined)).toBeUndefined();
  });

  it.each([
    ['one it does not hold', 'p2', {}],
    ['no text', 1, {}],
    ['no id', '../p1', {}],
    ['one behind a text', 'p1', { kind: 'text' }],
  ])('fails the file with %s', (_, background, more) => {
    expect(withBackground(background, more)).toBe('bad-shape');
  });
});
