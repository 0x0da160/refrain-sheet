// SPDX-License-Identifier: MIT
/**
 * The few changes beside the worksheets that writing cells into an `.xlsx`
 * file asks for: the workbook is to be recalculated when it is opened, and it
 * has the window that how a worksheet is shown belongs to. Every other
 * character of the part stays.
 */
import { type ElementSpan, placeFor, prefixOf } from './raw-xml';
import { attrs, XmlScanner } from './xml';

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
