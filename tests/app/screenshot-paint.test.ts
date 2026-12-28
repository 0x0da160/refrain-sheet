// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Copying cells as an image: what is drawn, and where. jsdom has no canvas,
 * so a stand-in writes down what it is asked to draw; every character is
 * 10 px wide in the font of the sheet, and as much wider as its font is larger.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asVisualDisplaySource, renderStyledRangeToPng } from '../../src/app/screenshot-export';
import { iconDrawing } from '../../src/core/workbook/conditional/icons';
import type { ConditionalFormatRule } from '../../src/core/workbook/conditional/rule';
import { RsfDocument } from '../../src/core/rsf/document';
import { sheetLook } from '../../src/app/state/shown-look';
import type { Sparklines } from '../../src/core/workbook/sparkline/rule';
import type { CellStyle } from '../../src/core/workbook/cell/style';

interface Drawn {
  text: string;
  x: number;
  y: number;
  font: string;
  color: string;
}

let texts: Drawn[];
let turns: number[];
let strokes: Array<{ from: number[]; to: number[]; color: string; dash: number[] }>;
let canvases: HTMLCanvasElement[];
let rects: Array<{ x: number; w: number; color: unknown }>;
let shapes: string[];

function standIn(canvas: HTMLCanvasElement): unknown {
  let from = [0, 0];
  let to = [0, 0];
  let dash: number[] = [];
  const size = (font: string): number => Number(/([\d.]+)px/.exec(font)?.[1] ?? 13);
  const own: Record<string, unknown> = {
    canvas,
    font: '13px sans-serif',
    fillStyle: '',
    strokeStyle: '',
    measureText: (text: string) => ({
      width: (text.length * 10 * size(String(own.font))) / 13,
      fontBoundingBoxAscent: 10,
      fontBoundingBoxDescent: 2,
    }),
    fillText: (text: string, x: number, y: number) =>
      texts.push({ text, x: Math.round(x), y, font: String(own.font), color: String(own.fillStyle) }),
    rotate: (angle: number) => turns.push(Math.round((angle * 180) / Math.PI)),
    moveTo: (x: number, y: number) => (from = [x, y]),
    lineTo: (x: number, y: number) => (to = [x, y]),
    setLineDash: (lengths: number[]) => (dash = lengths),
    stroke: () => strokes.push({ from, to, color: String(own.strokeStyle), dash }),
    fillRect: (x: number, _: number, w: number) => rects.push({ x, w, color: own.fillStyle }),
    fill: (path?: { d: string }) => path && shapes.push(path.d),
    createPattern: () => 'pattern',
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
  };
  return new Proxy(own, {
    get: (target, name: string) => target[name] ?? (() => {}),
    set: (target, name: string, value) => {
      target[name] = value;
      return true;
    },
  });
}

