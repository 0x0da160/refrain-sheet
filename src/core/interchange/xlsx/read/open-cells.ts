// SPDX-License-Identifier: MIT
/**
 * The cells a protected worksheet lets a person fill in: those whose format
 * says so, which each cell keeps in its style, and those of ranges the file
 * names. The worksheet goes as far as they do, since no row or column can be
 * added to it while it is locked.
 */
import type { CellStyle } from '../../../workbook/cell/style';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, cellCount, clipArea, LAST_ROW, readAreas } from '../area';
import { locksCells, type SheetBuilder } from '../sheet/build';
import { child, childrenOf } from '../xml';

/** Rows that whole columns to fill in, or a rule for blank cells, keep on the worksheet. */
export const MAX_FORM_ROWS = 1000;
/** Whole rows are not columns to fill in. */
const MAX_FORM_COLS = 256;
/** Most cells of a worksheet that are opened one by one. */
const MAX_OPENED = 500_000;

/** The ranges anyone can edit on a protected worksheet; others take a password. */
const openRanges = (parts: SheetBuilder['parts']): Area[] =>
  (parts.get('protectedRanges') ?? [])
    .flatMap((list) => childrenOf(list, 'protectedRange'))
    .filter(({ attrs }) => !attrs.password && !attrs.hashValue && !attrs.securityDescriptor)
    .filter((range) => !child(range, 'securityDescriptor'))
    .flatMap(({ attrs }) => readAreas(attrs.sqref));

/** The areas a worksheet has to go as far as, for the cells to fill in; none when it is not protected. */
export const openAreas = ({ parts, unlocked }: Pick<SheetBuilder, 'parts' | 'unlocked'>): Area[] =>
  locksCells(parts)
    ? [...unlocked(), ...openRanges(parts)]
        .filter(({ left, right }) => right - left < MAX_FORM_COLS)
        .map((area) => (area.bottom < LAST_ROW ? area : { ...area, bottom: area.top + MAX_FORM_ROWS - 1 }))
    : [];

/** Unlock the cells of the ranges anyone can edit on a protected worksheet. */
export function openCells(sheet: Worksheet, parts: SheetBuilder['parts']): void {
  const opened = new Map<CellStyle | null, CellStyle>();
  let left = MAX_OPENED;
  for (const range of locksCells(parts) ? openRanges(parts) : []) {
    const area = clipArea(range, sheet.rowCount, sheet.columnCount);
    left -= area ? cellCount(area) : 0;
    if (!area || left < 0) {
      continue;
    }
    for (let row = area.top; row <= area.bottom; row++) {
      for (let col = area.left; col <= area.right; col++) {
        const style = sheet.getStyle(row, col);
        const open = opened.get(style) ?? { ...style, unlocked: true };
        opened.set(style, open);
        sheet.setStyle(row, col, open);
      }
    }
  }
}
