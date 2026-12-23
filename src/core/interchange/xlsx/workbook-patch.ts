// SPDX-License-Identifier: MIT
/**
 * The few changes beside the worksheets that writing cells into an `.xlsx`
 * file asks for: the workbook is to be recalculated when it is opened, its
 * list of formula cells goes when it is no longer right, and it has the window
 * that how a worksheet is shown belongs to. Every other character of these
 * parts stays.
 */
import type { XlsxPackage } from './package';
import { type ElementSpan, placeFor, prefixOf } from './raw-xml';
import { attrs, XmlScanner } from './xml';

const CONTENT_TYPES = '[Content_Types].xml';
/** The elements of a workbook that come before its calculation settings, as the format orders them. */
const BEFORE_CALCULATION = new Set(['sheets', 'functionGroups', 'externalReferences', 'definedNames']);

/** The text of a workbook part with the setting that has formulas worked out when the file is opened. */
export function recalculatedOnOpening(xml: string): string | null {
  const scan = new XmlScanner(xml);
  let depth = 0;
  let after = -1;
  while (scan.next()) {
    if (scan.closing) {
      depth -= 1;
      if (depth === 1 && BEFORE_CALCULATION.has(scan.name)) {
        after = scan.to;
      }
      continue;
    }
    if (depth === 1 && scan.name === 'calcPr') {
      const tag = xml.slice(scan.from, scan.to);
      const known = /\sfullCalcOnLoad\s*=\s*(?:"[^"]*"|'[^']*')/.exec(tag);
      const at = scan.from + (known ? known.index : tag.length - (tag.endsWith('/>') ? 2 : 1));
      return `${xml.slice(0, at)} fullCalcOnLoad="1"${xml.slice(at + (known?.[0].length ?? 0))}`;
    }
    if (depth === 1 && scan.empty && BEFORE_CALCULATION.has(scan.name)) {
      after = scan.to;
    }
    depth += scan.empty ? 0 : 1;
  }
  if (after < 0) {
    return null;
  }
  const prefix = /<([^\s/>:]+:)?workbook[\s>]/.exec(xml)?.[1] ?? '';
  return `${xml.slice(0, after)}<${prefix}calcPr${attrs({ fullCalcOnLoad: true })}/>${xml.slice(after)}`;
}

/** The elements of a workbook up to its windows, as the format orders them. */
const UP_TO_WINDOWS = [
  'fileVersion',
  'fileSharing',
  'workbookPr',
  'AlternateContent',
  'workbookProtection',
  'bookViews',
];

/** The text of a workbook part that has a window for its worksheets to be shown in. */
export function withWindow(xml: string): string | null {
  const scan = new XmlScanner(xml);
  if (!scan.next() || scan.closing || scan.empty) {
    return null;
  }
  const [start, prefix] = [scan.to, prefixOf(xml.slice(scan.from, scan.to))];
  const before: ElementSpan[] = [];
  while (scan.next() && !scan.closing && scan.name !== 'sheets') {
    const { name, from } = scan;
    if (name === 'bookViews') {
      return xml;
    }
    scan.skipElement();
    before.push({ name, from, to: scan.to });
  }
  const at = placeFor('bookViews', UP_TO_WINDOWS, before, start);
  const window = `<${prefix}bookViews><${prefix}workbookView/></${prefix}bookViews>`;
  return `${xml.slice(0, at)}${window}${xml.slice(at)}`;
}

/** `xml` without the elements `matches` says yes to at their opening tag. */
function without(xml: string, matches: (scan: XmlScanner) => boolean): string {
  const scan = new XmlScanner(xml);
  let out = '';
  let copied = 0;
  while (scan.next()) {
    if (!scan.closing && matches(scan)) {
      out += xml.slice(copied, scan.from);
      scan.skipElement();
      copied = scan.to;
    }
  }
  return out + xml.slice(copied);
}

/**
 * Take the part related to the workbook at `book` by `type` out of the
 * package: `parts` gets what changes. False when it cannot be done.
 */
export function removePart(
  pack: XlsxPackage,
  book: string,
  type: string,
  parts: Map<string, Uint8Array | null>,
): boolean {
  const path = pack.partOfType(book, type);
  if (path === null || !pack.has(path)) {
    return true;
  }
  const cut = book.lastIndexOf('/') + 1;
  const relsPath = `${book.slice(0, cut)}_rels/${book.slice(cut)}.rels`;
  const rels = pack.source(relsPath);
  const types = pack.source(CONTENT_TYPES);
  if (rels === null || types === null) {
    return false;
  }
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
  const ids = new Set(pack.rels(book).flatMap((rel) => (rel.type === type ? [rel.id] : [])));
  const isRelated = (scan: XmlScanner): boolean =>
    scan.name === 'Relationship' && ids.has(scan.attr('Id') ?? '');
  const isItsType = (scan: XmlScanner): boolean =>
    scan.name === 'Override' && scan.attr('PartName')?.toLowerCase() === `/${path.toLowerCase()}`;
  parts.set(relsPath.toLowerCase(), encode(without(rels, isRelated)));
  parts.set(CONTENT_TYPES.toLowerCase(), encode(without(types, isItsType)));
  parts.set(path.toLowerCase(), null);
  return true;
}
