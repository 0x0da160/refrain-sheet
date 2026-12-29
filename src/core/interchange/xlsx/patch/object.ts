// SPDX-License-Identifier: MIT
/**
 * Changes to one object of a drawing part: its name, colors, line, text and
 * picture. An element keeps whatever about it did not change, such as a
 * glow, a gradient or the fonts of the words that stay.
 */
import { TEXT_LOOKS } from '../../../workbook/sheet/object-text';
import { isLineKind, objectDefaults, type SheetObject } from '../../../workbook/sheet/objects';
import { blip, type Box, clickXml, corners, type ObjectParts, sourceRect } from '../write/drawing';
import { dashXml, emu, fillXml, geometryXml, headsXml, paint, textXml } from '../write/shape';
import { attrOf, mapElements, mapTags, onTag } from '../move/xml';
import { onChild, putTogether, type RawChild, takeApart, withAttr, withChild, within } from '../raw-xml';
import { withShadow } from '../shadow';
import { FILLS, type Fitting, LINE_ORDER, SHAPE_ORDER } from './fitting';
import { patchTextBody } from './shape-text';

const ELEMENT_ORDER = ['nvSpPr', 'nvCxnSpPr', 'nvPicPr', 'blipFill', 'spPr', 'style', 'txBody', 'extLst'];
const BLIP_ORDER = ['blip', 'srcRect', 'tile', 'stretch'];

/** The settings that go into one element of a shape each. */
const FIGURE = ['kind', 'shape', 'handles', 'outline'] as const;
const FILL = ['fill', 'fillGradient', 'fillPattern'] as const;
const LINE = ['stroke', 'strokeWidth', 'dash'] as const;
const HEADS = ['kind', 'startHead', 'endHead', 'shape'] as const;
const TEXT = [
  ...(['text', 'runs', ...TEXT_LOOKS] as const),
  ...(['align', 'valign', 'textDirection', 'noWrap', 'textInsets'] as const),
] as const;

const differs = (before: SheetObject, now: SheetObject, ...keys: ReadonlyArray<keyof SheetObject>): boolean =>
  keys.some((key) => JSON.stringify(before[key]) !== JSON.stringify(now[key]));

/** Whether `now` lies somewhere else than `before`, or is not as large. */
export const isMoved = (before: SheetObject, now: SheetObject): boolean =>
  differs(before, now, 'row', 'col', 'dx', 'dy') || isResized(before, now);
export const isResized = (before: SheetObject, now: SheetObject): boolean =>
  differs(before, now, 'width', 'height');
export const isTurned = (before: SheetObject, now: SheetObject): boolean =>
  differs(before, now, 'rotation', 'flipH', 'flipV');

/** Whether more than its place changes. */
export const isChanged = (before: SheetObject, now: SheetObject): boolean =>
  differs(before, now, 'name', 'alt', 'hidden', 'link', 'image', 'crop', 'aspectFree', 'chart') ||
  differs(before, now, 'shadow', ...FIGURE, ...FILL, ...LINE, ...HEADS, ...TEXT);

/** The element `xml` of `before` as that of `now`, all but its place; `parts` are those of another picture or link. */
export function patchElement(
  xml: string,
  before: SheetObject,
  now: SheetObject,
  fitting: Fitting,
  parts: ObjectParts | null,
): string {
  let out = xml;
  if (differs(before, now, 'name', 'alt', 'hidden')) {
    const named = (tag: string): string =>
      withAttr(withAttr(tag, 'name', now.name), 'hidden', now.hidden ? 1 : undefined);
    // Older files have its text for those who do not see it as a title.
    const described = (tag: string): string =>
      differs(before, now, 'alt') ? withAttr(withAttr(tag, 'descr', now.alt), 'title', undefined) : tag;
    out = mapTags(out, (element, tag) => (element === 'cNvPr' ? described(named(tag)) : tag));
  }
  if (differs(before, now, 'link')) {
    const click = now.link && parts?.link !== undefined ? clickXml(parts.link, now.link) : null;
    const relinked = (own: string): string =>
      onChild(own, ['hlinkClick', 'hlinkHover', 'extLst'], 'hlinkClick', () =>
        click === null ? null : fitting.child(click),
      );
    out = mapElements(out, new Map([['cNvPr', relinked]]));
  }
  if (now.kind === 'image') {
    return patchPicture(out, before, now, fitting, parts);
  }
  return now.kind === 'chart' ? out : patchText(patchShape(out, before, now, fitting), before, now, fitting);
}

