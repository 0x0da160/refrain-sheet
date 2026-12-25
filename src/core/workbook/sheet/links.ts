// SPDX-License-Identifier: MIT
/**
 * Links of a grid worksheet: a cell, or a block of cells, leads to an address
 * outside the file or to a place in it. The cell's text is its own; the link
 * goes with it when the cell is moved or copied, and with it when it is
 * emptied.
 *
 * A worksheet's links never overlap. Kept in the worksheet's optional `.rsf`
 * key `links`, and moved with inserted, deleted and moved rows and columns.
 */
import type { CellRange } from '../../clipboard';
import { movePrintArea, shiftPrintAreaForDelete, shiftPrintAreaForInsert } from '../print-area';
import {
  byPlace,
  type CellBlock,
  overlap,
  type RangeIndex,
  rangeIndexes,
  sameRange,
  withoutOverlaps,
} from '../range-index';

/** Where a link leads, and the note shown with it. */
export interface LinkGoal {
  /** An address, or `#` and a place in this file as formulas name one (`#'Sheet 2'!B5`). */
  readonly target: string;
  readonly tip?: string;
}

export interface SheetLink extends CellBlock, LinkGoal {}

export type SheetLinks = readonly SheetLink[];

/** Most links one worksheet may have. */
export const MAX_SHEET_LINKS = 200_000;
/** Most characters of a link's target, and of its note. */
export const MAX_LINK_TARGET = 8_192;
export const MAX_LINK_TIP = 2_000;

export const sameGoal = (a: LinkGoal, b: LinkGoal): boolean =>
  a === b || (a.target === b.target && (a.tip ?? '') === (b.tip ?? ''));

/** Whether two lists, each in the order {@link tidyLinks} gives, hold the same links. */
export const linksEqual = (a: SheetLinks, b: SheetLinks): boolean =>
  a === b || (a.length === b.length && a.every((link, i) => sameRange(link, b[i]) && sameGoal(link, b[i])));

/** The index of a worksheet's `links`, made once for each list (a change replaces the list). */
export const linkIndex: (links: SheetLinks) => RangeIndex<SheetLink> = rangeIndexes<SheetLink>();

/**
 * The links of `links` a worksheet of `rows` × `cols` can have, top to bottom
 * and left to right: cut to the worksheet, with whatever overlaps an earlier
 * one left out.
 */
export function tidyLinks(links: Iterable<SheetLink>, rows: number, cols: number): SheetLink[] {
  const kept: SheetLink[] = [];
  for (const link of links) {
    const [bottom, right] = [Math.min(link.bottom, rows - 1), Math.min(link.right, cols - 1)];
    if (link.top >= 0 && link.left >= 0 && link.top <= bottom && link.left <= right) {
      kept.push(bottom === link.bottom && right === link.right ? link : { ...link, bottom, right });
    }
  }
  return withoutOverlaps(kept.sort(byPlace)).slice(0, MAX_SHEET_LINKS);
}

// ----- Blocks of cells -----

/** Something about one cell. */
export interface CellOf<T> {
  readonly row: number;
  readonly col: number;
  readonly value: T;
}

/** `cells`, which are all different, as blocks of cells with the same value, top to bottom. */
export function blocksOf<T>(cells: Iterable<CellOf<T>>): Array<CellRange & { value: T }> {
  const sorted = [...cells].sort((a, b) => a.row - b.row || a.col - b.col);
  const blocks: Array<CellRange & { value: T }> = [];
  /** The last block over each stretch of columns, which the next row may go on. */
  const open = new Map<string, CellRange & { value: T }>();
  for (let i = 0; i < sorted.length; i++) {
    const { row, col: left, value } = sorted[i];
    while (
      sorted[i + 1]?.row === row &&
      sorted[i + 1].col === sorted[i].col + 1 &&
      sorted[i + 1].value === value
    ) {
      i += 1;
    }
    const right = sorted[i].col;
    const key = `${left}:${right}`;
    const above = open.get(key);
    if (above?.bottom === row - 1 && above.value === value) {
      above.bottom = row;
    } else {
      const block = { top: row, left, bottom: row, right, value };
      open.set(key, block);
      blocks.push(block);
    }
  }
  return blocks;
}

