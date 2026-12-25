// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Fills and lines CSS has no property for: patterns, gradients, dashes and lines through a cell. */
import { describe, expect, it } from 'vitest';
import { FILL_PATTERNS } from '../../../src/core/workbook/cell/fill';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import { dashPattern } from '../../../src/core/workbook/cell/line-dash';
import type { SparklinePicture } from '../../../src/core/workbook/sparkline/picture';
import { dashLayer, drawings, fillLayers } from '../../../src/ui/cell/layers';

describe('the layers of a fill', () => {
  it('are none for one color', () => {
    expect(fillLayers(null)).toEqual([]);
    expect(fillLayers({ backgroundColor: '#ff0000' })).toEqual([]);
  });

  it('are a tile of the pattern color for every pattern, each its own', () => {
    const drawn = FILL_PATTERNS.map((fillPattern) =>
      fillLayers({ backgroundColor: '#ffffff', fillPattern, patternColor: '#123456' }),
    );
    for (const layers of drawn) {
      expect(layers.length).toBeGreaterThan(0);
      expect(layers.every((layer) => layer.image.includes('#123456') && layer.repeat === 'repeat')).toBe(
        true,
      );
    }
    expect(new Set(drawn.map((layers) => JSON.stringify(layers))).size).toBe(FILL_PATTERNS.length);
  });

  it('are the gradient, turned as in the file', () => {
    const stops = [
      { at: 0, color: '#ff0000' },
      { at: 1, color: '#0000ff' },
    ];
    expect(fillLayers({ fillGradient: { angle: 90, stops } })[0].image).toBe(
      'linear-gradient(180deg, #ff0000 0%, #0000ff 100%)',
    );
    expect(fillLayers({ fillGradient: { center: { x: 0.5, y: 0 }, stops } })[0].image).toBe(
      'radial-gradient(farthest-corner at 50% 0%, #ff0000 0%, #0000ff 100%)',
    );
  });
});

describe('a line of dashes', () => {
  const line = { color: '#112233', lineStyle: 'dashed', width: 'thin' } as const;

  it('is drawn and left out in turn, longer on a thick line', () => {
    expect(dashPattern({ ...line, lineStyle: 'solid' })).toEqual([]);
    const thin = dashPattern(line);
    expect(dashPattern({ ...line, width: 'thick' }).every((length, i) => length > thin[i])).toBe(true);
    expect(dashPattern({ ...line, dash: 'dashDotDot' })).toHaveLength(6);
  });

  it('runs along its side of the cell', () => {
    expect(dashLayer('borderTop', line)).toMatchObject({ position: '0 0', size: '100% 1px' });
    expect(dashLayer('borderRight', line)).toMatchObject({ position: '100% 0', size: '1px 100%' });
    expect(dashLayer('borderTop', line).image).toMatch(/^repeating-linear-gradient\(90deg, #112233 0px/);
    expect(dashLayer('borderLeft', line).image).toMatch(/^repeating-linear-gradient\(180deg/);
    expect(dashLayer('borderTop', { ...line, dash: 'slantDashDot' }).image).toMatch(/\(135deg/);
  });
});

describe('the lines through a cell', () => {
  const diagonalNode = (style: CellStyle): SVGElement | undefined => drawings(style)[0];
  const lines = (style: CellStyle): string[] =>
    [...(diagonalNode(style)?.querySelectorAll('line') ?? [])].map(
      (l) => `${l.getAttribute('y1')} ${l.getAttribute('y2')}`,
    );

  it('rise, fall, or do both', () => {
    expect(diagonalNode({ borderTop: '#000000' })).toBeUndefined();
    expect(lines({ borderDiagonal: '#000000', diagonal: 'up' })).toEqual(['100% 0']);
    expect(lines({ borderDiagonal: '#000000', diagonal: 'down' })).toEqual(['0 100%']);
    expect(lines({ borderDiagonal: '#000000', diagonal: 'both' })).toHaveLength(2);
  });

  it('are two for a double line, and dashed for a dashed one', () => {
    expect(lines({ borderDiagonal: '#000000', diagonal: 'up', borderDiagonalStyle: 'double' })).toHaveLength(
      2,
    );
    const dashed = diagonalNode({
      borderDiagonal: '#000000',
      diagonal: 'up',
      borderDiagonalStyle: 'dashed',
    })!;
    expect(dashed.querySelector('line')!.getAttribute('stroke-dasharray')).toBe('4 3');
    expect(dashed.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('the small chart in a cell', () => {
  const picture: SparklinePicture = {
    lines: [
      [
        [0, 1],
        [0.5, 0],
      ],
      [[1, 0.25]],
    ],
    dots: [{ x: 0.5, y: 0, color: '#ff0000' }],
    bars: [{ x: 0.1, y: 0.5, width: 0.2, height: 0.5, color: '#00ff00' }],
    axis: { y: 0.75, color: '#808080' },
    color: '#0000ff',
    width: 0.75,
  };
  const drawn = (own: SparklinePicture | null): SVGElement | undefined =>
    drawings({ sparkline: () => own })[0];

  it('is as large as the cell, with lines as wide as the zoom says', () => {
    const svg = drawn(picture)!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect([...svg.querySelectorAll('polyline')].map((line) => line.getAttribute('points'))).toEqual([
      '0,1000 500,0',
      '1000,250',
    ]);
    expect(svg.querySelector('polyline')!.style.strokeWidth).toBe('calc(1px * var(--sheet-zoom, 1))');
    expect(svg.querySelector('rect')!.getAttribute('width')).toBe('20%');
    const [axis, dot] = svg.querySelectorAll('line');
    expect([axis.getAttribute('y1'), axis.getAttribute('stroke')]).toEqual(['75%', '#808080']);
    expect([dot.getAttribute('x1'), dot.getAttribute('stroke')]).toEqual(['50%', '#ff0000']);
  });

  it('is not there when there is nothing to show', () => {
    expect(drawn(null)).toBeUndefined();
  });
});
