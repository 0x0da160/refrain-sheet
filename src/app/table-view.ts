// SPDX-License-Identifier: MIT
/**
 * How this browser shows files without formats (CSV, TSV, JSON tables):
 * whether the row that names the columns looks like a heading, and how far
 * apart the rows are. Such a file has nowhere to keep either, so both are
 * choices of this browser, and neither is ever written into a file.
 */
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
