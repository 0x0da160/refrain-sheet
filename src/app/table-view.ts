// SPDX-License-Identifier: MIT
/**
 * How this browser shows files without formats (CSV, TSV, JSON tables):
 * whether the row that names the columns looks like a heading and has the
 * buttons to the menus of its columns, what stands at the right, and how far
 * apart the rows are. Such a file has nowhere to keep any of it, so these are
 * choices of this browser, and none is ever written into a file.
 */
import { type AlignedKind, alignedKind, autoAlignText } from '../core/auto-align';
import type { HorizontalAlign } from '../core/workbook/cell/style';
import { safeStorageGet, safeStorageSet } from './storage';

const HEADING_ROW_KEY = 'refrain-csv-html.headingRow';
const ROW_SPACING_KEY = 'refrain-csv-html.rowSpacing';

/** Whether the row that names the columns looks like a heading (on by default). */
export function getHeadingRowShown(): boolean {
  return safeStorageGet(HEADING_ROW_KEY) !== '0';
}

/** Persist whether the row that names the columns looks like a heading. */
export function setHeadingRowShown(shown: boolean): void {
  safeStorageSet(HEADING_ROW_KEY, shown ? '1' : '0');
}

const HEADING_BUTTONS_KEY = 'refrain-csv-html.headingButtons';

/** Whether each name of a column has the button to its menu, to sort and filter by (on by default). */
export function getHeadingButtonsShown(): boolean {
  return safeStorageGet(HEADING_BUTTONS_KEY) !== '0';
}

/** Persist whether the names of the columns have their buttons; without them a column needs less width. */
export function setHeadingButtonsShown(shown: boolean): void {
  safeStorageSet(HEADING_BUTTONS_KEY, shown ? '1' : '0');
}

/** What can stand at the right: numbers, dates, and the names of the columns with such values. */
const RIGHT_ALIGNED = ['numbers', 'dates', 'headings'] as const;
export type RightAligned = (typeof RIGHT_ALIGNED)[number];

const rightKey = (what: RightAligned): string => `refrain-csv-html.alignRight.${what}`;

/** Whether `what` stands at the right (all do by default). */
export function isAlignedRight(what: RightAligned): boolean {
  return safeStorageGet(rightKey(what)) !== '0';
}

/** Persist whether `what` stands at the right. */
export function setAlignedRight(what: RightAligned, right: boolean): void {
  safeStorageSet(rightKey(what), right ? '1' : '0');
}

const sideOf = (kind: AlignedKind): HorizontalAlign =>
  kind !== 'text' && isAlignedRight(kind === 'number' ? 'numbers' : 'dates') ? 'right' : 'left';

/** Where a value of a file without formats stands. */
export const fieldAlign = (text: string): HorizontalAlign => {
  const usual = autoAlignText(text);
  return usual === 'right' ? sideOf(alignedKind(text)) : usual;
};

/** Where the name of a column with values of `kind` stands: with them, or at the left as any other text. */
export const headingAlign = (kind: AlignedKind = 'text'): HorizontalAlign =>
  isAlignedRight('headings') ? sideOf(kind) : 'left';

/** The height of a row with one line of text, px at 100%. The regular one is what a worksheet has (`ROW_HEIGHT`). */
export const ROW_SPACINGS = { narrow: 20, regular: 24, wide: 30 } as const;

export type RowSpacing = keyof typeof ROW_SPACINGS;

/** How far apart the rows are (regular by default). */
export function getRowSpacing(): RowSpacing {
  const stored = safeStorageGet(ROW_SPACING_KEY);
  return stored === 'narrow' || stored === 'wide' ? stored : 'regular';
}

/** Persist how far apart the rows are. */
export function setRowSpacing(spacing: RowSpacing): void {
  safeStorageSet(ROW_SPACING_KEY, spacing);
}
