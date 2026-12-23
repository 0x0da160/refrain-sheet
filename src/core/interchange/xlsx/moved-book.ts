// SPDX-License-Identifier: MIT
/**
 * The workbook part once its worksheets, and rows and columns on them,
 * changed places: the list of sheets, the names it defines, and the
 * settings that say which sheet they are about by its place.
 */
import type { FormulaMover } from './file-refs';
import { readFileFormula } from './file-refs';
import { attrOf, innerText, mapChildren, mapElements, mapTags, withText } from './moved-xml';
import { putTogether, takeApart, withAttr } from './raw-xml';
import { numAttr, tag } from './xml';

/** A worksheet of the file as it is to be. */
export interface BookPlace {
  /** Its place among all sheets of the file before, or null for a new one. */
  readonly index: number | null;
  readonly name: string;
  /** The relationship to its part, for a new one. */
  readonly rel?: string;
  /** Its filter is gone. */
  readonly unfiltered: boolean;
}

/** The names the format keeps for itself, which go when what they name is gone. */
const BUILT_IN = /^_xlnm\./i;
/** Those of them that are something over their cells, not references to them. */
const RANGES = /^_xlnm\.(?:Print_Area|Print_Titles|_FilterDatabase)$/i;

/** The sheets of the file in their new order: those that are no worksheets stay after the one they followed. */
function ordered(
  nodes: readonly string[],
  places: readonly BookPlace[],
  isWorksheet: (index: number) => boolean,
): Array<BookPlace | number> {
  const kept = new Set(places.map(({ index }) => index));
  const after = new Map<number, number[]>();
  let last = -1;
  nodes.forEach((_, i) => {
    if (kept.has(i)) {
      last = i;
    } else if (!isWorksheet(i)) {
      after.set(last, [...(after.get(last) ?? []), i]);
    }
  });
  return [
    ...(after.get(-1) ?? []),
    ...places.flatMap((place) => [place, ...(after.get(place.index ?? NaN) ?? [])]),
  ];
}

/**
 * The workbook part `xml` with its worksheets as `places` says.
 * `isWorksheet` tells the worksheets among the sheets of the file from
 * charts and others that have no cells.
 */
export function movedBook(
  xml: string,
  places: readonly BookPlace[],
  isWorksheet: (index: number) => boolean,
  formulas: FormulaMover,
): string {
  let ids: ReadonlyArray<number | null> = [];
  let order: ReadonlyArray<BookPlace | number> = [];
  let visible: boolean[] = [];
  /** Where the sheet at a place of the file is now, or -1. */
  const placeOf = (index: number): number =>
    order.findIndex((entry) => (typeof entry === 'number' ? entry : entry.index) === index);

  const sheets = (own: string): string => {
    const { tag: open, children } = takeApart(own);
    const nodes = children.filter(({ name }) => name === 'sheet').map((node) => node.xml);
    order = ordered(nodes, places, isWorksheet);
    let id = nodes.reduce((most, node) => Math.max(most, numAttr(attrOf(node, 'sheetId')) ?? 0), 0);
    const prefix = /^<([\w.-]+:)?/.exec(open)?.[1] ?? '';
    // Some files declare the prefix of the relationships on each of the elements.
    const relation = /\s([\w.-]+:id)\s*=/.exec(nodes[0])?.[1] ?? 'r:id';
    const space = `xmlns:${relation.replace(/:id$/, '')}`;
    const declared = { [space]: attrOf(nodes[0], space) ?? undefined };
    const made = order.map((entry) => {
      if (typeof entry === 'number') {
        return nodes[entry];
      }
      const { index, name, rel } = entry;
      if (index === null) {
        return tag(`${prefix}sheet`, { ...declared, name, sheetId: ++id, [relation]: rel });
      }
      return attrOf(nodes[index], 'name') === name ? nodes[index] : withAttr(nodes[index], 'name', name);
    });
    ids = made.map((node) => numAttr(attrOf(node, 'sheetId')));
    visible = made.map((node) => /^(?:hidden|veryHidden)$/.exec(attrOf(node, 'state') ?? '') === null);
    if (!visible.includes(true)) {
      made[0] = withAttr(made[0], 'state', undefined); // a workbook shows at least one sheet
      visible[0] = true;
    }
    return putTogether({ tag: open, children: made.map((node) => ({ name: 'sheet', xml: node })) });
  };

  const definedName = (own: string): string | null => {
    const local = numAttr(attrOf(own, 'localSheetId'));
    const place = local === null ? null : placeOf(local);
    if (place === -1) {
      return null;
    }
    const name = attrOf(own, 'name') ?? '';
    const entry = place === null ? undefined : order[place];
    if (/^_xlnm\._FilterDatabase$/i.test(name) && typeof entry === 'object' && entry.unfiltered) {
      return null;
    }
    const text = innerText(own);
    const formula = readFileFormula(text);
    let now = RANGES.test(name) ? formulas.moveRanges(formula) : formulas.move(formula, '');
    if (BUILT_IN.test(name) && now !== text) {
      now = now.replace(/(?<=^|,)#REF!(?:,|$)/g, '').replace(/,$/, '');
      if (now === '') return null;
    }
    const moved = now === text ? own : withText(own, now);
    return place === null || place === local
      ? moved
      : moved.replace(/^<[^>]*>/, (open) => withAttr(open, 'localSheetId', place));
  };

  // The sheet that was shown, or where that is gone the next one still there, or the last one.
  const shown = (index: number): number => {
    const later = order.flatMap((entry, place) => {
      const at = typeof entry === 'number' ? entry : (entry.index ?? -1);
      return at >= index && (at === index || visible[place]) ? [{ at, place }] : [];
    });
    later.sort((a, b) => a.at - b.at);
    return later[0]?.place ?? visible.lastIndexOf(true);
  };
  const views = (own: string): string =>
    mapTags(own, (name, open) => {
      if (name !== 'workbookView') {
        return open;
      }
      return ['activeTab', 'firstSheet'].reduce((now, key) => {
        const at = numAttr(attrOf(now, key)) ?? 0;
        // Tabs that are not scrolled stay so: a sheet put first is to be seen.
        const stays = shown(at) === at || (key === 'firstSheet' && at === 0);
        return stays ? now : withAttr(now, key, shown(at));
      }, open);
    });
  const customViews = (own: string): string =>
    mapTags(own, (name, open) => {
      const id = name === 'customWorkbookView' ? numAttr(attrOf(open, 'activeSheetId')) : null;
      return id === null || ids.includes(id) ? open : withAttr(open, 'activeSheetId', ids[0] ?? 1);
    });

  // The list of sheets comes first: everything else is told by the places in it.
  const listed = mapElements(xml, new Map([['sheets', sheets]]));
  return mapElements(
    listed,
    new Map<string, (own: string) => string | null>([
      ['bookViews', views],
      [
        'definedNames',
        (own) => {
          const now = mapChildren(own, (name, node) => (name === 'definedName' ? definedName(node) : node));
          return takeApart(now).children.length === 0 ? null : now;
        },
      ],
      ['customWorkbookViews', customViews],
    ]),
  );
}