/** What is left of `link` without the cells of `hole`, which it overlaps: up to four blocks. */
function around(link: SheetLink, hole: CellRange): SheetLink[] {
  const [top, bottom] = [Math.max(link.top, hole.top), Math.min(link.bottom, hole.bottom)];
  return [
    { ...link, bottom: top - 1 },
    { ...link, top, bottom, right: hole.left - 1 },
    { ...link, top, bottom, left: hole.right + 1 },
    { ...link, top: bottom + 1 },
  ].filter((piece) => piece.top <= piece.bottom && piece.left <= piece.right);
}

/** What is left of `link` without the cells of `holes`, which go from top to bottom. */
function cut(link: SheetLink, holes: readonly CellRange[]): SheetLink[] {
  const done: SheetLink[] = [];
  let pieces: SheetLink[] = [link];
  for (const hole of holes) {
    const next: SheetLink[] = [];
    for (const piece of pieces) {
      if (piece.bottom < hole.top) {
        done.push(piece);
      } else {
        next.push(...(overlap(piece, hole) ? around(piece, hole) : [piece]));
      }
    }
    pieces = next;
  }
  return [...done, ...pieces];
}

// ----- Changing the list -----

/** `links` without the cells of `range`: a link that goes on past it keeps its other cells. */
export function withoutLinks(links: SheetLinks, range: CellRange): SheetLinks {
  if (!links.some((link) => overlap(link, range))) {
    return links;
  }
  return links.flatMap((link) => (overlap(link, range) ? around(link, range) : [link])).sort(byPlace);
}

const isCell = ({ top, left, bottom, right }: CellRange): boolean => top === bottom && left === right;

/** `links` without the cells of `areas`, each of which has the link of its first cell or none. */
export function withoutLinkedAreas(links: SheetLinks, areas: Iterable<CellRange>): SheetLinks {
  const index = linkIndex(links);
  const gone = new Map<SheetLink, CellRange[]>();
  for (const area of areas) {
    const link = index.at(area.top, area.left);
    const known = link && gone.get(link);
    if (known) {
      known.push(area);
    } else if (link) {
      gone.set(link, [area]);
    }
  }
  if (gone.size === 0) {
    return links;
  }
  return links
    .flatMap((link) => {
      const areasOf = gone.get(link);
      if (!areasOf) {
        return [link];
      }
      const cells = areasOf.filter(isCell).map(({ top, left }) => ({ row: top, col: left, value: null }));
      const others = areasOf.filter((area) => !isCell(area));
      return cut(link, [...blocksOf(cells), ...others].sort(byPlace));
    })
    .sort(byPlace);
}

/** `links` with `added`, whose cells had other links or none before. */
export function withLinks(links: SheetLinks, added: SheetLinks): SheetLinks {
  if (added.length === 0) {
    return links;
  }
  const index = linkIndex(added);
  const kept =
    added.length === 1
      ? withoutLinks(links, added[0])
      : links.flatMap((link) => {
          const holes = index.touching(link);
          return holes.length === 0 ? [link] : cut(link, [...holes].sort(byPlace));
        });
  return [...kept, ...added].sort(byPlace);
}

type Axis = 'row' | 'col';

/** `links` after `change` of the cells of each, without the ones that are gone. */
function changed(links: SheetLinks, change: (link: SheetLink) => CellRange | null): SheetLinks {
  let same = true;
  const out: SheetLink[] = [];
  for (const link of links) {
    const now = change(link);
    same &&= now !== null && sameRange(now, link);
    if (now) {
      const { top, left, bottom, right } = now;
      out.push({ ...link, top, left, bottom, right });
    }
  }
  return same ? links : out.sort(byPlace);
}

export const shiftLinksForInsert = (
  links: SheetLinks,
  axis: Axis,
  index: number,
  count: number,
): SheetLinks => changed(links, (link) => shiftPrintAreaForInsert(link, axis, index, count));

