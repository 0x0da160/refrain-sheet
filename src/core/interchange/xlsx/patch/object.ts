// SPDX-License-Identifier: MIT
/**
 * Changes to one object of a drawing part: its name, colors, line, text and
 * picture. An element keeps whatever about it did not change, such as a
 * shadow, a gradient or the fonts of the words that stay.
 */
import { isLineKind, objectDefaults, type SheetObject } from '../../../workbook/sheet/objects';
import {
  ALIGN,
  blip,
  type Box,
  CHART_NS,
  corners,
  emu,
  type ObjectParts,
  paint,
  SHEET_DRAWING_NS,
  sourceRect,
  TEXT_POINTS,
  textXml,
  VALIGN,
} from '../write/drawing';
import { attrOf, innerText, mapElements, mapTags, onTag } from '../move/xml';
import {
  namespacesIn,
  onChild,
  pieceOf,
  putTogether,
  type RawChild,
  takeApart,
  withAttr,
  withChild,
  within,
} from '../raw-xml';
import { DRAWING_NS, escapeXml, RELATIONSHIP_NS } from '../xml';

/** The namespaces of drawings, and the names the strict variant of the format has for them. */
const NAMESPACES: ReadonlyArray<readonly [prefix: string, usual: string, strict: string]> = [
  ['xdr', SHEET_DRAWING_NS, 'http://purl.oclc.org/ooxml/drawingml/spreadsheetDrawing'],
  ['a', DRAWING_NS, 'http://purl.oclc.org/ooxml/drawingml/main'],
  ['c', CHART_NS, 'http://purl.oclc.org/ooxml/drawingml/chart'],
  ['r', RELATIONSHIP_NS, 'http://purl.oclc.org/ooxml/officeDocument/relationships'],
];

/** Fits XML of this app's own making into a part, whose elements may have other prefixes. */
export class Fitting {
  private readonly known: ReadonlyMap<string, string>;

  constructor(
    /** The start tag of the part's root. */
    root: string,
    private readonly strict: boolean,
  ) {
    this.known = namespacesIn(root);
  }

  /** `xml`, one element, with the namespaces it uses and the part does not declare; as the variant has it. */
  fit(xml: string): string {
    const own = namespacesIn(xml.slice(0, xml.indexOf('>') + 1));
    const used = new Set([...xml.matchAll(/<([\w.-]+):/g)].map(([, prefix]) => prefix));
    const missing = NAMESPACES.flatMap(([prefix, usual, strict]) => {
      const name = this.strict ? strict : usual;
      const isGiven = this.known.get(prefix) === name || own.has(prefix);
      return used.has(prefix) && !isGiven ? [` xmlns:${prefix}="${usual}"`] : [];
    });
    const whole = xml.replace(/^<[^\s/>]+/, (name) => name + missing.join(''));
    return this.strict ? inStrict(whole) : whole;
  }

  /** The same as the child of an element. */
  child(xml: string): RawChild {
    return { name: nameOf(xml), xml: this.fit(xml) };
  }
}

const inStrict = (xml: string): string =>
  NAMESPACES.reduce((now, [, usual, strict]) => now.split(`"${usual}"`).join(`"${strict}"`), xml).replace(
    /<a:srcRect[^<>]*>/g,
    (tag) => tag.replace(/"(\d+)"/g, (_, share: string) => `"${Number(share) / 1000}%"`),
  );

const nameOf = (xml: string): string => /^<(?:[^\s/>:]+:)?([^\s/>]+)/.exec(xml)![1];

export const FILLS = ['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill'];
export const SHAPE_ORDER = [
  ...['xfrm', 'custGeom', 'prstGeom', ...FILLS, 'ln', 'effectLst', 'effectDag', 'scene3d', 'sp3d', 'extLst'],
];
export const LINE_ORDER = [
  ...[...FILLS, 'prstDash', 'custDash', 'round', 'bevel', 'miter', 'headEnd', 'tailEnd', 'extLst'],
];
export const FONT_ORDER = [
  ...['ln', ...FILLS, 'effectLst', 'effectDag', 'highlight', 'uLnTx', 'uLn', 'uFillTx', 'uFill'],
  ...['latin', 'ea', 'cs', 'sym', 'hlinkClick', 'hlinkMouseOver', 'rtl', 'extLst'],
];
const ELEMENT_ORDER = ['nvSpPr', 'nvCxnSpPr', 'nvPicPr', 'blipFill', 'spPr', 'style', 'txBody', 'extLst'];
const BLIP_ORDER = ['blip', 'srcRect', 'tile', 'stretch'];
const PARAGRAPH_ORDER = ['pPr', 'r', 'br', 'fld', 'm', 'endParaRPr'];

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
  differs(before, now, 'name', 'hidden', 'image', 'crop', 'aspectFree', 'chart', 'fill', 'stroke') ||
  differs(before, now, 'strokeWidth', 'text', 'textColor', 'fontSize', 'bold', 'italic', 'align', 'valign');

