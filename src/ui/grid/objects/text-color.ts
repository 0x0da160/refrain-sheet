// SPDX-License-Identifier: MIT
/** The color of a text that lies on the cells themselves, as that of a checkbox or of a shape without a fill does. */
import type { Tab } from '../../../app/state';
import { isWorkbook } from '../../../core/editor-document';
import { isLightFill } from '../../../core/markdown/theme';
import { shownStyle } from '../../../core/workbook/conditional/shown';
import { objectDefaults, type SheetObject } from '../../../core/workbook/sheet/objects';
import type { ObjectBox } from '../../sheet-object-view';
import type { GridCore } from '../core';

/**
 * Make the text in `node`, the element of `o` at `box`, black when the cell under its middle has a light fill: that
 * is a color of the file, on which the light text of a dark theme is out of sight.
 */
export function colorTextOnCells(
  { metrics }: GridCore,
  tab: Tab,
  o: SheetObject,
  box: ObjectBox,
  node: HTMLElement,
): void {
  const { doc } = tab;
  const isBare = (o.fill ?? objectDefaults(o.kind).fill) === 'none' && o.textColor === undefined;
  if (!o.text || !isBare || !isWorkbook(doc)) {
    return;
  }
  const y = Math.max(0, box.y + box.h / 2 - metrics.headH(tab));
  const x = Math.max(0, box.x + box.w / 2 - metrics.headW(tab));
  const row = Math.min(doc.rowCount - 1, metrics.heightIndex(tab).rowAtOffset(y, doc.rowCount));
  const col = Math.min(doc.columnCount - 1, metrics.colOffsetIndex(tab).colAtOrBefore(x));
  const text = node.querySelector<HTMLElement>('.sheet-object-text');
  const fill = shownStyle(doc, doc.activeSheet, row, col)?.backgroundColor;
  if (text && fill && isLightFill(fill)) {
    text.style.color = '#000000';
  }
}
