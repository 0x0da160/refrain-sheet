// SPDX-License-Identifier: MIT
/** What color scales, data bars and icon sets make of one number. */
import { describe, expect, it } from 'vitest';
import {
  ICON_BOX,
  ICON_SET_NAMES,
  ICON_SETS,
  iconDrawing,
} from '../../../../src/core/workbook/conditional/icons';
import type {
  ColorScaleRule,
  DataBarRule,
  IconSetRule,
} from '../../../../src/core/workbook/conditional/rule';
import { barOf, colorBetween, iconFor, scaleColor } from '../../../../src/core/workbook/conditional/scale';

const scale = (...colors: string[]): ColorScaleRule => ({
  kind: 'colorScale',
  stops: colors.map((color) => ({ type: 'number', color })),
});

describe('a color scale', () => {
  it('mixes two colors, and stays with the last one beyond it', () => {
    expect(colorBetween('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(colorBetween('#000000', '#ffffff', -1)).toBe('#000000');
    expect(colorBetween('#000000', '#ffffff', 2)).toBe('#ffffff');
  });

  it('puts each number between the two stops around it', () => {
    const two = scale('#FFFFFF', '#FF0000');
    expect([0, 10, 15, 20, 99].map((n) => scaleColor(two, [10, 20], n))).toEqual([
      ...['#ffffff', '#ffffff', '#ff8080', '#ff0000', '#ff0000'],
    ]);
    const three = scale('#ff0000', '#ffff00', '#00ff00');
    expect([10, 11, 12, 21, 30].map((n) => scaleColor(three, [10, 12, 30], n))).toEqual([
      ...['#ff0000', '#ff8000', '#ffff00', '#80ff00', '#00ff00'],
    ]);
  });

  it('paints every number in the last color where all of them are the same', () => {
    expect(scaleColor(scale('#ffffff', '#ff0000'), [5, 5], 5)).toBe('#ff0000');
  });
});

describe('a data bar', () => {
  const rule = (more: Partial<DataBarRule> = {}): DataBarRule => ({
    kind: 'dataBar',
    min: { type: 'min' },
    max: { type: 'max' },
    color: '#638ec6',
    ...more,
  });
  const ends = (own: DataBarRule, low: number, high: number, values: readonly number[]): number[][] =>
    values.map((value) => {
      const { from, to } = barOf(own, low, high, value);
      return [from, to].map((n) => Math.round(n * 1000) / 1000);
    });

  it('is as long as its number between the two limits', () => {
    expect(ends(rule(), 0, 100, [0, 25, 100, 200])).toEqual([
      ...[
        [0, 0],
        [0, 0.25],
        [0, 1],
        [0, 1],
      ],
    ]);
    expect(barOf(rule(), 0, 100, 25)).toEqual({ from: 0, to: 0.25, color: '#638ec6', gradient: false });
  });

  it('keeps to the shortest and longest length of the rule, and can begin on the right', () => {
    const between = rule({ shortest: 10, longest: 90 });
    expect(ends(between, 0, 100, [0, 50, 100])).toEqual([
      ...[
        [0, 0.1],
        [0, 0.5],
        [0, 0.9],
      ],
    ]);
    expect(ends(rule({ fromRight: true }), 0, 100, [25])).toEqual([[1, 0.75]]);
  });

  it('goes the other way below 0, from a line between the two sides', () => {
    const own = rule({ negativeColor: '#ff0000', border: '#111111', negativeBorder: '#222222' });
    expect(ends(own, -50, 150, [-50, -25, 75, 150])).toEqual([
      ...[
        [0.25, 0],
        [0.25, 0.125],
        [0.25, 0.625],
        [0.25, 1],
      ],
    ]);
    expect(barOf(own, -50, 150, -25)).toMatchObject({
      color: '#ff0000',
      border: '#222222',
      axis: { at: 0.25 },
    });
    expect(barOf(own, -50, 150, 25)).toMatchObject({ color: '#638ec6', border: '#111111' });
    // Without a color of its own the bar of a number below 0 is like the others.
    expect(barOf(rule(), -50, 150, -25)).toMatchObject({ color: '#638ec6' });
  });

  it('has the line in the middle or nowhere when the rule says so', () => {
    expect(barOf(rule({ axis: 'middle', axisColor: '#333333' }), 0, 100, 50)).toMatchObject({
      from: 0.5,
      to: 0.75,
      axis: { at: 0.5, color: '#333333' },
    });
    const none = barOf(rule({ axis: 'none' }), -100, 100, 0);
    expect([none.from, none.to, none.axis]).toEqual([0, 0.5, undefined]);
  });

  it('lies on the right of the line where every number is below 0', () => {
    expect(ends(rule(), -100, -20, [-100, -60, -20])).toEqual([
      ...[
        [1, 0],
        [1, 0.5],
        [1, 1],
      ],
    ]);
  });
});

describe('an icon set', () => {
  const rule: IconSetRule = {
    kind: 'iconSet',
    set: '3Arrows',
    limits: [
      { type: 'number', value: '10' },
      { type: 'number', value: '20', above: true },
    ],
  };
  const icons = (own: IconSetRule): Array<number | null> =>
    [0, 10, 20, 21].map((n) => iconFor(own, [10, 20], n)?.index ?? null);

  it('gives each number the icon of the highest limit it reaches', () => {
    expect(icons(rule)).toEqual([0, 1, 1, 2]);
    expect(icons({ ...rule, reverse: true })).toEqual([2, 1, 1, 0]);
  });

  it('can have icons picked one by one, or none', () => {
    const picked: IconSetRule = {
      ...rule,
      icons: [null, { set: '3Flags', index: 2 }, { set: '3Signs', index: 0 }],
    };
    expect(iconFor(picked, [10, 20], 0)).toBeNull();
    expect(iconFor(picked, [10, 20], 10)).toEqual({ set: '3Flags', index: 2 });
    expect(iconFor({ ...picked, reverse: true }, [10, 20], 0)).toEqual({ set: '3Signs', index: 0 });
  });

  it('has as many drawings as its name says, each its own and inside its box', () => {
    for (const set of ICON_SET_NAMES) {
      const drawings = ICON_SETS[set].map((_, index) => iconDrawing({ set, index }));
      expect(drawings).toHaveLength(Number(set[0]));
      expect(new Set(drawings.map((drawing) => JSON.stringify(drawing))).size).toBe(drawings.length);
      for (const { path, fill, stroke } of drawings.flat()) {
        expect(fill ?? stroke).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/);
        expect(path).toMatch(/^M/);
        for (const n of path.match(/-?\d+(?:\.\d+)?/g)!.map(Number)) {
          expect(Math.abs(n)).toBeLessThanOrEqual(ICON_BOX);
        }
      }
    }
  });
});
