// SPDX-License-Identifier: MIT
/**
 * A worksheet part apart from its rows: what a writer of the rows has to
 * offer, and what stands before and after them. Two writers there are, one
 * in the Rust core (`src/core/interchange/xlsx/write/sheet-core.ts`) and one that does without it
 * (`src/core/interchange/xlsx/write/sheet.ts`); a file is the same whichever wrote it.
 */
import { cellLabel, columnLabel } from '../../../formula';
import type { FormulaValue } from '../../../formula/value';
import type { CellStyle } from '../../../workbook/cell/style';
import { type HiddenSpans, spanAt } from '../../../workbook/hidden-lines';
import type { TextRun } from '../../../workbook/rich-text';
import type { TextReading } from '../../../formula/text-reading';
import { type Area, areaLabel } from '../area';
import type { StoredFormula } from '../formula-copies';
import { type LineOutline, type Outline, outlineProperties } from '../outline';
import { CELL_CHROME, EXTRA_PADDING, halfWidths, pixelsToWidth, PX_PER_POINT, widthToPixels } from '../sizes';
import { attrs, RELATIONSHIP_NS, SPREADSHEET_NS, tag, XML_DECLARATION } from '../xml';
import type { PackedPart } from '../zip';

/** Longest text a cell of the format holds. */
export const MAX_CELL_TEXT = 32_767;
/** The font size and row height of the app's cells, in points; the file's default font is as large. */
export const FONT_SIZE = 11;
export const ROW_HEIGHT = 18;
export const MAX_ROW_POINTS = 409;
/** The app draws a cell without a font size of its own at 13 px, half that per half-width character. */
const APP_HALF_WIDTH = 6.5;
/** The app's cell padding and grid line, px. */
const APP_CHROME = CELL_CHROME + EXTRA_PADDING + 1;
export const APP_COL_WIDTH = 104;

/** A worksheet that is locked, without a password. */
export const SHEET_LOCK = '<sheetProtection sheet="1" objects="1" scenarios="1"/>';

/** What stands around the rows, in the order the format wants it. */
export interface SheetFrame {
  tabColor?: string;
  views: string;
  columnCount: number;
  hiddenCols?: HiddenSpans;
  /** The groups of its rows and columns; left out for none. */
  outline?: { readonly rows: Outline; readonly cols: Outline };
  /** Set when every row and column is one square of this size, px. */
  paper?: number;
  /** Its cells are fitted to a number of pages when it is printed. */
  fitted?: boolean;
  /** The elements after the rows: protection, filter, rules, pages. */
  after: string;
  /** The elements at the end: drawings. */
  last: string;
}

/** How the app shows a worksheet, its own settings and those it takes from the file or the browser. */
export interface SheetLook {
  wrap: boolean;
  gridlines: boolean;
  /** Cells with a 0 show it; left out: they do. */
  zeros?: boolean;
  /** Percent, when the worksheet or the file sets one. */
  zoom?: number;
  /** The font, when it is not the workbook's. */
  font: string | null;
  /** The width of each column, px (sparse; a missing one is the app's default). */
  colWidths?: readonly number[];
  /** The rows and columns that stay in view. */
  freeze?: { rows: number; cols: number } | null;
}

export interface RowLook {
  /** The height given to the row, px. */
  height?: number;
  hidden?: boolean;
  outline?: LineOutline;
  /** Write the row even when it has no cells. */
  always?: boolean;
}

/** A value that is no text; text has {@link SheetOutput.text}. */
export type PlainValue = Exclude<FormulaValue, { type: 'string' }>;

/** What a cell's style says of its text: of parts with looks of their own, or of how it is read aloud. */
export interface TextParts {
  runs: readonly TextRun[] | null;
  reading: readonly TextReading[] | null;
}

/** Writes the rows of one worksheet from top to bottom, and the cells of a row from left to right. */
export interface SheetOutput {
  startRow(row: number, look?: RowLook): void;
  /** A cell with only a look. */
  blank(col: number, style: CellStyle): void;
  /**
   * What was typed into a cell that has no formula: a number where the app
   * reads one, or with `exact` only where it would show the same characters
   * again, and text otherwise. The style has no date format, and the text no
   * parts of their own.
   */
  input(col: number, input: string, style: CellStyle | null, exact?: boolean): void;
  value(col: number, value: PlainValue, style: CellStyle | null): void;
  /** `quoted`: the text would be read as something else if typed again (undefined: find out). */
  text(
    col: number,
    text: string,
    style: CellStyle | null,
    how?: { quoted?: boolean; parts?: TextParts | null },
  ): void;
  /** A formula and its result; `block` is the range an array formula fills. */
  formula(
    col: number,
    formula: StoredFormula,
    result: FormulaValue,
    style: CellStyle | null,
    block?: string,
  ): void;
  /** A picture in place of a value, by its `vm` in the file; `formula` hands it on, if one does. */
  picture(col: number, vm: number, style: CellStyle | null, formula?: StoredFormula, block?: string): void;
  /** The width of a column in the file, px, once every row is written. */
  columnPixels(col: number, paper?: number): number;
  finish(frame: SheetFrame): Uint8Array | PackedPart;
}

