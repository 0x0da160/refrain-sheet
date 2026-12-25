// SPDX-License-Identifier: MIT
/** The figure, the colors, the line and the text of a shape, as `src/core/interchange/xlsx/read/shape.ts` reads them. */
import type { FillGradient } from '../../../workbook/cell/fill';
import { isMovedText } from '../../../workbook/cell/text-layout';
import type { RunFormat } from '../../../workbook/rich-text';
import { handleNames } from '../../../workbook/shape';
import { charLooks } from '../../../workbook/sheet/object-text';
import { isLineKind, type LineHead, objectDefaults, type SheetObject } from '../../../workbook/sheet/objects';
import { DASHES } from '../chart/lines';
import { EMU } from '../read/shape';
import { escapeXml, tag } from '../xml';

/** The size of an object's text when it sets none, points: the app's cells' 13 px. */
const TEXT_POINTS = 10;

export const emu = (px: number): number => Math.round(px * EMU);

export const paint = (color: string): string =>
  color === 'none'
    ? '<a:noFill/>'
    : `<a:solidFill>${tag('a:srgbClr', { val: color.slice(1).toUpperCase() })}</a:solidFill>`;

const presetXml = (preset: string, handles = ''): string =>
  `<a:prstGeom prst="${preset}">${handles === '' ? '<a:avLst/>' : `<a:avLst>${handles}</a:avLst>`}</a:prstGeom>`;

export const RECT_GEOMETRY = presetXml('rect');

/** The units along each side of the space an outline is written in: as fine as its numbers are. */
const SPACE = 1_000_000;
/** All of something, in the thousandths of a percent shares are written in. */
const WHOLE = 100_000;