beforeEach(() => {
  [texts, turns, strokes, canvases] = [[], [], [], []];
  [rects, shapes] = [[], []];
  vi.stubGlobal('CanvasRenderingContext2D', class {});
  vi.stubGlobal(
    'Path2D',
    class {
      constructor(readonly d: string) {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    canvases.push(this);
    return standIn(this) as never;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'])));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Draw one row of cells of one width; returns the height of the picture. */
async function draw(
  cells: ReadonlyArray<string | readonly [string, CellStyle]>,
  wrap = false,
  rule?: ConditionalFormatRule,
  width = 100,
): Promise<number> {
  const doc = RsfDocument.empty('t.rsf', 1, cells.length);
  cells.forEach((cell, col) => {
    const [text, style] = typeof cell === 'string' ? [cell, null] : cell;
    if (text !== '') doc.setCell(0, col, text);
    if (style) doc.setCellStyleOn(undefined, 0, col, style);
  });
  const range = { top: 0, left: 0, bottom: 0, right: cells.length - 1 };
  if (rule) doc.setConditionalFormatsOn(undefined, [{ ...range, rule }]);
  const widths = cells.map(() => width);
  const blob = await renderStyledRangeToPng(
    document,
    asVisualDisplaySource(doc),
    range,
    null,
    widths,
    24,
    wrap,
  );
  expect(blob).not.toBeNull();
  return canvases.find((canvas) => canvas.width === cells.length * width)!.height;
}

const drawn = (): string[] => texts.map(({ text }) => text);

describe('a copied image', () => {
  it('draws text over the blank cells beside it, and cuts it where there are none', async () => {
    await draw(['a longer text', '']);
    expect(drawn()).toEqual(['a longer text']);
    texts = [];
    await draw(['a longer text', 'x']);
    expect(drawn()).toEqual(['a longe', '…', 'x']);
  });

  it('leaves less room beside the text in a narrow column, as the sheet does', async () => {
    await draw(['a', 'b'], false, undefined, 18);
    expect(drawn()).toEqual(['a', 'b']);
    expect(texts[0].x).toBe(1);
  });

  it('wraps the text of a cell that says so, in a row as tall as it', async () => {
    expect(await draw([['a longer text', { wrap: true }], ''])).toBe(2 * 18 + 8);
    expect(drawn()).toEqual(['a longer', 'text']);
    expect(texts[1].y - texts[0].y).toBe(18);
  });

  it('rounds a number that does not fit, or draws #s', async () => {
    await draw([
      '1234.56789',
      ['1234567', { numberFormat: { kind: 'number', decimals: 2, thousands: true } }],
    ]);
    expect(drawn()).toEqual(['1234.568', '########']);
  });

  it('draws text smaller where the cell shrinks it', async () => {
    await draw([['sixteen letters.', { shrink: true }], '']);
    expect(drawn()).toEqual(['sixteen letters.']);
    expect(texts[0].font).toMatch(/ 7\.\d+px/);
  });

  it('turns text, and stacks its letters', async () => {
    expect(await draw([['ten chars.', { rotation: 90 }]])).toBe(100 + 8);
    expect(turns).toEqual([-90]);
    texts = [];
    await draw([['abc', { rotation: 'stacked' }]]);
    expect(drawn()).toEqual(['a', 'b', 'c']);
    expect(texts[0].x).toBe(texts[2].x);
    expect(texts[2].y).toBeGreaterThan(texts[1].y);
  });

  it('draws each part of a text in its own look, raised text smaller and higher', async () => {
    await draw([
      ['x2y', { runs: [{ text: 'x' }, { text: '2', script: 'super', textColor: '#ff0000' }, { text: 'y' }] }],
    ]);
    const [x, two, y] = texts;
    expect(two).toMatchObject({ text: '2', color: '#ff0000' });
    expect(two.y).toBeLessThan(x.y);
    expect(two.x).toBe(x.x + 10);
    expect(y.x - two.x).toBe(7);
  });

  it('strikes text through, and underlines it once or twice', async () => {
    const lines = async (style: CellStyle): Promise<number> => {
      strokes = [];
      await draw([['abc', { ...style, textColor: '#123456' }]]);
      return strokes.filter(({ color }) => color === '#123456').length;
    };
    expect(await lines({ strike: true })).toBe(1);
    expect(await lines({ underline: true })).toBe(1);
    expect(await lines({ underline: true, doubleUnderline: true, strike: true })).toBe(3);
  });

  it('draws the lines around and through a cell, dashed as they are', async () => {
    await draw([
      ['', { borderTop: '#aa0000', borderTopStyle: 'dashed', borderTopDash: 'dashDot' }],
      ['', { borderDiagonal: '#00aa00', diagonal: 'both' }],
    ]);
    expect(strokes.find(({ color }) => color === '#aa0000')!.dash).toEqual([8, 3, 3, 3]);
    expect(strokes.filter(({ color }) => color === '#00aa00')).toHaveLength(2);
  });

  it('joins the lines where they meet, at the corner of a cell that has none of them', async () => {
    const doc = RsfDocument.empty('t.rsf', 2, 2);
    const box = { borderTop: '#aa0000', borderLeft: '#aa0000' } as const;
    doc.setCellStyleOn(undefined, 1, 1, { ...box, borderTopWidth: 'medium', borderLeftWidth: 'thick' });
    const range = { top: 0, left: 0, bottom: 1, right: 1 };
    await renderStyledRangeToPng(document, asVisualDisplaySource(doc), range, null, [100, 100], 24, false);
    expect(rects.filter(({ color }) => color === '#aa0000')).toEqual([
      { x: 97, w: 103, color: '#aa0000' }, // from the corner on, over the gridline at the end of the line
      { x: 97, w: 3, color: '#aa0000' }, // the line down, over the gridline it ends at
    ]);
  });

  it('draws the bars and icons of conditional formats, with or without the value', async () => {
    const bar: ConditionalFormatRule = {
      kind: 'dataBar',
      min: { type: 'number', value: '-100' },
      max: { type: 'number', value: '100' },
      ...{ color: '#00ff00', negativeColor: '#ff0000', axisColor: '#0000ff' },
    };
    await draw(['-50', '100'], false, bar);
    // From the middle of the room for a bar, which is 2 px less on either side.
    expect(rects.filter(({ color }) => color === '#ff0000')).toEqual([{ x: 26, w: 24, color: '#ff0000' }]);
    expect(rects.filter(({ color }) => color === '#00ff00')).toEqual([{ x: 150, w: 48, color: '#00ff00' }]);
    expect(strokes.filter(({ color }) => color === '#0000ff').map(({ from }) => from[0])).toEqual([
      50.5, 150.5,
    ]);
    expect(drawn()).toEqual(['-50', '100']);
    [texts, shapes] = [[], []];
    const icons: ConditionalFormatRule = {
      kind: 'iconSet',
      set: '3Arrows',
      limits: [
        { type: 'number', value: '10' },
        { type: 'number', value: '20' },
      ],
    };
    await draw(['5', '25', 'x'], false, icons);
    const pathsOf = (index: number): string[] =>
      iconDrawing({ set: '3Arrows', index }).map(({ path }) => path);
    expect(shapes).toEqual([...pathsOf(0), ...pathsOf(2)]);
    expect(drawn()).toEqual(['5', '25', 'x']);
    texts = [];
    await draw(['5', '25', 'x'], false, { ...icons, iconOnly: true });
    expect(drawn()).toEqual(['x']);
  });

  it('has the small charts of its cells, behind their text', async () => {
    const doc = RsfDocument.empty('t.rsf', 1, 3);
    ['1', '3', 'x'].forEach((text, col) => doc.setCell(0, col, text));
    const own: Sparklines = {
      ...{
        top: 0,
        left: 2,
        bottom: 0,
        right: 2,
        source: '=A1:B1',
        kind: 'line',
        color: '#0000ff',
        width: 1.5,
      },
      marks: { last: '#ff0000' },
    };
    const paint = async (sparklines: Sparklines): Promise<void> => {
      [texts, rects, strokes] = [[], [], []];
      doc.setSparklinesOn(undefined, [sparklines]);
      const source = asVisualDisplaySource(doc, sheetLook(doc, doc.activeSheet));
      const range = { top: 0, left: 0, bottom: 0, right: 2 };
      await renderStyledRangeToPng(document, source, range, null, [100, 100, 100], 24, false);
    };
    await paint(own);
    const [line] = strokes.filter(({ color }) => color === '#0000ff');
    expect([line.from, line.to]).toEqual([
      [203, 21],
      [297, 3],
    ]);
    expect(drawn()).toEqual(['1', '3', 'x']);
    await paint({ ...own, kind: 'bars', min: 0, axis: '#00ff00' });
    expect(rects.filter(({ color }) => color === '#0000ff')).toHaveLength(1);
    expect(rects.filter(({ color }) => color === '#ff0000')).toHaveLength(1);
  });
});