/** The element `xml` of `before` as that of `now`, all but its place; `parts` are those of another picture. */
export function patchElement(
  xml: string,
  before: SheetObject,
  now: SheetObject,
  fitting: Fitting,
  parts: ObjectParts | null,
): string {
  let out = xml;
  if (differs(before, now, 'name', 'hidden')) {
    out = mapTags(out, (element, tag) =>
      element === 'cNvPr'
        ? withAttr(withAttr(tag, 'name', now.name), 'hidden', now.hidden ? 1 : undefined)
        : tag,
    );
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
  return out;
}

function patchShape(xml: string, before: SheetObject, now: SheetObject, fitting: Fitting): string {
  const defaults = objectDefaults(now.kind);
  const isFilled = !isLineKind(now.kind) && differs(before, now, 'fill');
  const isLined = differs(before, now, 'stroke', 'strokeWidth');
  if (!isFilled && !isLined) {
    return xml;
  }
  const line = (known: string | null): string => {
    const own = known ?? fitting.fit('<a:ln/>');
    const colored =
      known === null || differs(before, now, 'stroke')
        ? onChild(own, LINE_ORDER, FILLS, () => fitting.child(paint(now.stroke ?? defaults.stroke)))
        : own;
    return known !== null && !differs(before, now, 'strokeWidth')
      ? colored
      : onTag(colored, (tag) => withAttr(tag, 'w', emu(now.strokeWidth ?? defaults.strokeWidth)));
  };
  return within(xml, 'spPr', (own) => {
    const filled = isFilled
      ? onChild(own, SHAPE_ORDER, FILLS, () => fitting.child(paint(now.fill ?? defaults.fill)))
      : own;
    return isLined
      ? onChild(filled, SHAPE_ORDER, 'ln', (known) => ({ name: 'ln', xml: line(known) }))
      : filled;
  });
}

// ----- Text -----

const RUNS = ['r', 'fld', 'br'];
const LOOKS = ['textColor', 'fontSize', 'bold', 'italic'] as const;

function patchText(xml: string, before: SheetObject, now: SheetObject, fitting: Fitting): string {
  const isTyped = (before.text ?? '') !== (now.text ?? '');
  if (isLineKind(now.kind) || !(isTyped || differs(before, now, ...LOOKS, 'align', 'valign'))) {
    return xml;
  }
  // Of a shape without text the app knows no look, so what it shows now is all its own.
  if (before.text === undefined || !takeApart(xml).children.some(({ name }) => name === 'txBody')) {
    return onChild(xml, ELEMENT_ORDER, 'txBody', () => fitting.child(textXml(now)));
  }
  const { align, valign } = objectDefaults(now.kind);
  return within(xml, 'txBody', (body) => {
    const { tag, children } = takeApart(body);
    const first = children.findIndex(({ name }) => name === 'p');
    const others = children.filter(({ name }) => name !== 'p');
    let paragraphs = children.flatMap(({ name, xml: own }) => (name === 'p' ? [own] : []));
    if (isTyped) {
      paragraphs = retyped(paragraphs, now.text ?? '', fitting);
    }
    if (differs(before, now, ...LOOKS)) {
      const keys = LOOKS.filter((key) => differs(before, now, key));
      paragraphs = paragraphs.map((own) => withLook(own, now, keys, fitting));
    }
    if (differs(before, now, 'align')) {
      const algn = ALIGN[now.align ?? align];
      paragraphs = paragraphs.map((own) =>
        onChild(own, PARAGRAPH_ORDER, 'pPr', (known) => ({
          name: 'pPr',
          xml: onTag(known ?? fitting.fit('<a:pPr/>'), (open) => withAttr(open, 'algn', algn)),
        })),
      );
    }
    others.splice(
      first < 0 ? others.length : first,
      0,
      ...paragraphs.map((own) => ({ name: 'p', xml: own })),
    );
    const whole = putTogether({ tag, children: others });
    return differs(before, now, 'valign')
      ? within(whole, 'bodyPr', (own) =>
          onTag(own, (open) => withAttr(open, 'anchor', VALIGN[now.valign ?? valign])),
        )
      : whole;
  });
}

const paragraphText = (xml: string): string =>
  takeApart(xml)
    .children.map(({ name, xml: own }) =>
      name === 'br'
        ? '\n'
        : RUNS.includes(name)
          ? innerText(takeApart(own).children.find((child) => child.name === 't')?.xml)
          : '',
    )
    .join('');

/** The paragraphs of `text`: those it starts and ends with stay as they are, and the new ones look like the one there. */
function retyped(paragraphs: readonly string[], text: string, fitting: Fitting): string[] {
  const lines = text.split('\n');
  const known = paragraphs.map((own) => ({ own, lines: paragraphText(own).split('\n') }));
  const isAt = (part: readonly string[], at: number): boolean =>
    at >= 0 && part.every((line, i) => lines[at + i] === line);
  let [from, to] = [0, lines.length];
  let [first, last] = [0, known.length];
  while (first < last && from + known[first].lines.length <= to && isAt(known[first].lines, from)) {
    from += known[first].lines.length;
    first += 1;
  }
  while (last > first && to - known[last - 1].lines.length >= from) {
    const at = to - known[last - 1].lines.length;
    if (!isAt(known[last - 1].lines, at)) break;
    to = at;
    last -= 1;
  }
  const like = paragraphs[Math.min(first, paragraphs.length - 1)] ?? '<a:p/>';
  const properties = pieceOf(like, 'pPr') ?? '';
  const run = takeApart(like).children.find(({ name }) => RUNS.includes(name) || name === 'endParaRPr')?.name;
  const look = run && (run === 'endParaRPr' ? pieceOf(like, run) : pieceOf(like, run, 'rPr'));
  const typed = lines.slice(from, to).map((line) => {
    const content =
      line === ''
        ? renamed(look ?? '', 'endParaRPr')
        : `<a:r>${renamed(look ?? '', 'rPr')}<a:t>${escapeXml(line)}</a:t></a:r>`;
    return fitting.fit(`<a:p>${properties}${content}</a:p>`);
  });
  return [...paragraphs.slice(0, first), ...typed, ...paragraphs.slice(last)];
}

/** An element under another name. */
function renamed(xml: string, name: string): string {
  if (xml === '') {
    return '';
  }
  const { tag, children } = takeApart(xml);
  return putTogether({ tag: tag.replace(/^(<(?:[^\s/>:]+:)?)[^\s/>]+/, `$1${name}`), children });
}

/** The paragraph `xml` with the settings `keys` of `now` for all of its text. */
function withLook(
  xml: string,
  now: SheetObject,
  keys: ReadonlyArray<(typeof LOOKS)[number]>,
  fitting: Fitting,
): string {
  const font = (known: string): string => {
    let out = known;
    for (const key of keys) {
      if (key === 'textColor') {
        out = onChild(out, FONT_ORDER, FILLS, () => fitting.child(paint(now.textColor ?? '#000000')));
      } else if (key === 'fontSize') {
        const size = Math.round((now.fontSize ?? TEXT_POINTS) * 100);
        out = onTag(out, (tag) => withAttr(tag, 'sz', size));
      } else {
        out = onTag(out, (tag) => withAttr(tag, key === 'bold' ? 'b' : 'i', now[key] ? 1 : 0));
      }
    }
    return out;
  };
  const { tag, children } = takeApart(xml);
  return putTogether({
    tag,
    children: children.map((child) => {
      if (child.name === 'endParaRPr') {
        return { ...child, xml: font(child.xml) };
      }
      return RUNS.includes(child.name)
        ? {
            ...child,
            xml: onChild(child.xml, ['rPr', 'pPr', 't'], 'rPr', (known) => ({
              name: 'rPr',
              xml: font(known ?? fitting.fit('<a:rPr/>')),
            })),
          }
        : child;
    }),
  });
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
  const backward = now.kind === 'arrow' && isBackward(xml);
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
