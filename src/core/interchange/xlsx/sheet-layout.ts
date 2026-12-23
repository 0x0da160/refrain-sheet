// SPDX-License-Identifier: MIT
/**
 * The ranges of a worksheet whose cells belong to something larger: arrays,
 * merged cells, tables and pivot tables. A cell in one of them cannot be
 * given just any content without the file contradicting itself.
 */
import { type Area, readArea } from './area';
import type { XlsxPackage } from './package';
import { numAttr, XmlScanner } from './xml';

/** A formula whose result fills a range of cells. */
export interface ArrayRange {
  area: Area;
  /** `array` is a formula; `dataTable` a what-if table, which has none the app could change. */
  kind: 'array' | 'dataTable';
  /** The range follows the size of the result; otherwise it is as large as it was made. */
  dynamic: boolean;
}

export interface SheetLayout {
  arrays: ArrayRange[];
  merged: Area[];
  /** The rows of tables that name their columns or total them. */
  tableHeads: Area[];
  tables: Area[];
  pivots: Area[];
}

/** A cell's tag with the tag of a formula right after it that has attributes. */
const FORMULA_TAGS = /<(?:[\w.-]+:)?c(\s[^<>]*)>\s*<(?:[\w.-]+:)?f(\s[^<>]*)>/g;
const MERGED_TAG = /<(?:[\w.-]+:)?mergeCell\s[^<>]*>/g;

const attrOf = (tag: string, name: string): string | null => {
  const scan = new XmlScanner(tag);
  return scan.next() ? scan.attr(name) : null;
};

/** Read what the worksheet part at `path`, whose text is `xml`, says of its ranges. */
export function readLayout(pack: XlsxPackage, path: string, xml: string): SheetLayout {
  const layout: SheetLayout = { arrays: [], merged: [], tableHeads: [], tables: [], pivots: [] };
  const anyArray = xml.includes('array') || xml.includes('dataTable');
  for (const [, cell, formula] of anyArray ? xml.matchAll(FORMULA_TAGS) : []) {
    const kind = attrOf(`<f${formula}>`, 't');
    const area =
      kind === 'array' || kind === 'dataTable' ? readArea(attrOf(`<f${formula}>`, 'ref') ?? '') : null;
    if (area) {
      const dynamic = attrOf(`<c${cell}>`, 'cm') !== null;
      layout.arrays.push({ area, kind: kind as ArrayRange['kind'], dynamic });
    }
  }
  for (const [tag] of xml.slice(xml.lastIndexOf('sheetData')).matchAll(MERGED_TAG)) {
    const area = readArea(attrOf(tag, 'ref') ?? '');
    if (area) {
      layout.merged.push(area);
    }
  }
  for (const part of pack.partsOfType(path, 'table')) {
    readTable(pack, part, layout);
  }
  for (const part of pack.partsOfType(path, 'pivottable')) {
    const node = pack.xml(part)?.children.find((child) => child.name === 'location');
    const area = readArea(node?.attrs.ref);
    if (area) {
      layout.pivots.push(area);
    }
  }
  return layout;
}

function readTable(pack: XlsxPackage, part: string, { tables, tableHeads }: SheetLayout): void {
  const node = pack.xml(part);
  const area = readArea(node?.attrs.ref);
  if (!node || !area) {
    return;
  }
  tables.push(area);
  const { top, bottom } = area;
  const headers = numAttr(node.attrs.headerRowCount) ?? 1;
  const totals = numAttr(node.attrs.totalsRowCount) ?? 0;
  if (headers > 0) {
    tableHeads.push({ ...area, bottom: top + headers - 1 });
  }
  if (totals > 0) {
    tableHeads.push({ ...area, top: bottom - totals + 1 });
  }
}

export function contains({ top, left, bottom, right }: Area, row: number, col: number): boolean {
  return row >= top && row <= bottom && col >= left && col <= right;
}

export function overlaps(a: Area, b: Area): boolean {
  return a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;
}
