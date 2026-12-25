// SPDX-License-Identifier: MIT
/**
 * The links of cells as the rest of the app meets them: which cell has one,
 * and what becomes of them when cells are emptied, pasted or moved. The links
 * themselves are `src/core/workbook/sheet/links.ts`.
 *
 * A cell that gets a link here also gets the look of one, unless its text has
 * a color or an underline of its own, and loses that look with the link.
 *
 * A formula with `HYPERLINK` gives its cells links too. They are the formula's
 * and not the cells', so they are read from its result and kept nowhere.
 */
import type { CellRange } from '../../core/clipboard';
import { isWorkbook } from '../../core/editor-document';
import {
  applyCellStylePatch,
  type CellStyle,
  type CellStylePatch,
  cellStylesEqual,
} from '../../core/workbook/cell/style';
import { formulaTarget } from '../../core/workbook/formula-links';
import type { Operation, StyleChange } from '../../core/workbook/history';
import { mergeIndex } from '../../core/workbook/merged-cells';
import { overlap, type RangeIndex } from '../../core/workbook/range-index';
import type { RsfDocument } from '../../core/rsf/document';
import {
  blocksOf,
  type CellOf,
  type LinkGoal,
  linkIndex,
  linksEqual,
  objectsWithPlaces,
  type SheetLink,
  type SheetLinks,
  shiftLinksForInsert,
  withLinks,
  withoutLinkedAreas,
  withoutLinks,
  withPlaces,
} from '../../core/workbook/sheet/links';
import type { Worksheet } from '../../core/workbook/worksheet';
import { shownCell } from './merged-cells';
import type { Selection, Tab } from './types';

const goalOf = ({ target, tip }: LinkGoal): LinkGoal => (tip === undefined ? { target } : { target, tip });

/** The links of the sheet a tab shows (none for a CSV table). */
export const linksOf = ({ doc }: Pick<Tab, 'doc'>): RangeIndex<SheetLink> =>
  linkIndex(isWorkbook(doc) ? doc.activeSheet.links : []);

/** The link the cell shown at `row`, `col` has of its own, or null. */
export function linkAt(tab: Pick<Tab, 'doc'>, row: number, col: number): SheetLink | null {
  const links = linksOf(tab);
  if (links.ranges.length === 0) {
    return null;
  }
  const cell = shownCell(tab, { row, col });
  return links.at(cell.row, cell.col);
}

/** Where the formula that fills the cell shown at `row`, `col` says with `HYPERLINK` that it leads, or null. */
function formulaGoal({ doc, name }: Pick<Tab, 'doc' | 'name'>, at: Selection): LinkGoal | null {
  if (!isWorkbook(doc)) {
    return null;
  }
  const { row, col } = shownCell({ doc }, at);
  const target = formulaTarget(doc, doc.activeSheet, row, col);
  // `[Name.xlsx]Sheet1!A1` is a place in this file when that is its name.
  const own = `[${name}]`;
  const isHere = target?.slice(0, own.length).toLowerCase() === own.toLowerCase();
  return target === null ? null : { target: isHere ? `#${target.slice(own.length)}` : target };
}

/** Where the cell shown at `row`, `col` leads: by a link of its own, or else by its formula. */
export const goalAt = (tab: Pick<Tab, 'doc' | 'name'>, row: number, col: number): LinkGoal | null =>
  linkAt(tab, row, col) ?? formulaGoal(tab, { row, col });

// ----- The look of a link -----

/** A blue of the color picker that reads well on a light cell and still does on a dark one. */
export const LINK_LOOK = { textColor: '#006ae5', underline: true } as const;
const NO_LINK_LOOK: CellStylePatch = { textColor: null, underline: false };

const hasOwnLook = (style: CellStyle | null): boolean =>
  style?.textColor !== undefined || style?.underline === true || style?.runs !== undefined;

const looksLinked = (style: CellStyle | null): boolean =>
  style?.textColor === LINK_LOOK.textColor && style.underline === true;

/** What of the looks of the cells in `area` changes when they get (`linked`) or lose a link. */
function lookChanges(
  sheet: Worksheet,
  area: CellRange,
  isChanged: (at: Selection) => boolean,
  linked: boolean,
) {
  const changes: StyleChange[] = [];
  for (let row = area.top; row <= area.bottom; row++) {
    for (let col = area.left; col <= area.right; col++) {
      const before = sheet.getStyle(row, col);
      if ((linked ? !hasOwnLook(before) : looksLinked(before)) && isChanged({ row, col })) {
        const after = applyCellStylePatch(before, linked ? LINK_LOOK : NO_LINK_LOOK);
        if (!cellStylesEqual(before, after)) changes.push({ row, col, before, after });
      }
    }
  }
  return changes;
}