/** The widths of a worksheet's columns: the app's, or more where what fitted there would not in the file. */
export class ColumnWidths {
  /** Per column, the pixels its contents need where they fitted in the app. */
  private readonly fitted: number[] = [];

  constructor(
    /** The app's width of each column, px (sparse; a missing one is the app's default). */
    private readonly own: readonly number[],
    /** The width of a digit in the default font, px. */
    private readonly digit: number,
  ) {}

  /** The room a column of the app has for text, px. */
  room(col: number): number {
    return (this.own[col] ?? APP_COL_WIDTH) - APP_CHROME;
  }

  /** The room in each column that has a width of its own. */
  rooms(): number[] {
    return Array.from(this.own, (_, col) => this.room(col));
  }

  /** The width of a half-width character in the app, px. */
  static half(style: CellStyle | null): number {
    return style?.fontSize === undefined ? APP_HALF_WIDTH : (style.fontSize * PX_PER_POINT) / 2;
  }

  /** How many lines of its column text `units` half-width characters long takes when it wraps. */
  lines(col: number, units: number, style: CellStyle | null): number {
    return Math.max(1, Math.ceil((units * ColumnWidths.half(style)) / Math.max(1, this.room(col))));
  }

  /** Make room for a number `units` digits long. */
  fitNumber(col: number, units: number, style: CellStyle | null): void {
    this.widen(col, (units * this.digit * (style?.fontSize ?? FONT_SIZE)) / FONT_SIZE + CELL_CHROME);
  }

  /** Make room for text `units` half-width characters long. */
  fitText(col: number, units: number, style: CellStyle | null): void {
    this.widen(col, units * (((style?.fontSize ?? FONT_SIZE) * PX_PER_POINT) / 2) + CELL_CHROME);
  }

  private widen(col: number, px: number): void {
    if (px > (this.fitted[col] ?? 0)) {
      this.fitted[col] = px;
    }
  }

  /** The width of a column in the file, in its unit. */
  width(col: number, paper?: number): number {
    const own = (this.own[col] ?? APP_COL_WIDTH) - EXTRA_PADDING;
    return pixelsToWidth(paper ?? Math.ceil(Math.max(own, this.fitted[col] ?? 0)), this.digit);
  }

  pixels(col: number, paper?: number): number {
    return widthToPixels(this.width(col, paper), this.digit);
  }

  xml({ columnCount, paper, hiddenCols = [], outline }: SheetFrame): string {
    const width = (col: number): number => this.width(col, paper);
    const setting = (col: number): string =>
      attrs({
        width: width(col),
        hidden: spanAt(hiddenCols, col) !== null,
        ...outline?.cols.at(col),
        customWidth: true,
      });
    const out: string[] = [];
    // The button of a group at the sheet's edge is on the column after it.
    const count = columnCount + (outline?.cols.at(columnCount).collapsed ? 1 : 0);
    for (let from = 0; from < count;) {
      const own = setting(from);
      let to = from + 1;
      while (to < count && setting(to) === own) to += 1;
      out.push(`<col${attrs({ min: from + 1, max: to })}${own}/>`);
      from = to;
    }
    return out.length === 0 ? '' : `<cols>${out.join('')}</cols>`;
  }
}

/** What the rows have shown of the worksheet once they are written. */
export interface RowsSummary {
  widths: ColumnWidths;
  /** The last row and column with a cell. */
  used: { bottom: number; right: number } | null;
  /** Cells with text that reads as a number, which some applications would flag. */
  quoted: Area | null;
}