function patchPicture(
  xml: string,
  before: SheetObject,
  now: SheetObject,
  fitting: Fitting,
  parts: ObjectParts | null,
): string {
  let out = xml;
  const picture = parts?.picture;
  if (picture) {
    out = within(out, 'blipFill', (own) =>
      onChild(own, BLIP_ORDER, 'blip', () => fitting.child(blip(picture))),
    );
  }
  if (differs(before, now, 'crop')) {
    const cut = sourceRect(now.crop);
    out = within(out, 'blipFill', (own) =>
      onChild(own, BLIP_ORDER, 'srcRect', () => (cut === '' ? null : fitting.child(cut))),
    );
  }
  if (differs(before, now, 'aspectFree')) {
    const locks = (own: string): string =>
      onTag(own, (tag) => withAttr(tag, 'noChangeAspect', now.aspectFree ? 0 : 1));
    out = within(out, 'nvPicPr', (nv) =>
      within(nv, 'cNvPicPr', (own) =>
        onChild(own, ['picLocks', 'extLst'], 'picLocks', (known) => ({
          name: 'picLocks',
          xml: locks(known ?? fitting.fit('<a:picLocks/>')),
        })),
      ),
    );
  }
  if (differs(before, now, ...LINE)) {
    out = within(out, 'spPr', (own) =>
      onChild(own, SHAPE_ORDER, 'ln', (known) => ({
        name: 'ln',
        xml: patchLine(known, before, now, fitting),
      })),
    );
  }
  return differs(before, now, 'shadow')
    ? within(out, 'spPr', (own) => withShadow(own, before, now, fitting))
    : out;
}

function patchShape(xml: string, before: SheetObject, now: SheetObject, fitting: Fitting): string {
  const isLine = isLineKind(now.kind);
  const has = {
    figure: differs(before, now, 'shape', 'handles', 'outline') || (!isLine && differs(before, now, 'kind')),
    fill: !isLine && differs(before, now, ...FILL),
    line: differs(before, now, ...LINE),
    heads: isLine && differs(before, now, ...HEADS),
    shadow: differs(before, now, 'shadow'),
  };
  if (!Object.values(has).some(Boolean)) {
    return xml;
  }
  return within(xml, 'spPr', (own) => {
    let out = own;
    if (has.figure) {
      out = onChild(out, SHAPE_ORDER, ['custGeom', 'prstGeom'], () => fitting.child(geometryXml(now)));
    }
    if (has.fill) {
      out = onChild(out, SHAPE_ORDER, FILLS, () => fitting.child(fillXml(now)));
    }
    if (has.line || has.heads) {
      out = onChild(out, SHAPE_ORDER, 'ln', (known) => ({
        name: 'ln',
        xml: patchLine(known, before, now, fitting),
      }));
    }
    if (has.shadow) out = withShadow(out, before, now, fitting);
    // An arrow the file draws from its end to its start is now drawn as the app has it.
    return has.heads
      ? onChild(out, SHAPE_ORDER, 'xfrm', (known) => ({
          name: 'xfrm',
          xml: onTag(known ?? fitting.fit('<a:xfrm/>'), (tag) =>
            withAttr(withAttr(tag, 'flipH', now.flipH ? 1 : undefined), 'flipV', now.flipV ? 1 : undefined),
          ),
        }))
      : out;
  });
}

/** The `<a:ln>` `known` with what changed about the line; all of it where there was none. */
function patchLine(known: string | null, before: SheetObject, now: SheetObject, fitting: Fitting): string {
  const defaults = objectDefaults(now.kind);
  let out = known ?? fitting.fit('<a:ln/>');
  const put = (names: string | readonly string[], xml: string): void => {
    out = onChild(out, LINE_ORDER, names, () => (xml === '' ? null : fitting.child(xml)));
  };
  if (known === null || differs(before, now, 'stroke')) put(FILLS, paint(now.stroke ?? defaults.stroke));
  if (known === null || differs(before, now, 'strokeWidth')) {
    out = onTag(out, (tag) => withAttr(tag, 'w', emu(now.strokeWidth ?? defaults.strokeWidth)));
  }
  if (differs(before, now, 'dash')) put(['prstDash', 'custDash'], dashXml(now));
  if (isLineKind(now.kind) && differs(before, now, ...HEADS)) {
    const [start, end] = headsXml(now);
    put('headEnd', start);
    put('tailEnd', end);
  }
  return out;
}

