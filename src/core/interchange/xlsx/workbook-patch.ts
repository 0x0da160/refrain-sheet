// SPDX-License-Identifier: MIT
/**
 * The few changes beside the worksheets that writing cells into an `.xlsx`
 * file asks for: the workbook is to be recalculated when it is opened, and it
 * has the window that how a worksheet is shown belongs to. Every other
 * character of the part stays.
 */
import { attrOf } from './moved-xml';
import { type ElementSpan, placeFor, prefixed, prefixOf, putTogether, takeApart } from './raw-xml';
import { attrs, escapeXml, tag, XmlScanner } from './xml';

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

/** The elements of a workbook up to its names, as the format orders them. */
const UP_TO_NAMES = [...UP_TO_WINDOWS, 'sheets', 'functionGroups', 'externalReferences', 'definedNames'];

/** A name the format reserves (`_xlnm.Print_Area`) for one sheet. */
export interface SheetName {
  name: string;
  /** The sheet's place among all sheets of the file. */
  sheet: number;
  /** What it names now, or null when the sheet is not to have it. */
  formula: string | null;
  hidden?: boolean;
}

/** The text of a workbook part in which each of `names` stands for what it names now. */
export function withSheetNames(xml: string, names: readonly SheetName[]): string | null {
  const scan = new XmlScanner(xml);
  if (!scan.next() || scan.closing || scan.empty) {
    return null;
  }
  const [start, prefix] = [scan.to, prefixOf(xml.slice(scan.from, scan.to))];
  const elements: ElementSpan[] = [];
  while (scan.next() && !scan.closing) {
    const { name, from } = scan;
    scan.skipElement();
    elements.push({ name, from, to: scan.to });
  }
  const known = elements.find(({ name }) => name === 'definedNames');
  const list = takeApart(known ? xml.slice(known.from, known.to) : `<${prefix}definedNames/>`);
  for (const { name, sheet, formula, hidden } of names) {
    const at = list.children.findIndex(
      ({ xml: own }) =>
        attrOf(own, 'name')?.toLowerCase() === name.toLowerCase() &&
        attrOf(own, 'localSheetId') === String(sheet),
    );
    const now = tag('definedName', { name, localSheetId: sheet, hidden }, escapeXml(formula ?? ''));
    const made = formula === null ? [] : [{ name: 'definedName', xml: prefixed(now, prefix) }];
    list.children.splice(at < 0 ? list.children.length : at, at < 0 ? 0 : 1, ...made);
  }
  const before = elements.filter((element) => UP_TO_NAMES.includes(element.name));
  const at = known?.from ?? placeFor('definedNames', UP_TO_NAMES, before, start);
  const text = list.children.length === 0 ? '' : putTogether(list);
  return `${xml.slice(0, at)}${text}${xml.slice(known?.to ?? at)}`;
}
