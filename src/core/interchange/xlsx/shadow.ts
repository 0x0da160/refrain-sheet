// SPDX-License-Identifier: MIT
/** The shadows of shapes and pictures, read and written: the one of the format's many effects that the app draws. */
import { MAX_SHADOW_BLUR, MAX_SHADOW_DISTANCE, type ObjectShadow } from '../../workbook/sheet/object-shadow';
import type { SheetObject } from '../../workbook/sheet/objects';
import { drawingColor, type Palette } from './color';
import { colorXml } from './drawn-fill';
import { attrOf } from './move/xml';
import { type Fitting, SHAPE_ORDER } from './patch/fitting';
import { onChild, putTogether, takeApart, withAttr } from './raw-xml';
import { boolAttr, child, numAttr, percentAttr, tag, type XmlNode } from './xml';

/** The units of a drawing in a pixel, and in a degree. */
const [PIXEL, DEGREE] = [9525, 60_000];

/** The shadow in `props`, the looks of a shape or a picture, and whether it has no other effects. */
export function readShadow(
  props: XmlNode | undefined,
  palette: Palette,
): { look: Pick<SheetObject, 'shadow'>; isExact: boolean } {
  const isFilled = (name: string): boolean => (child(props, name)?.children.length ?? 0) > 0;
  const effects = child(props, 'effectLst')?.children ?? [];
  const node = child(child(props, 'effectLst'), 'outerShdw');
  const isExact = !['effectDag', 'sp3d'].some(isFilled) && effects.every((own) => own === node);
  const color = drawingColor(node, palette);
  if (!node || !color) {
    return { look: {}, isExact };
  }
  const { attrs } = node;
  const pixels = (value: string | undefined, most: number): number =>
    Math.min(most, Math.max(0, Math.round(((numAttr(value) ?? 0) / PIXEL) * 100) / 100));
  const alpha = percentAttr(child(node.children[0], 'alpha')?.attrs.val) ?? 100;
  const angle = ((((numAttr(attrs.dir) ?? 0) / DEGREE) % 360) + 360) % 360;
  const shadow: ObjectShadow = {
    color,
    clear: Math.max(0, Math.min(100, Math.round(100 - alpha))),
    blur: pixels(attrs.blurRad, MAX_SHADOW_BLUR),
    distance: pixels(attrs.dist, MAX_SHADOW_DISTANCE),
    angle: (Math.round(angle * 100) / 100) % 360,
    ...(boolAttr(attrs.rotWithShape, true) ? { turns: true } : {}),
  };
  // One that is larger than the object, or slanted, is that of a light the app does not have.
  const isPlain =
    [attrs.sx, attrs.sy].every((own) => (percentAttr(own) ?? 100) === 100) &&
    [attrs.kx, attrs.ky].every((own) => (numAttr(own) ?? 0) === 0);
  return { look: { shadow }, isExact: isExact && isPlain };
}

const shadowXml = ({ color, clear, blur, distance, angle, turns }: ObjectShadow): string =>
  tag(
    'a:outerShdw',
    {
      blurRad: Math.round(blur * PIXEL),
      dist: Math.round(distance * PIXEL),
      dir: Math.round(angle * DEGREE),
      algn: 'ctr',
      rotWithShape: turns ? 1 : 0,
    },
    colorXml(color, clear),
  );

/** What a shape or a picture has besides its fill and its line. */
export const effectsXml = ({ shadow }: SheetObject): string =>
  shadow ? `<a:effectLst>${shadowXml(shadow)}</a:effectLst>` : '';

const EFFECT_ORDER = [
  ...['blur', 'fillOverlay', 'glow', 'innerShdw', 'outerShdw', 'prstShdw', 'reflection', 'softEdge'],
];

/** The looks `xml` of an object of the file with the shadow it has now; its other effects stay. */
export const withShadow = (
  xml: string,
  before: SheetObject,
  { shadow }: SheetObject,
  fitting: Fitting,
): string =>
  onChild(xml, SHAPE_ORDER, 'effectLst', (own) => ({
    name: 'effectLst',
    // Without a shadow an empty list stays: that of the file's theme may have one.
    xml: onChild(own ?? fitting.fit('<a:effectLst/>'), EFFECT_ORDER, 'outerShdw', (known) =>
      shadow ? { name: 'outerShdw', xml: renewed(known, before.shadow, shadow, fitting) } : null,
    ),
  }));

/** Where the format has what a shadow is set to. */
const ATTRS = { blur: 'blurRad', distance: 'dist', angle: 'dir', turns: 'rotWithShape' } as const;

/** The shadow `known` of the file, which was `before`, as `now`: what the app does not know of it stays. */
function renewed(
  known: string | null,
  before: ObjectShadow | undefined,
  now: ObjectShadow,
  fitting: Fitting,
): string {
  const made = fitting.fit(shadowXml(now));
  if (known === null || !before) {
    return made;
  }
  const [own, next] = [takeApart(known), takeApart(made)];
  const opened = Object.entries(ATTRS).reduce(
    (to, [key, name]) =>
      before[key as keyof typeof ATTRS] === now[key as keyof typeof ATTRS]
        ? to
        : withAttr(to, name, attrOf(next.tag, name) ?? undefined),
    own.tag,
  );
  const isColored = before.color === now.color && before.clear === now.clear;
  return putTogether({ tag: opened, children: isColored ? own.children : next.children });
}