/** An outline as a figure drawn by hand. */
function outlineXml(outline: NonNullable<SheetObject['outline']>): string {
  const point = (x: string, y: string): string =>
    tag('a:pt', { x: Math.round(Number(x) * SPACE), y: Math.round(Number(y) * SPACE) });
  const paths = outline.map(({ d, fill, stroke }) => {
    const strokes = [...d.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(([, command, numbers]) => {
      const at = numbers.trim().split(/\s+/);
      const points = at.flatMap((x, i) => (i % 2 === 0 && x !== '' ? [point(x, at[i + 1])] : [])).join('');
      const name = { M: 'moveTo', L: 'lnTo', C: 'cubicBezTo', Z: 'close' }[command]!;
      return tag(`a:${name}`, {}, points);
    });
    return tag(
      'a:path',
      { w: SPACE, h: SPACE, fill, stroke: stroke === false ? 0 : undefined },
      strokes.join(''),
    );
  });
  return (
    '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/>' +
    `<a:pathLst>${paths.join('')}</a:pathLst></a:custGeom>`
  );
}

/** The element that says which figure a shape or line is. */
export function geometryXml({ kind, shape, handles, outline }: SheetObject): string {
  if (outline) {
    return outlineXml(outline);
  }
  if (shape === undefined) {
    return presetXml(isLineKind(kind) ? 'line' : kind === 'ellipse' ? 'ellipse' : 'rect');
  }
  const values = handles
    ? handleNames(shape).map((name, i) => tag('a:gd', { name, fmla: `val ${Math.round(handles[i])}` }))
    : [];
  return presetXml(shape, values.join(''));
}

function gradientXml({ angle, center, stops }: FillGradient): string {
  const share = (value: number): number => Math.round(value * WHOLE);
  const colors = stops.map(({ at, color }) =>
    tag('a:gs', { pos: share(at) }, tag('a:srgbClr', { val: color.slice(1).toUpperCase() })),
  );
  const turn = Math.round((((angle ?? 0) % 360) + 360) % 360) * 60_000;
  const way = center
    ? tag(
        'a:path',
        { path: 'circle' },
        tag('a:fillToRect', {
          l: share(center.x),
          t: share(center.y),
          r: share(1 - center.x),
          b: share(1 - center.y),
        }),
      )
    : tag('a:lin', { ang: turn, scaled: 0 });
  return `<a:gradFill rotWithShape="1"><a:gsLst>${colors.join('')}</a:gsLst>${way}</a:gradFill>`;
}

/** What a shape is filled with. */
export function fillXml({ kind, fill, fillGradient }: SheetObject): string {
  const color = fill ?? objectDefaults(kind).fill;
  return fillGradient && color !== 'none' ? gradientXml(fillGradient) : paint(color);
}

const HEADS: Readonly<Record<LineHead, string>> = {
  triangle: 'triangle',
  open: 'arrow',
  stealth: 'stealth',
  diamond: 'diamond',
  oval: 'oval',
};

/** The heads of a line at its start and its end, or nothing where it has none. */
export function headsXml({ kind, startHead, endHead }: SheetObject): readonly [start: string, end: string] {
  const head = (name: string, own: LineHead | 'none' | undefined): string =>
    kind === 'arrow' && own && own !== 'none' ? tag(name, { type: HEADS[own] }) : '';
  return [head('a:headEnd', startHead), head('a:tailEnd', endHead ?? 'triangle')];
}

export const dashXml = ({ dash }: SheetObject): string =>
  dash ? tag('a:prstDash', { val: DASHES[dash] }) : '';

/** A shape's outline, or a line. */
export function lineXml(object: SheetObject): string {
  const defaults = objectDefaults(object.kind);
  return tag(
    'a:ln',
    { w: emu(object.strokeWidth ?? defaults.strokeWidth) },
    paint(object.stroke ?? defaults.stroke) + dashXml(object) + headsXml(object).join(''),
  );
}

export const ALIGN = { left: 'l', center: 'ctr', right: 'r' } as const;
const VALIGN = { top: 't', middle: 'ctr', bottom: 'b' } as const;
const DIRECTIONS = { vertical: 'eaVert', right: 'vert', left: 'vert270' } as const;

/** The font elements of a run. */
export const fontXml = (family: string | undefined): string =>
  family === undefined ? '' : tag('a:latin', { typeface: family }) + tag('a:ea', { typeface: family });

const SIDES = ['lIns', 'tIns', 'rIns', 'bIns'] as const;

/** The attributes of a text's body: `undefined` for what is usual. */
export function bodyAttrs(object: SheetObject): Record<string, string | number | undefined> {
  const { valign, textDirection, noWrap, textInsets, kind } = object;
  return {
    vert: textDirection && DIRECTIONS[textDirection],
    wrap: noWrap ? 'none' : 'square',
    ...Object.fromEntries(SIDES.map((side, i) => [side, textInsets && emu(textInsets[i])])),
    anchor: VALIGN[valign ?? objectDefaults(kind).valign],
  };
}

/** How far raised and lowered text is moved, in thousandths of a percent of its size. */
const SCRIPTS = { super: 30_000, sub: -25_000 } as const;

/** The attributes of a piece of text that looks like this. */
export const lookAttrs = ({
  fontSize,
  bold,
  italic,
  underline,
  doubleUnderline,
  strike,
  script,
}: RunFormat) => ({
  sz: Math.round((fontSize ?? TEXT_POINTS) * 100),
  b: bold ? 1 : undefined,
  i: italic ? 1 : undefined,
  u: underline ? (doubleUnderline ? 'dbl' : 'sng') : undefined,
  strike: strike ? 'sngStrike' : undefined,
  baseline: isMovedText(script) ? SCRIPTS[script] : undefined,
});

export function textXml(object: SheetObject): string {
  const looks = charLooks(object);
  const properties = (element: string, look: RunFormat): string =>
    tag(element, lookAttrs(look), paint(look.textColor ?? '#000000') + fontXml(look.fontFamily));
  const align = tag('a:pPr', { algn: ALIGN[object.align ?? objectDefaults(object.kind).align] });
  let at = 0;
  const paragraphs = (object.text ?? '').split('\n').map((line) => {
    const pieces: string[] = [];
    for (let from = 0, to = 0; from < line.length; from = to) {
      const look = looks[at + from];
      while (to < line.length && looks[at + to] === look) to += 1;
      const text = tag('a:t', {}, escapeXml(line.slice(from, to)));
      pieces.push(tag('a:r', {}, properties('a:rPr', look) + text));
    }
    const end =
      line === '' ? properties('a:endParaRPr', looks[Math.min(at, looks.length - 1)] ?? object) : '';
    at += line.length + 1;
    return `<a:p>${align}${pieces.join('')}${end}</a:p>`;
  });
  return `<xdr:txBody>${tag('a:bodyPr', bodyAttrs(object))}<a:lstStyle/>${paragraphs.join('')}</xdr:txBody>`;
}