/** The part before its rows. */
export function sheetHead(frame: SheetFrame, { widths, used }: RowsSummary): string {
  const dimension = used ? `A1:${cellLabel(used.bottom, used.right)}` : 'A1';
  const properties =
    (frame.tabColor ? tag('tabColor', { rgb: frame.tabColor }) : '') +
    (frame.outline ? outlineProperties(frame.outline.rows, frame.outline.cols) : '') +
    (frame.fitted ? tag('pageSetUpPr', { fitToPage: true }) : '');
  return (
    `${XML_DECLARATION}<worksheet xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}">` +
    (properties && `<sheetPr>${properties}</sheetPr>`) +
    `<dimension ref="${dimension}"/>` +
    frame.views +
    tag('sheetFormatPr', {
      // The columns past the last one, which objects may lie over.
      defaultColWidth: widths.width(frame.columnCount, frame.paper),
      defaultRowHeight: frame.paper ? points(frame.paper) : ROW_HEIGHT,
      customHeight: true,
      outlineLevelRow: frame.outline?.rows.depth || undefined,
      outlineLevelCol: frame.outline?.cols.depth || undefined,
    }) +
    widths.xml(frame) +
    '<sheetData>'
  );
}

/** The part after its rows. */
export function sheetTail(frame: SheetFrame, { quoted }: RowsSummary): string {
  // Text such as `00123` is meant to be text: no mark in the corner of the cell.
  const ignored = quoted
    ? `<ignoredErrors>${tag('ignoredError', { sqref: areaLabel(quoted), numberStoredAsText: true })}</ignoredErrors>`
    : '';
  return `</sheetData>${frame.after}${ignored}${frame.last}</worksheet>`;
}

/** Text longer than this is not measured: it does not fit a column anyway. */
const MAX_MEASURED = 180;

/** How many half-width characters a line of text is as wide as. */
export const lineUnits = (line: string): number =>
  line.length > MAX_MEASURED ? line.length : halfWidths(line);

/** The lines of a text whose heights are counted. */
export const textLines = (text: string): string[] => text.split('\n', 30);

/** The height a row needs for a cell with `lines` lines of text, in points. */
export const textPoints = (lines: number, style: CellStyle | null): number =>
  Math.round(lines * (style?.fontSize ?? FONT_SIZE) * 1.3 + 3.7);

/**
 * How much of a turned text's length (`along`) and of the height of its line
 * (`across`) stands upright; null for text that is not turned. A letter of
 * stacked text takes a line of its own, whether it is half or full width.
 */
export function turnOf(style: CellStyle | null): { along: number; across: number } | null {
  const rotation = style?.rotation;
  if (rotation === undefined) {
    return null;
  }
  const turn = rotation === 'stacked' ? 0 : (Math.abs(rotation) * Math.PI) / 180;
  return rotation === 'stacked'
    ? { along: 1.6, across: 0 }
    : { along: Math.sin(turn), across: Math.cos(turn) };
}

/** The height a row needs for a turned text `units` half-width characters long, in points. */
export function turnedPoints(
  units: number,
  style: CellStyle | null,
  { along, across }: NonNullable<ReturnType<typeof turnOf>>,
): number {
  const size = style?.fontSize ?? FONT_SIZE;
  return Math.round((units / 2) * size * along + size * 1.3 * across + 3.7);
}

/** Pixels as a row height, in points. */
export const points = (px: number): number =>
  Math.min(MAX_ROW_POINTS, Math.round((px / PX_PER_POINT) * 100) / 100);

/** `<sheetViews>`: the worksheet as it is shown; `selected` when the file opens on it. */
export function sheetViews({ gridlines, zeros, zoom, freeze }: SheetLook, selected: boolean): string {
  const { rows, cols } = freeze ?? { rows: 0, cols: 0 };
  const pane = rows > 0 ? (cols > 0 ? 'bottomRight' : 'bottomLeft') : 'topRight';
  const panes =
    rows > 0 || cols > 0
      ? tag('pane', {
          xSplit: cols || undefined,
          ySplit: rows || undefined,
          topLeftCell: cellLabel(rows, cols),
          activePane: pane,
          state: 'frozen',
        }) + tag('selection', { pane })
      : '';
  const view = {
    showGridLines: gridlines ? undefined : '0',
    showZeros: zeros === false ? '0' : undefined,
    tabSelected: selected,
    zoomScale: zoom,
    zoomScaleNormal: zoom,
    workbookViewId: 0,
  };
  return `<sheetViews>${tag('sheetView', view, panes)}</sheetViews>`;
}

/** `'Sheet 1'!$A$1:$C$3`. */
export function absoluteArea(sheet: string, { top, left, bottom, right }: Area): string {
  const corner = (row: number, col: number): string => `$${columnLabel(col)}$${row + 1}`;
  const from = corner(top, left);
  const range = top === bottom && left === right ? from : `${from}:${corner(bottom, right)}`;
  return `'${sheet.replace(/'/g, "''")}'!${range}`;
}
