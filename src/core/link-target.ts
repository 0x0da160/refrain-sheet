// SPDX-License-Identifier: MIT
/**
 * What the target of a cell's link is: an address the browser may open, a
 * place in this file, or something that is only shown. Only the web and mail
 * are ever opened (`knowledge/operations/security-threat-model.md`): a file
 * can carry any target, so a script or a program is never started by one.
 */
import type { CellRange } from './clipboard';
import {
  columnLabel,
  MAX_REF_COLUMN,
  MAX_REF_ROW,
  parseRef,
  parseWholeColumnEx,
  parseWholeRowEx,
  quoteSheetName,
} from './formula';
import { printAreaToText } from './workbook/print-area';

/** A block of cells in this file; `sheet` is null for the worksheet the link is on. */
export interface LinkPlace {
  readonly sheet: string | null;
  readonly range: CellRange;
}

/** What a browser leaves out of an address: tabs and line breaks anywhere, and control characters around it. */
// eslint-disable-next-line no-control-regex -- the control characters are what it finds
const IGNORED_RE = /[\t\n\r]|^[\s\u0000-\u001f]+|[\s\u0000-\u001f]+$/g;
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
const OPENED = new Set(['http', 'https', 'mailto']);

/** The address the browser is given for `target`, or null when it is none a click may open. */
export function openableAddress(target: string): string | null {
  const address = target.replace(IGNORED_RE, '');
  const scheme = SCHEME_RE.exec(address)?.[1].toLowerCase();
  if (scheme === undefined || !OPENED.has(scheme)) {
    return null;
  }
  try {
    return new URL(address).href;
  } catch {
    return null;
  }
}

const MAIL_RE = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/;
const HOST_RE = /^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}(?::\d+)?(?:[/?#]|$)/u;

/**
 * The address a person typed, as a link's target: `example.com/a` is one on
 * the web and `name@example.com` a mail address. Null when a click could not open it.
 */
export function typedAddress(text: string): string | null {
  const address = text.replace(IGNORED_RE, '');
  if (MAIL_RE.test(address)) {
    return `mailto:${address}`;
  }
  const full = HOST_RE.test(address) ? `https://${address}` : address;
  return openableAddress(full) === null ? null : full;
}

const PLACE_RE = /^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?([^!]+)$/;

/** One end of a range: a cell, a whole column or a whole row. */
function cornerNamed(text: string): { kind: 'cell' | 'col' | 'row'; from: CellRange } | null {
  const [cell, col, row] = [parseRef(text), parseWholeColumnEx(text), parseWholeRowEx(text)];
  if (cell) {
    return { kind: 'cell', from: { top: cell.row, left: cell.col, bottom: cell.row, right: cell.col } };
  }
  if (col) {
    return { kind: 'col', from: { top: 0, left: col.index, bottom: MAX_REF_ROW, right: col.index } };
  }
  return row && { kind: 'row', from: { top: row.index, left: 0, bottom: row.index, right: MAX_REF_COLUMN } };
}

/** The cells named by `text` (`B5`, `$A$1:C3`, `A:B`, `2:4`), or null. */
function cellsNamed(text: string): CellRange | null {
  const ends = text.split(':').map((end) => cornerNamed(end.trim()));
  const [a, b = a] = ends;
  if (ends.length > 2 || !a || !b || a.kind !== b.kind || (ends.length === 1 && a.kind !== 'cell')) {
    return null;
  }
  return {
    top: Math.min(a.from.top, b.from.top),
    left: Math.min(a.from.left, b.from.left),
    bottom: Math.max(a.from.bottom, b.from.bottom),
    right: Math.max(a.from.right, b.from.right),
  };
}

/** The place in this file `target` leads to, or null when it leads to none. */
export function linkPlace(target: string): LinkPlace | null {
  const [, quoted, plain, cells] = (target.startsWith('#') && PLACE_RE.exec(target.slice(1))) || [];
  const range = cells === undefined ? null : cellsNamed(cells);
  return range && { sheet: quoted?.replace(/''/g, "'") ?? plain?.trim() ?? null, range };
}

/** The cells of a place as a person writes them: `B5`, `B5:D9`, `C:D` or `2:4`. */
export function placeCells(range: CellRange): string {
  const { top, left, bottom, right } = range;
  if (top === 0 && bottom === MAX_REF_ROW) {
    return `${columnLabel(left)}:${columnLabel(right)}`;
  }
  if (left === 0 && right === MAX_REF_COLUMN) {
    return `${top + 1}:${bottom + 1}`;
  }
  const cells = printAreaToText(range);
  return top === bottom && left === right ? cells.split(':')[0] : cells;
}

/** A link's target for a place in this file: `#'Sheet 2'!B5`. */
export const placeTarget = (sheet: string, range: CellRange): string =>
  `#${quoteSheetName(sheet)}!${placeCells(range)}`;

/** A target as it is shown to a person: a place without its `#`, a mail address without its scheme. */
export const shownTarget = (target: string): string => target.replace(/^(?:#|mailto:)/i, '');