export const shiftLinksForDelete = (
  links: SheetLinks,
  axis: Axis,
  index: number,
  count: number,
): SheetLinks => changed(links, (link) => shiftPrintAreaForDelete(link, axis, index, count));

export const moveLinks = (
  links: SheetLinks,
  axis: Axis,
  from: number,
  count: number,
  to: number,
): SheetLinks => changed(links, (link) => movePrintArea(link, axis, from, count, to));

/** `links` after the cells of `source` were moved to `target`: their links go along, in place of the ones there. */
export function linksAfterRangeMove(links: SheetLinks, source: CellRange, target: CellRange): SheetLinks {
  const [down, across] = [target.top - source.top, target.left - source.left];
  const moved = links
    .filter((link) => overlap(link, source))
    .map((link) => ({
      ...link,
      top: Math.max(link.top, source.top) + down,
      left: Math.max(link.left, source.left) + across,
      bottom: Math.min(link.bottom, source.bottom) + down,
      right: Math.min(link.right, source.right) + across,
    }));
  const kept = withoutLinks(withoutLinks(links, source), target);
  return moved.length === 0 ? kept : [...kept, ...moved].sort(byPlace);
}

/**
 * The cells of `range` that have a link, counted from its first cell, when
 * only the rows `rows` of it (in order) are taken: what copying them takes along.
 */
export function linksWithin(links: SheetLinks, range: CellRange, rows: readonly number[]): SheetLink[] {
  const inside = linkIndex(links).touching(range);
  if (inside.length === 0) {
    return [];
  }
  /** For each row of the range, how many of the rows taken come before it. */
  const before = new Uint32Array(range.bottom - range.top + 2);
  rows.forEach((row) => (before[row - range.top + 1] = 1));
  before.forEach((taken, i) => (before[i] = taken + (before[i - 1] ?? 0)));
  return inside
    .map((link) => ({
      ...link,
      top: before[Math.max(link.top, range.top) - range.top],
      left: Math.max(link.left, range.left) - range.left,
      bottom: before[Math.min(link.bottom, range.bottom) - range.top + 1] - 1,
      right: Math.min(link.right, range.right) - range.left,
    }))
    .filter((link) => link.top <= link.bottom);
}

/** The link after `rewrite` of the place in this file it leads to, as of a formula; the same one when that says nothing else. */
function goalFollowing<T extends LinkGoal>(goal: T, rewrite: (formula: string) => string): T {
  if (!goal.target.startsWith('#')) {
    return goal;
  }
  const now = rewrite(`=${goal.target.slice(1)}`);
  const target = `#${now.slice(1)}`;
  return target === goal.target || now.includes('#REF!') || target.length > MAX_LINK_TARGET
    ? goal
    : { ...goal, target };
}

/** Whether a link, which can come from an untrusted file, is one the app can have. */
export const isValidGoal = ({ target, tip }: LinkGoal): boolean =>
  typeof target === 'string' &&
  target !== '' &&
  target.length <= MAX_LINK_TARGET &&
  (tip === undefined || (typeof tip === 'string' && tip !== '' && tip.length <= MAX_LINK_TIP));

/**
 * `links` with the places in this file they lead to written anew by `rewrite`,
 * which is given each as a formula: what a formula naming it becomes. A place
 * that is gone keeps its name, so a person can still read where the link led.
 */
export function withPlaces(links: SheetLinks, rewrite: (formula: string) => string): SheetLinks {
  const out = links.map((link) => goalFollowing(link, rewrite));
  return out.every((link, i) => link === links[i]) ? links : out;
}

/** The objects with the places their links lead to after `rewrite`, likewise. */
export function objectsWithPlaces<T extends { link?: LinkGoal }>(
  objects: readonly T[],
  rewrite: (formula: string) => string,
): readonly T[] {
  const out = objects.map((own) => {
    const link = own.link && goalFollowing(own.link, rewrite);
    return link === own.link ? own : { ...own, link };
  });
  return out.every((own, i) => own === objects[i]) ? objects : out;
}
