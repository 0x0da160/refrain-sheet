// SPDX-License-Identifier: MIT
/** The parts of a series in a chart part: its cells, its name and its slices. */
import { type Area, readArea } from '../area';
import { innermost, POINT_PARTS, SIZES } from './layout';
import { numberIn } from './plots';
import { val } from './write';
import { innerText, mapElements, onTag, textIn } from '../move/xml';
import type { Fitting } from '../patch/fitting';
import { childOf, pieceOf, putTogether, type RawChild, takeApart, withAttr, within } from '../raw-xml';

export const SERIES_ORDER = [
  ...['idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'pictureOptions', 'marker', 'explosion', 'dPt'],
  ...['dLbls', 'trendline', 'errBars', 'cat', 'val', 'xVal', 'yVal', 'bubbleSize', 'bubble3D'],
  ...['smooth', 'shape', 'extLst'],
];
/** What of a series says which cells it shows. */
export const SOURCES = ['tx', 'cat', 'val', SIZES] as const;
export type SourceName = (typeof SOURCES)[number];

export const POINT_ORDER = [
  'idx',
  'invertIfNegative',
  'marker',
  'bubble3D',
  'explosion',
  'spPr',
  'pictureOptions',
  'extLst',
];

/** Whether the series `xml` is one of points. Most have no such text at all, which takes less than reading them. */
const isOfPoints = (xml: string): boolean =>
  xml.includes(POINT_PARTS.val) && pieceOf(xml, POINT_PARTS.val) !== null;

/** What the part `name` is called in the series `xml`: one of points has names of its own. */
export const partName = (xml: string, name: SourceName): string =>
  (isOfPoints(xml) ? POINT_PARTS[name] : undefined) ?? name;

/** The element `xml` under the name `name`. */
export function renamed(xml: string, name: string): string {
  const { tag, children } = takeApart(xml);
  return putTogether({ tag: tag.replace(/^(<(?:[^\s/>:]+:)?)[^\s/>]+/, `$1${name}`), children });
}

/** The reference to the cells that the part `name` of the series `xml` is in, or an empty text. */
const formulaIn = (xml: string, name: SourceName): string =>
  ['strRef', 'numRef', 'multiLvlStrRef']
    .map((ref) => textIn(xml, partName(xml, name), ref, 'f'))
    .find((f) => f !== '') ?? '';

/** The cells that the part `name` of the series `xml` is in; null when it names none, or more than one range. */
export function areaIn(xml: string, name: SourceName): Area | null {
  const own = (part: SourceName): Area | null => {
    const formula = formulaIn(xml, part);
    return readArea(formula.slice(formula.lastIndexOf('!') + 1));
  };
  const area = own(name);
  return area && name === 'cat' ? innermost(area, own('val')) : area;
}

/** Whether two series have the part `name` in the same cells, written with or without quotes. */
export function isSameCells(a: string, b: string, name: SourceName): boolean {
  const [own, other] = [a, b].map((xml) => formulaIn(xml, name).replace(/['$]/g, ''));
  return own !== '' && own === other;
}

/** Whether the names of the categories of two series are in the same cells, with groups around them in `a`. */
export const isSameNames = (a: string, b: string, name: SourceName): boolean =>
  name === 'cat' &&
  textIn(a, partName(a, 'cat'), 'multiLvlStrRef', 'f') !== '' &&
  JSON.stringify(areaIn(a, 'cat')) === JSON.stringify(areaIn(b, 'cat'));

/** The series `xml` as number `n` of its chart. */
export const numbered = (xml: string, n: number): string =>
  ['idx', 'order'].reduce(
    (now, name) => within(now, name, (own) => onTag(own, (tag) => withAttr(tag, 'val', n))),
    xml,
  );

/** The name the series `xml` has stored, or null. */
export function nameIn(xml: string): string | null {
  const tx = childOf(takeApart(xml), 'tx');
  const values: string[] = [];
  mapElements(tx ?? '', new Map([['v', (own) => (values.push(innerText(own)), own)]]));
  return values[0] ?? null;
}

/** The pie's series `xml` with its slice number `n` as `change` gives it back, in the order of the slices. */
export function withSlice(
  xml: string,
  n: number,
  change: (slice: string) => string,
  fitting: Fitting,
): string {
  const { tag, children } = takeApart(xml);
  const numberOf = (own: RawChild): number => (own.name === 'dPt' ? (numberIn(own.xml, 'idx') ?? -1) : -1);
  const known = children.findIndex((own) => numberOf(own) === n);
  if (known >= 0) {
    children[known] = { name: 'dPt', xml: change(children[known].xml) };
    return putTogether({ tag, children });
  }
  const made = {
    name: 'dPt',
    xml: change(fitting.fit(`<c:dPt>${val('idx', n)}${val('bubble3D', false)}</c:dPt>`)),
  };
  const place = SERIES_ORDER.indexOf('dPt');
  const after = children.findIndex((own) => numberOf(own) > n || SERIES_ORDER.indexOf(own.name) > place);
  children.splice(after < 0 ? children.length : after, 0, made);
  return putTogether({ tag, children });
}
