// SPDX-License-Identifier: MIT
/**
 * Links written into an `.xlsx` file: all of them into a new worksheet part,
 * and the ones the user changed into one the file has, where the others stay
 * as they are. An address is in a relationship of the part, a place in the
 * file in the element itself.
 */
import { linkPlace, placeTarget } from '../../../link-target';
import {
  type LinkGoal,
  linkIndex,
  sameGoal,
  type SheetLink,
  type SheetLinks,
} from '../../../workbook/sheet/links';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, areaLabel, clipArea, isPartOnSheet, LAST_ROW } from '../area';
import type { FormulaScope } from '../read/formula';
import { readLinks } from '../read/links';
import type { PackagePatch } from '../patch/package';
import { onTag } from '../move/xml';
import { namespacesIn, prefixed, putTogether, type RawChild, takeApart, withAttr } from '../raw-xml';
import { MAX_COL_INDEX } from '../read/sheet';
import type { SheetTail } from '../sheet/tail';
import { attrs, XmlScanner } from '../xml';

/** What other applications take: links on one worksheet, and characters of an address and of a note. */
const MAX_LINKS = 65_530;
const MAX_ADDRESS = 2_079;
const MAX_TOOLTIP = 255;

/** Characters an address in the package may not have as they are. */
// eslint-disable-next-line no-control-regex -- the control characters are what it finds
const UNSAFE = /[\s<>"{}|^`\u0000-\u001f\ud800-\udfff]/gu;

const escaped = (address: string): string =>
  address.replace(UNSAFE, (char) => (/[\ud800-\udfff]/u.test(char) ? '%EF%BF%BD' : encodeURIComponent(char)));

/** The two parts of a link as the format has them; null when they are more than it can hold. */
function partsOf(
  { target }: LinkGoal,
  sheetName: (name: string) => string | null,
): { address?: string; location?: string } | null {
  if (target.startsWith('#')) {
    const place = linkPlace(target);
    const sheet = place?.sheet ? sheetName(place.sheet) : null;
    const location = (place && sheet ? placeTarget(sheet, place.range) : target).slice(1);
    return location.length > MAX_ADDRESS ? null : { location };
  }
  const cut = /^mailto:/i.test(target) ? -1 : target.indexOf('#');
  const address = escaped(cut < 0 ? target : target.slice(0, cut));
  const location = cut < 0 ? '' : target.slice(cut + 1);
  if (address.length > MAX_ADDRESS || location.length > MAX_ADDRESS) {
    return null;
  }
  return location === '' ? { address } : { address, location };
}

/** What a relationship says that has a link of an object, whose element has the note alone. */
export interface LinkTarget {
  Target: string;
  TargetMode?: 'External';
}

/** The relationship for the link of an object; null when the format cannot hold it. */
export function linkTarget(goal: LinkGoal, sheetName: (name: string) => string | null): LinkTarget | null {
  const parts = partsOf(goal, sheetName);
  if (!parts) {
    return null;
  }
  const { address, location } = parts;
  const place = location === undefined ? '' : `#${location}`;
  return address === undefined ? { Target: place } : { Target: address + place, TargetMode: 'External' };
}

export const tooltipOf = ({ tip }: LinkGoal): string | undefined => tip?.slice(0, MAX_TOOLTIP);

interface LinkContext {
  /** The name in the file of a worksheet of the app. */
  sheetName(name: string): string | null;
  /** The ids of relationships to these addresses, which are all different. */
  relate(addresses: readonly string[]): ReadonlyMap<string, string>;
  lose(link: SheetLink): void;
}

/** The elements for `links`, on a worksheet with room for `room`, whose relationships have the prefix `prefix`. */
function hyperlinkElements(links: SheetLinks, prefix: string, room: number, ctx: LinkContext): string[] {
  const written = links.flatMap((link, i) => {
    const area = clipArea(link, LAST_ROW + 1, MAX_COL_INDEX + 1);
    const parts = area && i < room ? partsOf(link, ctx.sheetName) : null;
    if (!parts) {
      ctx.lose(link);
    }
    return area && parts ? [{ area, parts, tip: tooltipOf(link) }] : [];
  });
  const ids = ctx.relate([...new Set(written.flatMap(({ parts }) => parts.address ?? []))]);
  return written.map(({ area, parts: { address, location }, tip }) => {
    const id = address === undefined ? undefined : ids.get(address);
    return `<hyperlink${attrs({ ref: areaLabel(area), [`${prefix}:id`]: id, location, tooltip: tip })}/>`;
  });
}

/** The links of a new worksheet part. */
export function hyperlinks(links: SheetLinks, ctx: LinkContext): string {
  const elements = hyperlinkElements(links, 'r', MAX_LINKS, ctx);
  return elements.length === 0 ? '' : `<hyperlinks>${elements.join('')}</hyperlinks>`;
}

interface Hyperlink {
  ref?: string;
  id?: string;
  location?: string;
  tooltip?: string;
}

/** The attributes of an element by their names without a prefix. */
function attributesOf(xml: string): Hyperlink {
  const scan = new XmlScanner(xml);
  scan.next();
  const read = (name: string): string | undefined => scan.attr(name) ?? undefined;
  return { ref: read('ref'), id: read('id'), location: read('location'), tooltip: read('tooltip') };
}

export interface LinkPatch extends Omit<LinkContext, 'relate'> {
  patch: PackagePatch;
  /** The worksheet's part, the start tag of its root and the prefix of its names. */
  path: string;
  root: string;
  prefix: string;
  sheet: Worksheet;
  scope: FormulaScope;
}

/**
 * The element `xml` leading where `goal` does, with whatever else it says;
 * null when that takes another address than the one it has.
 */
function withGoal(xml: string, { id }: Hyperlink, goal: LinkGoal, ctx: LinkPatch): string | null {
  const relationship = id === undefined ? undefined : ctx.patch.view().rel(ctx.path, id);
  const parts = partsOf(goal, ctx.sheetName);
  return parts && parts.address === relationship?.target
    ? onTag(xml, (tag) => withAttr(withAttr(tag, 'location', parts.location), 'tooltip', tooltipOf(goal)))
    : null;
}

/** Have the part hold the links of `sheet`; relationships only links that are gone had go too. */
export function patchLinks(tail: SheetTail, ctx: LinkPatch): void {
  const { patch, path, root, prefix, sheet } = ctx;
  const { rowCount, columnCount } = sheet;
  const lists = tail.all('hyperlinks').map(takeApart);
  const children = lists.flatMap((list) => list.children).filter(({ name }) => name === 'hyperlink');
  const elements = children.map(({ xml }) => attributesOf(xml));
  const pack = patch.view();
  const inFile = readLinks(elements, {
    relationship: (id) => pack.rel(path, id),
    ...{ scope: ctx.scope, rowCount, columnCount },
  });
  const links = linkIndex(sheet.links);
  const known = new Set<SheetLink>();
  /** The elements that say what the app has for their cells, as they are or with another place or note. */
  const kept = inFile.map(({ area, link }, i) => {
    const own = area && link && links.at(area.top, area.left);
    if (!own || known.has(own) || !isPartOnSheet(own, area, rowCount, columnCount)) {
      return null;
    }
    const xml = sameGoal(own, link) ? children[i].xml : withGoal(children[i].xml, elements[i], own, ctx);
    if (xml !== null) {
      known.add(own);
    }
    return xml;
  });
  const added = sheet.links.filter((link) => !known.has(link));
  const gone = inFile.flatMap(({ link }, i) => (link && kept[i] === null ? [link] : []));
  if (added.length === 0 && children.every(({ xml }, i) => !inFile[i].link || kept[i] === xml)) {
    return;
  }
  // One the app does not show stays, unless it is for a cell whose link is another one now.
  const [now, before] = [linkIndex(added), linkIndex(gone)];
  const isFree = (area: Area | null): boolean =>
    area === null || (now.touching(area).length === 0 && before.touching(area).length === 0);
  const left = inFile.map(({ area, link }, i) => (link ? kept[i] : isFree(area) ? children[i].xml : null));

  const namespace = patch.namespaces.relationships;
  const bound = [...namespacesIn(root)].find(([name, value]) => name !== '' && value === namespace)?.[0];
  const made = hyperlinkElements(added, bound ?? 'r', MAX_LINKS - left.filter(Boolean).length, {
    ...ctx,
    relate: (addresses) => patch.relateExternal(path, 'hyperlink', addresses),
  }).map((xml): RawChild => ({
    name: 'hyperlink',
    xml: prefixed(bound ? xml : xml.replace(' ', ` xmlns:r="${namespace}" `), prefix),
  }));
  const tag = lists[0]?.tag ?? prefixed('<hyperlinks>', prefix);
  const all = [...left.flatMap((xml) => (xml === null ? [] : [{ name: 'hyperlink', xml }])), ...made];
  tail.set('hyperlinks', all.length === 0 ? [] : [putTogether({ tag, children: all })]);

  const used = new Set(elements.flatMap(({ id }, i) => (left[i] !== null && id !== undefined ? [id] : [])));
  const unused = elements.flatMap(({ id }, i) =>
    left[i] === null && id !== undefined && !used.has(id) ? [id] : [],
  );
  patch.unrelate(path, new Set(unused));
}
