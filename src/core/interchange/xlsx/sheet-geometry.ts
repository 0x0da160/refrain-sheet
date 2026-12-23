// SPDX-License-Identifier: MIT
/**
 * The sizes of a worksheet's rows and columns as its file lays them out, for
 * placing its drawings: the same whether the worksheet is being opened or
 * changes are being saved into it, so that an object stays where it is.
 */
import { Axis } from './axis';
import { MAX_COL_INDEX, MAX_ROW_INDEX, readRoot, readRow, type RawRow } from './sheet-read';
import { endOfCells } from './sheet-tail';
import { PX_PER_POINT, widthToPixels } from './sizes';
import { boolAttr, childrenOf, numAttr, parseXml, type XmlNode, XmlScanner } from './xml';

/** Rows and columns in the file's own pixels. */
export interface SheetGeometry {
  readonly cols: Axis;
  readonly rows: Axis;
}

/** Columns with a setting of their own (0-based, both included). */
export interface ColumnSetting {
  from: number;
  to: number;
  /** In characters, null for the usual one. */
  width: number | null;
  hidden: boolean;
  /** The index of the format of their blank cells. */
  format: number | null;
}

/** A column's width when the file does not say, in characters. */
export const DEFAULT_WIDTH = 8.43 + 5 / 7;
const DEFAULT_HEIGHT = 15;
/** A row this tall (px) shows whether its text is at the bottom or in the middle. */
export const TALL_ROW = 36;

/** The settings in `<cols>`: once for each column and in order; where a file says otherwise, the first one counts. */
export function readColumns(cols: XmlNode | undefined): ColumnSetting[] {
  const columns = childrenOf(cols, 'col').flatMap((node): ColumnSetting[] => {
    const from = (numAttr(node.attrs.min) ?? 0) - 1;
    const to = Math.min((numAttr(node.attrs.max) ?? 0) - 1, MAX_COL_INDEX);
    return from < 0 || to < from
      ? []
      : [
          {
            from,
            to,
            width: numAttr(node.attrs.width),
            hidden: boolAttr(node.attrs.hidden),
            format: numAttr(node.attrs.style),
          },
        ];
  });
  let next = 0;
  const out: ColumnSetting[] = [];
  for (const column of columns.sort((a, b) => a.from - b.from)) {
    if (column.to >= next) {
      out.push({ ...column, from: Math.max(column.from, next) });
      next = column.to + 1;
    }
  }
  return out;
}

/** The height a row has of its own, px, or null: one that only fits its text counts when it is tall. */
export function ownHeight({ height, custom }: RawRow): number | null {
  const px = height === null ? null : height * PX_PER_POINT;
  return px !== null && px > 0 && (custom || px >= TALL_ROW) ? px : null;
}

/**
 * The worksheet's columns and rows; hidden columns take no room. `usual` is
 * its `<sheetFormatPr>`, and `digit` the width of a digit in the default font.
 */
export function layOut(
  usual: Readonly<Record<string, string>> | undefined,
  columns: readonly ColumnSetting[],
  heights: ReadonlyMap<number, number>,
  digit: number,
): SheetGeometry {
  const pixels = (width: number): number => Math.max(0, widthToPixels(width, digit));
  const usualWidth = pixels(numAttr(usual?.defaultColWidth) ?? DEFAULT_WIDTH);
  const widths = new Map<number, number>();
  for (const { from, to, width, hidden } of columns) {
    const own = hidden ? 0 : width === null ? usualWidth : pixels(width);
    for (let col = from; col <= to; col++) widths.set(col, own);
  }
  const usualHeight = (numAttr(usual?.defaultRowHeight) ?? DEFAULT_HEIGHT) * PX_PER_POINT;
  return {
    cols: new Axis(usualWidth, widths, MAX_COL_INDEX),
    rows: new Axis(Math.abs(usualHeight), heights, MAX_ROW_INDEX),
  };
}

/** Sizes that are about to change, in the format's units; null is the usual one. */
export interface SizeChange {
  widths?: ReadonlyMap<number, number | null>;
  heights?: ReadonlyMap<number, number | null>;
}

const ROW_TAGS = /<(?:[\w.-]+:)?row(?:\s[^<>]*)?>/g;

/** The rows and columns of the worksheet part `xml` once `change` is made to it. */
export function readGeometry(xml: string, digit: number, change: SizeChange = {}): SheetGeometry {
  const scan = new XmlScanner(xml);
  let usual: Record<string, string> | undefined;
  let columns: ColumnSetting[] = [];
  let from = xml.length;
  for (let more = readRoot(scan) && scan.next(); more && !scan.closing; more = scan.next()) {
    const { name, from: start } = scan;
    if (name === 'sheetData') {
      from = start;
      break;
    }
    if (name === 'sheetFormatPr') usual = scan.allAttrs();
    scan.skipElement();
    if (name === 'cols') columns = readColumns(parseXml(xml.slice(start, scan.to)) ?? undefined);
  }
  const heights = new Map<number, number>();
  let row = -1;
  for (const [tag] of xml.slice(from, endOfCells(xml)).matchAll(ROW_TAGS)) {
    row = Number(/\sr\s*=\s*["'](\d+)["']/.exec(tag)?.[1] ?? row + 2) - 1;
    if (tag.includes('ht')) {
      const own = new XmlScanner(tag);
      const px = own.next() ? ownHeight(readRow(own, row)) : null;
      if (px !== null) heights.set(row, px);
    }
  }
  for (const [at, points] of change.heights ?? []) {
    if (points === null) heights.delete(at);
    else heights.set(at, points * PX_PER_POINT);
  }
  const changed = [...(change.widths ?? [])].map(([col, width]): ColumnSetting => ({
    from: col,
    to: col,
    width,
    hidden: false,
    format: null,
  }));
  return layOut(usual, [...columns, ...changed], heights, digit);
}