/** The operations that give `sheet` the links `after`, and its cells the look that goes with them. */
export function linkOps(sheet: Worksheet, after: SheetLinks): Operation[] {
  const { id: sheetId, links: before, merges } = sheet;
  if (linksEqual(before, after)) {
    return [];
  }
  const [then, now] = [linkIndex(before), linkIndex(after)];
  const known = new Set<SheetLink>(before);
  const still = new Set<SheetLink>(after);
  const shown = mergeIndex(merges);
  const changes = [
    ...before
      .filter((link) => !still.has(link))
      .flatMap((link) => lookChanges(sheet, link, ({ row, col }) => now.at(row, col) === null, false)),
    ...after
      .filter((link) => !known.has(link))
      .flatMap((link) =>
        lookChanges(
          sheet,
          link,
          ({ row, col }) => then.at(row, col) === null && !shown.covers(row, col),
          true,
        ),
      ),
  ];
  return [
    { type: 'links', before, after, sheetId },
    ...(changes.length > 0 ? [{ type: 'styles' as const, changes, sheetId }] : []),
  ];
}

// ----- What other changes make of the links -----

/** `links` without the ones of `range`, but for the rows a filter hides. */
export function linksOutside(
  links: SheetLinks,
  range: CellRange,
  hidden: ReadonlySet<number> | null,
): SheetLinks {
  if (!hidden || hidden.size === 0 || !links.some((link) => overlap(link, range))) {
    return withoutLinks(links, range);
  }
  let now = links;
  for (let row = range.top; row <= range.bottom; row++) {
    const top = row;
    while (row <= range.bottom && !hidden.has(row)) row += 1;
    if (row > top) {
      now = withoutLinks(now, { ...range, top, bottom: row - 1 });
    }
  }
  return now;
}

/**
 * What emptying cells among `ops` does to their links: a cell without text
 * has nothing to follow, so its link goes too. Nothing for operations that
 * move cells or say themselves what becomes of the links.
 */
export function emptiedLinks({ doc }: Pick<Tab, 'doc'>, ops: readonly Operation[]): Operation[] {
  if (!isWorkbook(doc) || doc.sheets.every(({ links }) => links.length === 0)) {
    return [];
  }
  const moves = (op: Operation): boolean =>
    op.type === 'links' ||
    op.type === 'sheets' ||
    (op.type === 'rows' && !(op.action === 'insert' && op.index >= doc.rowCount)) ||
    (op.type === 'cols' && !(op.action === 'insert' && op.index >= doc.columnCount));
  if (ops.some(moves)) {
    return [];
  }
  const emptied = new Map<Worksheet, CellRange[]>();
  for (const op of ops) {
    const sheet = op.type === 'cells' ? doc.sheetById(op.sheetId ?? doc.activeSheetId) : null;
    if (op.type !== 'cells' || !sheet || sheet.links.length === 0) {
      continue;
    }
    const merges = mergeIndex(sheet.merges);
    const areas = emptied.get(sheet) ?? [];
    emptied.set(sheet, areas);
    for (const { row, col, after } of op.changes) {
      if ((after ?? '') === '') {
        areas.push(merges.at(row, col) ?? { top: row, left: col, bottom: row, right: col });
      }
    }
  }
  return [...emptied].flatMap(([sheet, areas]) => linkOps(sheet, withoutLinkedAreas(sheet.links, areas)));
}

