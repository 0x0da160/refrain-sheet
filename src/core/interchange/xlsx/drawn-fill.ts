// SPDX-License-Identifier: MIT
/** What shapes and the marks of charts are filled with, where that is more than one color, read and written. */
import { MAX_GRADIENT_STOPS, type FillGradient } from '../../workbook/cell/fill';
import { type DrawnFill, isDrawnPattern, isPatternFill, type PatternFill } from '../../workbook/shape/fills';
import { drawingColor, type Palette } from './color';
import { child, childrenOf, numAttr, percentAttr, tag, type XmlNode } from './xml';

/** All of something, in the thousandths of a percent shares are written in. */
const WHOLE = 100_000;

/** The colors that go over into each other in `props`, the looks of something; null when it has no such fill. */
export function readGradient(props: XmlNode | undefined, palette: Palette): FillGradient | null {
  const node = child(props, 'gradFill');
  const stops = childrenOf(child(node, 'gsLst'), 'gs')
    .slice(0, MAX_GRADIENT_STOPS)
    .flatMap((stop) => {
      const color = drawingColor(stop, palette);
      const at = Math.max(0, Math.min(1, (percentAttr(stop.attrs.pos) ?? 0) / 100));
      return color ? [{ at, color }] : [];
    })
    .sort((a, b) => a.at - b.at);
  if (stops.length < 2) {
    return null;
  }
  const path = child(node, 'path');
  if (!path) {
    return { angle: (numAttr(child(node, 'lin')?.attrs.ang) ?? 0) / 60_000, stops };
  }
  // The colors go outward from the middle of a box, each side given by how far in it is.
  const box = child(path, 'fillToRect')?.attrs;
  const side = (value: string | undefined): number => (percentAttr(value) ?? 0) / 100;
  const middle = (near: string | undefined, far: string | undefined): number =>
    Math.max(0, Math.min(1, (side(near) + 1 - side(far)) / 2));
  return { center: { x: middle(box?.l, box?.r), y: middle(box?.t, box?.b) }, stops };
}

/** The pattern in `props`, and its color; null when it has none that the app has. */
export function readPattern(
  props: XmlNode | undefined,
  palette: Palette,
): (PatternFill & { color: string }) | null {
  const node = child(props, 'pattFill');
  const pattern = node?.attrs.prst ?? 'pct5';
  return node && isDrawnPattern(pattern)
    ? {
        pattern,
        color: drawingColor(child(node, 'fgClr'), palette) ?? '#000000',
        back: drawingColor(child(node, 'bgClr'), palette) ?? '#ffffff',
      }
    : null;
}

/** What `props` has in place of one color, or null. */
export function readDrawnFill(props: XmlNode | undefined, palette: Palette): DrawnFill | null {
  if (child(props, 'noFill')) {
    return null;
  }
  const own = readPattern(props, palette);
  return own ? { pattern: own.pattern, back: own.back } : readGradient(props, palette);
}

/** `color`, `clear` percent of which lets through what is behind it. */
export const colorXml = (color: string, clear: number): string =>
  tag(
    'a:srgbClr',
    { val: color.slice(1).toUpperCase() },
    clear === 0 ? '' : tag('a:alpha', { val: Math.round((100 - clear) * 1000) }),
  );

export const solidXml = (color: string, clear = 0): string =>
  `<a:solidFill>${colorXml(color, clear)}</a:solidFill>`;

function gradientXml({ angle, center, stops }: FillGradient, clear: number): string {
  const share = (value: number): number => Math.round(value * WHOLE);
  const colors = stops.map(({ at, color }) => tag('a:gs', { pos: share(at) }, colorXml(color, clear)));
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

/** Something in `color` (`none`: nothing), or with `fill` in place of that. */
export function drawnFillXml(color: string, fill?: DrawnFill, clear = 0): string {
  if (color === 'none') {
    return '<a:noFill/>';
  }
  if (!fill) {
    return solidXml(color, clear);
  }
  return isPatternFill(fill)
    ? tag(
        'a:pattFill',
        { prst: fill.pattern },
        `<a:fgClr>${colorXml(color, clear)}</a:fgClr><a:bgClr>${colorXml(fill.back, clear)}</a:bgClr>`,
      )
    : gradientXml(fill, clear);
}
