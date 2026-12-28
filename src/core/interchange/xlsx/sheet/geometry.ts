// SPDX-License-Identifier: MIT
/**
 * The sizes of a worksheet's rows and columns as its file lays them out, for
 * placing its drawings: the same whether the worksheet is being opened or
 * changes are being saved into it, so that an object stays where it is.
 */
import type { DisplayLanguageId } from '../../../workbook/display-language';
import { Axis } from '../axis';
import { changedLines, eachLine, type HiddenChange, hiddenNow, type RowVisibility } from '../hidden-change';
import type { XlsxPackage } from '../package';
import { APP_COL_WIDTH } from './frame';
import { MAX_COL_INDEX, MAX_ROW_INDEX, readRoot, readRow, type RawRow } from '../read/sheet';
import { endOfCells } from './tail';
import { CELL_CHROME, digitWidth, EXTRA_PADDING, pixelsToWidth, PX_PER_POINT, widthToPixels } from '../sizes';
import { readStyles } from '../read/styles';
import type { Book } from '../read/workbook';
import { boolAttr, childrenOf, numAttr, parseXml, type XmlNode, XmlScanner } from '../xml';

/** Rows and columns in the file's own pixels. */
export interface SheetGeometry {
  readonly cols: Axis;
  readonly rows: Axis;
}

/** Columns with a setting of their own (0-based, both included). */
export interface ColumnSetting {
  from: number;
  to: number;
  /** In characters, null for the usual one, also where the file says 0 as another way to hide them. */
  width: number | null;
  hidden: boolean;
  /** The index of the format of their blank cells. */
  format: number | null;
  /** How many groups they are in, and whether one next to them is folded (`outline.ts`). */
  level: number;
  collapsed: boolean;
}

/** What of {@link ColumnSetting} says how much room the columns take. */
type ColumnRoom = Pick<ColumnSetting, 'from' | 'to' | 'width' | 'hidden'>;

/** A column's width when the file does not say, in characters. */
export const DEFAULT_WIDTH = 8.43 + 5 / 7;
/** The height of a row when the file does not say, in points. */
export const DEFAULT_HEIGHT = 15;

/**
 * The width of a column that has none, in characters, by the `<sheetFormatPr>`
 * of its worksheet: when that names none, room for some digits (8 unless it
 * says how many), brought up to a multiple of 8 pixels.
 */
export function usualWidthOf(usual: Readonly<Record<string, string>> | undefined, digit: number): number {
  const digits = numAttr(usual?.baseColWidth) ?? 8;
  return numAttr(usual?.defaultColWidth) ?? (Math.ceil((digits * digit + CELL_CHROME) / 8) * 8) / digit;
}
/** A row this tall (px) shows whether its text is at the bottom or in the middle. */
export const TALL_ROW = 36;

