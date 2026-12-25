// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** How a shape or line is drawn: its figure, its fill, and its line with the dashes and heads it has. */
import { describe, expect, it } from 'vitest';
import type { SheetObject } from '../../src/core/workbook/sheet/objects';
import { shapeSvg, textAreaOf } from '../../src/ui/shape-svg';

const object = (own: Partial<SheetObject>): SheetObject => ({
  ...{ id: 'o1', name: 'Box', kind: 'rect', row: 0, col: 0, dx: 0, dy: 0, width: 100, height: 60 },
  ...own,
});
const draw = (own: Partial<SheetObject>, zoom = 1): SVGElement =>
  shapeSvg(object(own), 100 * zoom, 60 * zoom, zoom);
const attr = (svg: SVGElement, selector: string, name: string): string | null | undefined =>
  svg.querySelector(selector)?.getAttribute(name);
/** The line itself, not the wide one under it that makes it easy to pick. */
const LINE = 'path:not(.sheet-object-hit)';

describe('a shape', () => {
  it('is drawn as its figure inside its line, and mirrored', () => {
    const own = { shape: 'triangle', fill: '#ff0000', stroke: '#0000ff', strokeWidth: 2 } as const;
    const svg = draw(own);
    expect(attr(svg, 'g', 'transform')).toBe('translate(1 1)');
    expect(attr(svg, 'path', 'fill')).toBe('#ff0000');
    expect(attr(svg, 'path', 'stroke')).toBe('#0000ff');
    expect(svg.querySelector('rect')).toBeNull();
    expect(attr(draw({ ...own, flipH: true }), 'g', 'transform')).toBe('translate(99 1) scale(-1 1)');
    expect(attr(draw({ ...own, flipV: true }), 'g', 'transform')).toBe('translate(1 59) scale(1 -1)');
  });

  it('has the parts of its figure in shades of its fill', () => {
    const fills = [...draw({ shape: 'cube', fill: '#808080' }).querySelectorAll('path')].map((path) =>
      path.getAttribute('fill'),
    );
    expect(fills[0]).toBe('#808080');
    expect(new Set(fills).size).toBeGreaterThan(2);
    expect(fills[fills.length - 1]).toBe('none');
    const empty = [...draw({ shape: 'cube', fill: 'none' }).querySelectorAll('path')];
    expect(empty.every((path) => path.getAttribute('fill') === 'none')).toBe(true);
  });

  it('is drawn as an outline of its own', () => {
    const svg = draw({ outline: [{ d: 'M0 0L1 1L0 1Z' }], stroke: 'none' });
    expect(attr(svg, 'path', 'd')).toBe('M0 0L100 60L0 60Z');
  });

  it('is filled with a gradient that each picture has under a name of its own', () => {
    const stops = [
      { at: 0, color: '#ff0000' },
      { at: 1, color: '#0000ff' },
    ];
    const [one, two] = [
      { angle: 90, stops },
      { center: { x: 0, y: 0 }, stops },
    ].map((fillGradient) => draw({ fill: '#ff0000', fillGradient }));
    const [first, second] = [attr(one, 'linearGradient', 'id'), attr(two, 'radialGradient', 'id')];
    expect(first).not.toBe(second);
    expect(attr(one, 'rect', 'fill')).toBe(`url(#${first})`);
    expect(attr(two, 'rect', 'fill')).toBe(`url(#${second})`);
    expect([...one.querySelectorAll('stop')].map((stop) => stop.getAttribute('stop-color'))).toEqual([
      '#ff0000',
      '#0000ff',
    ]);
    // From the top to the bottom.
    expect(Number(attr(one, 'linearGradient', 'y2'))).toBeCloseTo(60);
    expect(draw({ fill: 'none', fillGradient: { angle: 0, stops } }).querySelector('defs')).toBeNull();
  });

  it('has its text where the figure has room for it', () => {
    expect(textAreaOf(object({}), 100, 60)).toEqual([0, 0, 100, 60]);
    const [left, top, right, bottom] = textAreaOf(object({ shape: 'rtTriangle' }), 100, 60);
    expect([left, bottom].every((at) => at > 0) && right < 100 && top > 0).toBe(true);
    // Mirrored, the room is on the other side.
    const mirrored = textAreaOf(object({ shape: 'rtTriangle', flipH: true }), 100, 60);
    expect(mirrored.map(Math.round)).toEqual([100 - right, top, 100 - left, bottom].map(Math.round));
  });
});

describe('a line', () => {
  it('goes from corner to corner, with gaps as long as it is wide', () => {
    const svg = draw({ kind: 'line', strokeWidth: 2, dash: 'dot' }, 2);
    expect(attr(svg, LINE, 'd')).toBe('M0 0L200 120');
    expect(attr(svg, LINE, 'stroke-dasharray')).toBe('4 8');
    expect(attr(draw({ kind: 'line', flipV: true }), LINE, 'd')).toBe('M0 60L100 0');
  });

  it('takes the way of its form, and bends elsewhere when mirrored', () => {
    const own: Partial<SheetObject> = { kind: 'line', shape: 'bentConnector3', handles: [25_000] };
    expect(attr(draw(own), LINE, 'd')).toBe('M0 0L25 0L25 60L100 60');
    expect(attr(draw({ ...own, flipH: true }), LINE, 'd')).toBe('M100 0L75 0L75 60L0 60');
    expect(attr(draw({ kind: 'line', shape: 'curvedConnector3' }), LINE, 'd')).toMatch(/^M0 0C.*100 60$/);
  });

  it('has the heads it is set to have, and stops short of a filled one', () => {
    const heads = (own: Partial<SheetObject>): string[] =>
      [...draw({ kind: 'arrow', ...own }).querySelectorAll('polygon, polyline, circle')].map(
        ({ tagName }) => tagName,
      );
    expect(heads({})).toEqual(['polygon']);
    expect(heads({ startHead: 'oval', endHead: 'open' })).toEqual(['circle', 'polyline']);
    expect(heads({ startHead: 'stealth', endHead: 'none' })).toEqual(['polygon']);
    expect(heads({ kind: 'line' })).toEqual([]);
    expect(attr(draw({ kind: 'arrow', endHead: 'open' }), LINE, 'd')).toBe('M0 0L100 60');
    expect(attr(draw({ kind: 'arrow' }), LINE, 'd')).not.toContain('L100 60');
  });

  it('is drawn without a length too', () => {
    const svg = shapeSvg(object({ kind: 'arrow', startHead: 'triangle' }), 0, 0, 1);
    expect(svg.outerHTML).not.toContain('NaN');
  });
});