// ----- Text -----

function patchText(xml: string, before: SheetObject, now: SheetObject, fitting: Fitting): string {
  if (isLineKind(now.kind) || !differs(before, now, ...TEXT)) {
    return xml;
  }
  // Of a shape without text the app knows no look, so what it shows now is all its own.
  if (before.text === undefined || !takeApart(xml).children.some(({ name }) => name === 'txBody')) {
    return onChild(xml, ELEMENT_ORDER, 'txBody', () => fitting.child(textXml(now)));
  }
  return within(xml, 'txBody', (body) => patchTextBody(body, before, now, fitting));
}

// ----- Place -----

/** Whether an arrow of the file has its head where its line starts, which the app reads as one drawn the other way. */
function isBackward(xml: string): boolean {
  const ends = { headEnd: false, tailEnd: false };
  mapTags(xml, (name, tag) => {
    if (name === 'headEnd' || name === 'tailEnd') ends[name] = (attrOf(tag, 'type') ?? 'none') !== 'none';
    return tag;
  });
  return ends.headEnd && !ends.tailEnd;
}

/** The element `xml` in `box`, in the units of what it is in; turned and mirrored as `now` where that is new. */
export function placed(
  xml: string,
  box: Box,
  before: SheetObject,
  now: SheetObject,
  fitting: Fitting,
): string {
  const backward = now.kind === 'arrow' && now.shape === undefined && isBackward(xml);
  const turned = (tag: string): string => {
    let out = tag;
    if (differs(before, now, 'rotation')) {
      out = withAttr(out, 'rot', now.rotation ? Math.round(now.rotation * 60_000) : undefined);
    }
    for (const key of ['flipH', 'flipV'] as const) {
      if (differs(before, now, key))
        out = withAttr(out, key, (now[key] === true) !== backward ? 1 : undefined);
    }
    return out;
  };
  const frame = (known: string | null, name: string): RawChild => ({
    name: 'xfrm',
    xml: onTag(withCorners(known ?? fitting.fit(`<${name}/>`), box, fitting), turned),
  });
  return takeApart(xml).children.some(({ name }) => name === 'spPr')
    ? within(xml, 'spPr', (own) => onChild(own, SHAPE_ORDER, 'xfrm', (known) => frame(known, 'a:xfrm')))
    : onChild(xml, ['nvGraphicFramePr', 'xfrm', 'graphic'], 'xfrm', (known) => frame(known, 'xdr:xfrm'));
}

const CORNER_ORDER = ['off', 'ext', 'chOff', 'chExt'];

/** The `<a:xfrm>` `xml` with the place `box`; with `ch`, as the space of what is in it. */
export function withCorners(xml: string, box: Box, fitting: Fitting, space: '' | 'ch' = ''): string {
  const { tag, children } = takeApart(xml);
  const made = takeApart(`<a:xfrm>${corners(box, space)}</a:xfrm>`).children;
  return putTogether({
    tag,
    children: made.reduce<RawChild[]>(
      (now, own) => withChild(now, CORNER_ORDER, [own.name], fitting.child(own.xml)),
      children,
    ),
  });
}

/** The ids of the relationships that `xml` uses. */
export const relationsIn = (xml: string): Set<string> =>
  new Set(
    [...xml.matchAll(/\s[\w.-]+:(?:id|embed|link|pict|dm|lo|qs|cs)\s*=\s*["']([^"']*)["']/g)].map(
      ([, id]) => id,
    ),
  );

/** The relationship id of the chart in the element `xml`, or null. */
export function chartIn(xml: string): string | null {
  let id: string | null = null;
  mapElements(xml, new Map([['chart', (own) => ((id = attrOf(own, 'id')), own)]]));
  return id;
}