const STARTS_WITH_LINK = /^=\s*HYPERLINK\s*\(/i;

/**
 * The look of a link for the cells that `ops` give a formula starting with
 * `HYPERLINK`, and its end for those that lose one. Nothing where `ops` do
 * more than fill cells: they say themselves how the cells look then.
 */
export function formulaLinkLooks({ doc }: Pick<Tab, 'doc'>, ops: readonly Operation[]): Operation[] {
  if (!isWorkbook(doc)) {
    return [];
  }
  const looks: Operation[] = [];
  for (const op of ops) {
    if (op.type !== 'cells') {
      return [];
    }
    const sheet = doc.sheetById(op.sheetId ?? doc.activeSheetId);
    const changes: StyleChange[] = [];
    for (const { row, col, before, after } of sheet ? op.changes : []) {
      const linked = STARTS_WITH_LINK.test(after ?? '');
      if (linked !== STARTS_WITH_LINK.test(before ?? '') && linkIndex(sheet!.links).at(row, col) === null) {
        const cell = { top: row, left: col, bottom: row, right: col };
        changes.push(...lookChanges(sheet!, cell, () => true, linked));
      }
    }
    if (changes.length > 0) {
      looks.push({ type: 'styles', changes, sheetId: sheet!.id });
    }
  }
  return looks;
}

/** `links`, counted from the first cell of a copied block, where that is put at `at`. */
const placed = (links: SheetLinks, at: Selection): SheetLink[] =>
  links.map((link) => ({
    ...link,
    top: link.top + at.row,
    left: link.left + at.col,
    bottom: link.bottom + at.row,
    right: link.right + at.col,
  }));

/** How many rows and columns a copied block has. */
interface BlockSize {
  height: number;
  width: number;
}

/**
 * The links of `sheet` after pasting into `area` a block of cells copied with
 * `links`, over and over where the area is larger. The rows a filter hides
 * stay as they are, and so do cells covered by merged ones.
 */
export function linksAfterPaste(
  sheet: Worksheet,
  area: CellRange,
  links: SheetLinks,
  { height, width }: BlockSize,
  hidden: ReadonlySet<number> | null,
): SheetLinks {
  const kept = linksOutside(sheet.links, area, hidden);
  if (links.length === 0) {
    return kept;
  }
  const merges = mergeIndex(height === 1 && width === 1 ? sheet.merges : []);
  const goals = new Map(links.map((link) => [link, goalOf(link)]));
  const cells: Array<CellOf<LinkGoal>> = [];
  for (let row = area.top; row <= area.bottom; row += height) {
    for (let col = area.left; col <= area.right; col += width) {
      placed(links, { row, col }).forEach((link, i) => {
        const value = goals.get(links[i])!;
        for (let r = link.top; r <= link.bottom; r++) {
          for (let c = link.left; !hidden?.has(r) && c <= link.right; c++) {
            if (!merges.covers(r, c)) cells.push({ row: r, col: c, value });
          }
        }
      });
    }
  }
  const added = blocksOf(cells).map(({ value, ...block }): SheetLink => ({ ...block, ...value }));
  return withLinks(kept, added);
}

/**
 * The operations that give new cells the `links` copied with their values:
 * they follow `ops`, which insert the whole rows or columns the block
 * `matrix` is put into at `at`.
 */
export function insertedLinks(
  sheet: Worksheet,
  axis: 'row' | 'col',
  matrix: readonly string[][],
  at: Selection,
  links: SheetLinks,
  ops: readonly Operation[],
): Operation[] {
  const { id: sheetId } = sheet;
  // What the insertion makes of the places the links lead to comes first.
  const moved = ops.find((op) => op.type === 'links' && op.sheetId === sheetId);
  const [index, count] = axis === 'row' ? [at.row, matrix.length] : [at.col, matrix[0].length];
  const before = moved?.type === 'links' ? moved.after : shiftLinksForInsert(sheet.links, axis, index, count);
  const added = placed(links, at);
  const changes = added.flatMap(({ top, left, bottom, right }) => {
    const looks: StyleChange[] = [];
    for (let row = top; row <= bottom; row++) {
      for (let col = left; col <= right; col++) looks.push({ row, col, before: null, after: LINK_LOOK });
    }
    return looks;
  });
  return [
    { type: 'links', before, after: withLinks(before, added), sheetId },
    { type: 'styles', changes, sheetId },
  ];
}

/**
 * What `rewrite` makes of the places in this file that links lead to, for
 * every worksheet but `except`: the same it makes of a formula on `home`.
 */
export const placeRewrites = (
  doc: RsfDocument,
  rewrite: (formula: string, home: string) => string,
  except?: string,
): Operation[] =>
  doc.sheets.flatMap(({ id: sheetId, name, links: before }) => {
    const after = sheetId === except ? before : withPlaces(before, (formula) => rewrite(formula, name));
    return after === before ? [] : [{ type: 'links' as const, before, after, sheetId }];
  });

/** An operation on the objects over a worksheet. */
export type ObjectsOperation = Extract<Operation, { type: 'objects' }>;

/**
 * The same for the links of objects, on every worksheet. The operations go
 * ahead of the change itself, which moves the objects they leave behind.
 */
export const objectPlaceRewrites = (
  doc: RsfDocument,
  rewrite: (formula: string, home: string) => string,
): ObjectsOperation[] =>
  doc.sheets.flatMap(({ id: sheetId, name, objects: before }) => {
    const after = objectsWithPlaces(before, (formula) => rewrite(formula, name));
    return after === before ? [] : [{ type: 'objects' as const, before, after, sheetId }];
  });
