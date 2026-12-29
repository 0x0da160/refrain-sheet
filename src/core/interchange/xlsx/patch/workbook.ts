// SPDX-License-Identifier: MIT
/**
 * The few changes beside the worksheets that writing cells into an `.xlsx`
 * file asks for: the workbook is to be recalculated when it is opened, it
 * says which worksheets are hidden, and it has the window that how one is
 * shown belongs to. Every other character of the part stays.
 */
import { attrOf, mapElements, mapTags, onTag, withText } from '../move/xml';
import { type ElementSpan, placeFor, prefixed, prefixOf, putTogether, takeApart, withAttr } from '../raw-xml';
import { type DefinedNameElement, type NameInFile, newDefinedName } from '../write/names';
import { attrs, encodeXString, numAttr, XmlScanner } from '../xml';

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

/** What makes a name one of a macro. */
const OF_MACROS = ['function', 'vbProcedure', 'xlm', 'functionGroupId', 'shortcutKey'];

/** The element `own` of a name with what `now` says of it. */
function renewed(own: string, now: DefinedNameElement): string {
  const { name, formula, hidden } = now;
  const comment = now.comment === undefined ? undefined : encodeXString(now.comment);
  const said: Array<[string, string | number | undefined]> = [
    ['name', name],
    ['comment', comment],
    ['hidden', hidden ? 1 : undefined],
    ...OF_MACROS.map((key): [string, undefined] => [key, undefined]),
  ];
  return onTag(withText(own, formula), (open) =>
    said.reduce(
      (made, [key, value]) =>
        (attrOf(made, key) ?? undefined) === value ? made : withAttr(made, key, value),
      open,
    ),
  );
}

/** The text of a workbook part in which each of `names` stands for what it does now. */
export function withNames(xml: string, names: readonly NameInFile[]): string | null {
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
  const keyOf = (name: string, sheet: string | number | null): string =>
    `${sheet ?? ''}!${name.toLowerCase()}`;
  const places = new Map<string, number>();
  list.children.forEach(({ xml: own }, i) => {
    const key = keyOf(attrOf(own, 'name') ?? '', attrOf(own, 'localSheetId'));
    if (!places.has(key)) places.set(key, i);
  });
  const now: Array<{ name: string; xml: string } | null> = [...list.children];
  for (const own of names) {
    const { name, sheet, formula } = own;
    const at = places.get(keyOf(name, sheet)) ?? now.length;
    const known = now[at]?.xml ?? null;
    if (formula === null) {
      now[at] = null;
    } else {
      const made = { ...own, formula };
      now[at] = {
        name: 'definedName',
        xml: known === null ? prefixed(newDefinedName(made), prefix) : renewed(known, made),
      };
    }
  }
  list.children = now.filter((child) => child !== null);
  const before = elements.filter((element) => UP_TO_NAMES.includes(element.name));
  const at = known?.from ?? placeFor('definedNames', UP_TO_NAMES, before, start);
  const text = list.children.length === 0 ? '' : putTogether(list);
  return `${xml.slice(0, at)}${text}${xml.slice(known?.to ?? at)}`;
}

const isHidden = (sheet: string): boolean => (attrOf(sheet, 'state') ?? 'visible') !== 'visible';

/**
 * The text of a workbook part whose sheets are hidden or shown as `hidden`
 * says by their places in it. One hidden in a way of its own, which only a
 * macro undoes, stays so, and the file does not open on a hidden one.
 */
export function withHiddenSheets(xml: string, hidden: ReadonlyMap<number, boolean>): string {
  let shown: boolean[] = [];
  let changed = false;
  const listed = mapElements(
    xml,
    new Map([
      [
        'sheets',
        (own: string) => {
          const list = takeApart(own);
          const sheets = list.children.filter(({ name }) => name === 'sheet');
          for (const [i, sheet] of sheets.entries()) {
            const now = hidden.get(i);
            if (now !== undefined && now !== isHidden(sheet.xml)) {
              changed = true;
              sheet.xml = withAttr(sheet.xml, 'state', now ? 'hidden' : undefined);
            }
          }
          shown = sheets.map(({ xml: sheet }) => !isHidden(sheet));
          return changed ? putTogether(list) : own;
        },
      ],
    ]),
  );
  if (!changed) {
    return xml;
  }
  const openedOn = (own: string): string =>
    mapTags(own, (name, view) => {
      const at = name === 'workbookView' ? (numAttr(attrOf(view, 'activeTab')) ?? 0) : -1;
      const next = shown.indexOf(true, at);
      return at < 0 || shown[at] ? view : withAttr(view, 'activeTab', next < 0 ? shown.indexOf(true) : next);
    });
  return mapElements(listed, new Map([['bookViews', openedOn]]));
}

/** The text of a worksheet part that is not among the ones selected, as a hidden one cannot be. */
export function unselected(xml: string): string {
  const [view] = /<(?:[\w.-]+:)?sheetView\s[^>]*>/.exec(xml) ?? [];
  return view === undefined ? xml : xml.replace(view, () => withAttr(view, 'tabSelected', undefined));
}
