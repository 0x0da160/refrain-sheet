// SPDX-License-Identifier: MIT
/** The looks that came with spreadsheet files: patched, compared, and kept in an RSF style object. */
import { describe, expect, it } from 'vitest';
import { styleFromJson, styleToJson } from '../../../../src/core/rsf/cell-style';
import { FILL_PATTERNS, patternTile } from '../../../../src/core/workbook/cell/fill';
import {
  applyCellStylePatch,
  cellStylesEqual,
  isEmptyCellStyle,
} from '../../../../src/core/workbook/cell/style';
import { FINER_LOOKS } from '../../../support/finer-looks';

const fail = (): never => {
  throw new Error('bad-shape');
};

describe('finer looks of cells', () => {
  it.each(FINER_LOOKS.map((style) => [JSON.stringify(style), style] as const))(
    'keep %s in a file',
    (_, style) => {
      const json: unknown = JSON.parse(JSON.stringify(styleToJson(style, 'x')));
      expect(json).toEqual(style);
      expect(styleFromJson(json, 100, fail)).toEqual(style);
      expect(isEmptyCellStyle(style)).toBe(false);
      expect(FINER_LOOKS.filter((other) => cellStylesEqual(other, style))).toEqual([style]);
    },
  );

  it.each([
    [{ script: 'high' }],
    [{ fillPattern: 'solid' }],
    [{ fillGradient: { angle: 0, stops: [{ at: 0, color: '#ff0000' }] } }],
    [
      {
        fillGradient: {
          stops: [
            { at: 0, color: '#ff0000' },
            { at: 2, color: '#ff0000' },
          ],
          angle: 0,
        },
      },
    ],
    [{ borderTop: '#000000', borderTopDash: 'dashed' }],
    [{ borderDiagonal: '#000000', diagonal: 'left' }],
    [{ indent: -1 }],
    [{ rotation: 91 }],
    [{ spread: 'center' }],
    [{ wrap: 1 }],
  ])('refuses %j', (json) => {
    expect(() => styleFromJson(json, 100, fail)).toThrow('bad-shape');
  });

  it('tells a cell that does not wrap from one that does as its sheet says', () => {
    expect(cellStylesEqual({ wrap: false }, null)).toBe(false);
    expect(applyCellStylePatch({ wrap: false }, { wrap: null })).toBeNull();
  });

  it('lose what has no sense any more', () => {
    const patterned = {
      backgroundColor: '#ffffff',
      fillPattern: 'gray125',
      patternColor: '#000000',
    } as const;
    expect(applyCellStylePatch(patterned, { backgroundColor: '#ff0000' })).toEqual({
      backgroundColor: '#ff0000',
    });
    expect(applyCellStylePatch({ underline: true, doubleUnderline: true }, { underline: false })).toBeNull();
    expect(applyCellStylePatch({ spread: 'fill', indent: 2 }, { horizontalAlign: 'right' })).toEqual({
      horizontalAlign: 'right',
      indent: 2,
    });
    expect(applyCellStylePatch({ indent: 2 }, { horizontalAlign: 'center' })).toEqual({
      horizontalAlign: 'center',
    });
    const dashed = { borderTop: '#000000', borderTopStyle: 'dashed', borderTopDash: 'dashDot' } as const;
    expect(applyCellStylePatch(dashed, { borderTopStyle: 'double' })).toEqual({
      borderTop: '#000000',
      borderTopStyle: 'double',
    });
    expect(applyCellStylePatch(dashed, { borderTop: null })).toBeNull();
  });

  it('take a diagonal line as a whole', () => {
    const line = { color: '#000000', lineStyle: 'solid', width: 'medium', lines: 'up' } as const;
    const crossed = applyCellStylePatch(null, { borderDiagonal: line });
    expect(crossed).toEqual({ borderDiagonal: '#000000', borderDiagonalWidth: 'medium', diagonal: 'up' });
    expect(applyCellStylePatch(crossed, { borderDiagonal: null })).toBeNull();
  });

  it('cover as much of a pattern as its name says', () => {
    const share = (name: (typeof FILL_PATTERNS)[number]): number => {
      const { width, height, pieces } = patternTile(name);
      return pieces.reduce((sum, piece) => sum + piece.width, 0) / (width * height);
    };
    expect(
      ['darkGray', 'mediumGray', 'lightGray', 'gray125', 'gray0625'].map((n) => share(n as 'darkGray')),
    ).toEqual([0.75, 0.5, 0.25, 0.125, 0.0625]);
    expect(FILL_PATTERNS.every((name) => share(name) > 0 && share(name) < 1)).toBe(true);
  });
});
