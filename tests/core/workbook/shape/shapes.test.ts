// SPDX-License-Identifier: MIT
/** The figures a shape can have, drawn from their size and the values of their handles. */
import { describe, expect, it } from 'vitest';
import {
  drawShape,
  handleNames,
  handlesFor,
  handlesOf,
  isLineForm,
  isShapeForm,
  LINE_FORMS,
  outlineValid,
  routeLine,
  scaleOutline,
  SHAPE_GROUPS,
  type ShapeForm,
} from '../../../../src/core/workbook/shape';

const FORMS = SHAPE_GROUPS.flatMap(({ forms }) => forms);
/** Path data as a browser reads it: known commands, each with numbers it can use. */
const DATA = /^M(?:[MLQCAZ]|-?\d+(?:\.\d+)?|[ ,])+$/;

/** The points a path goes through, those that shape its curves left out. */
function pointsOf(data: string): Array<[x: number, y: number]> {
  return [...data.matchAll(/([MLQCA])([^MLQCAZ]*)/g)].map(([, , numbers]) => {
    const all = numbers.trim().split(/[ ,]+/).map(Number);
    return [all[all.length - 2], all[all.length - 1]];
  });
}

const boxOf = (data: readonly string[]): number[] => {
  const points = data.flatMap(pointsOf);
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const dataOf = (form: ShapeForm, w: number, h: number, handles?: number[]): string[] =>
  drawShape(form, w, h, handles).parts.map(({ d }) => d);

describe('the figures of shapes', () => {
  it('has each name once, and knows no other', () => {
    expect(new Set(FORMS).size).toBe(FORMS.length);
    expect(FORMS.every(isShapeForm)).toBe(true);
    expect(LINE_FORMS.every(isLineForm)).toBe(true);
    // Plain ones are kinds of their own, and a name is never one of an object in the language.
    for (const name of ['rect', 'ellipse', 'line', 'toString', '__proto__', '', 1, undefined]) {
      expect(isShapeForm(name)).toBe(false);
      expect(isLineForm(name)).toBe(false);
    }
  });

  it.each(FORMS)('draws %s at any size and with any handles', (form) => {
    const usual = handlesOf(form);
    const values = [undefined, ...[0, -1e9, 1e9, 50_000, 1].map((value) => usual.map(() => value))];
    for (const [w, h] of [
      [120, 80],
      [80, 120],
      [1, 1],
      [0, 0],
      [2000, 3],
    ]) {
      for (const handles of values) {
        const { parts, text } = drawShape(form, w, h, handles);
        expect(parts.length).toBeGreaterThan(0);
        for (const { d } of parts) {
          expect(d).toMatch(DATA);
        }
        expect(Object.values(text ?? {}).every(Number.isFinite)).toBe(true);
      }
    }
  });

  it('draws them again at another size, not stretched', () => {
    const corner = (w: number, h: number): string => dataOf('roundRect', w, h)[0];
    // The corners stay round: a sixth of the shorter side.
    expect(corner(120, 60)).toContain('10');
    expect(boxOf([corner(120, 60)])).toEqual([0, 0, 120, 60]);
    expect(boxOf(dataOf('triangle', 100, 50))).toEqual([0, 0, 100, 50]);
    expect(pointsOf(dataOf('triangle', 100, 50, [0])[0])).toContainEqual([0, 0]);
  });

  it('follows the handles: the head and the shaft of an arrow', () => {
    // The shaft is half as high as the arrow, and the head as long as half of the shorter side.
    expect(pointsOf(dataOf('rightArrow', 100, 40)[0])).toEqual(
      expect.arrayContaining([
        [0, 10],
        [80, 10],
        [80, 0],
        [100, 20],
        [80, 40],
        [80, 30],
        [0, 30],
      ]),
    );
    expect(pointsOf(dataOf('rightArrow', 100, 40, [100_000, 100_000])[0])).toEqual(
      expect.arrayContaining([
        [0, 0],
        [60, 0],
        [100, 20],
      ]),
    );
  });

  it('routes the lines from corner to corner', () => {
    for (const form of LINE_FORMS) {
      const { start, pieces } = routeLine(form, 100, 60);
      expect(start).toEqual([0, 0]);
      expect(pieces[pieces.length - 1].slice(-1)).toEqual([[100, 60]]);
      expect(pieces.flat(2).every(Number.isFinite)).toBe(true);
    }
    expect(routeLine('bentConnector3', 100, 60, [25_000]).pieces).toEqual([
      [[25, 0]],
      [[25, 60]],
      [[100, 60]],
    ]);
  });

  it('keeps only handles that were moved', () => {
    const usual = handlesOf('rightArrow');
    expect(usual).toEqual([50_000, 50_000]);
    expect(handlesFor('rightArrow', [])).toBeUndefined();
    expect(handlesFor('rightArrow', usual)).toBeUndefined();
    expect(handlesFor('rightArrow', [undefined, 20_000])).toEqual([50_000, 20_000]);
    expect(handleNames('roundRect')).toEqual(['adj']);
    expect(handleNames('rightArrow')).toEqual(['adj1', 'adj2']);
    expect(handleNames('bentConnector3')).toEqual(['adj1']);
    expect(handleNames('cloud')).toEqual([]);
  });
});

describe('figures drawn freely', () => {
  it('stretches the points and nothing else', () => {
    const outline = [
      { d: 'M0 0L1 0.25C1 0.5 0.5 1 0 1Z' },
      { d: 'M0 0L1 1', fill: 'none' as const, stroke: false as const },
    ];
    expect(outlineValid(outline)).toBe(true);
    expect(scaleOutline(outline, 200, 40).parts).toEqual([
      { d: 'M0 0L200 10C200 20 100 40 0 40Z' },
      { d: 'M0 0L200 40', fill: 'none', stroke: false },
    ]);
  });

  it.each([
    ['nothing', []],
    ['an empty part', [{ d: '' }]],
    ['one that does not start with a move', [{ d: 'L1 1' }]],
    ['something that is no path', [{ d: 'M0 0"/><script>' }]],
    ['a number it cannot use', [{ d: 'M0 NaN' }]],
    ['a command it does not know', [{ d: 'M0 0A1 1 0 0 0 1 1' }]],
    ['a fill it does not know', [{ d: 'M0 0L1 1', fill: 'url(#a)' }]],
    ['more parts than any figure has', Array.from({ length: 101 }, () => ({ d: 'M0 0L1 1' }))],
    ['more curves than any figure has', [{ d: `M0 0${'L1 1'.repeat(60_000)}` }]],
    ['no data', [{}]],
  ])('refuses %s', (_, outline) => {
    expect(outlineValid(outline as Parameters<typeof outlineValid>[0])).toBe(false);
  });
});