/** The settings in `<cols>`: once for each column and in order; where a file says otherwise, the first one counts. */
export function readColumns(cols: XmlNode | undefined): ColumnSetting[] {
  const columns = childrenOf(cols, 'col').flatMap((node): ColumnSetting[] => {
    const from = (numAttr(node.attrs.min) ?? 0) - 1;
    const to = Math.min((numAttr(node.attrs.max) ?? 0) - 1, MAX_COL_INDEX);
    const width = numAttr(node.attrs.width);
    return from < 0 || to < from
      ? []
      : [
          {
            from,
            to,
            width: width || null,
            hidden: boolAttr(node.attrs.hidden) || width === 0,
            format: numAttr(node.attrs.style),
            level: numAttr(node.attrs.outlineLevel) ?? 0,
            collapsed: boolAttr(node.attrs.collapsed),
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

/** The rows that do not have the usual height. */
export interface RowSizes {
  /** Those with one of their own, px. */
  heights: ReadonlyMap<number, number>;
  hidden: Iterable<number>;
  /** The rows the file has, when it hides all others; else null. */
  listed: Iterable<number> | null;
}

/**
 * The worksheet's columns and rows; hidden ones take no room. `usual` is its
 * `<sheetFormatPr>`, and `digit` the width of a digit in the default font.
 */
export function layOut(
  usual: Readonly<Record<string, string>> | undefined,
  columns: readonly ColumnRoom[],
  { heights, hidden, listed }: RowSizes,
  digit: number,
): SheetGeometry {
  const pixels = (width: number): number => Math.max(0, widthToPixels(width, digit));
  const usualWidth = pixels(usualWidthOf(usual, digit));
  const widths = new Map<number, number>();
  for (const { from, to, width, hidden: none } of columns) {
    const own = none ? 0 : width === null ? usualWidth : pixels(width);
    for (let col = from; col <= to; col++) widths.set(col, own);
  }
  const usualHeight = Math.abs((numAttr(usual?.defaultRowHeight) ?? DEFAULT_HEIGHT) * PX_PER_POINT);
  const rows = new Map(heights);
  for (const row of listed ?? []) {
    if (!rows.has(row)) rows.set(row, usualHeight);
  }
  for (const row of hidden) rows.set(row, 0);
  return {
    cols: new Axis(usualWidth, widths, MAX_COL_INDEX),
    rows: new Axis(listed ? 0 : usualHeight, rows, MAX_ROW_INDEX),
  };
}

/** What is about to change: sizes in the format's units, null being the usual one, and what is hidden. */
export interface SizeChange {
  widths?: ReadonlyMap<number, number | null>;
  heights?: ReadonlyMap<number, number | null>;
  hiddenCols?: HiddenChange | null;
  rows?: RowVisibility | null;
}

/** Whether the file hides every row it does not list. */
export const hidesOtherRows = (usual: Readonly<Record<string, string>> | undefined): boolean =>
  boolAttr(usual?.zeroHeight);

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
  const hidden = new Set(change.rows?.hide);
  const listed = new Set<number>();
  let row = -1;
  for (const [tag] of xml.slice(from, endOfCells(xml)).matchAll(ROW_TAGS)) {
    row = Number(/\sr\s*=\s*["'](\d+)["']/.exec(tag)?.[1] ?? row + 2) - 1;
    listed.add(row);
    if (tag.includes('ht') || tag.includes('hidden')) {
      const scanner = new XmlScanner(tag);
      scanner.next();
      const own = readRow(scanner, row);
      const px = ownHeight(own);
      if (px !== null) heights.set(row, px);
      if (change.rows?.now(row) ?? own.hidden) hidden.add(row);
    }
  }
  for (const line of eachLine(change.rows?.show ?? [])) listed.add(line);
  for (const [at, points] of change.heights ?? []) {
    if (points === null) heights.delete(at);
    else heights.set(at, points * PX_PER_POINT);
  }
  const settingOf = (col: number): ColumnSetting | undefined =>
    columns.find(({ from: first, to }) => first <= col && col <= to);
  const { widths, hiddenCols } = change;
  const changed = [...new Set([...(widths?.keys() ?? []), ...changedLines(hiddenCols ?? null)])].map(
    (col): ColumnRoom => {
      const known = settingOf(col);
      const width = widths?.get(col);
      return {
        from: col,
        to: col,
        width: width === undefined ? (known?.width ?? null) : width,
        hidden: hiddenNow(hiddenCols ?? null, col) ?? known?.hidden ?? false,
      };
    },
  );
  const rows = { heights, hidden, listed: hidesOtherRows(usual) ? listed : null };
  return layOut(usual, [...columns, ...changed], rows, digit);
}

/** The width of a column the app gives no width, in the unit of the file that `pack` is. */
export function usualColumnWidth(pack: XlsxPackage, book: Book, language: DisplayLanguageId): number {
  const path = pack.partOfType(book.path, 'styles') ?? 'xl/styles.xml';
  const { family, size } = readStyles(pack.xml(path), null, language).defaultFont;
  return pixelsToWidth(APP_COL_WIDTH - EXTRA_PADDING, digitWidth(family, size));
}
