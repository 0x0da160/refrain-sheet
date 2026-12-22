// SPDX-License-Identifier: MIT
/**
 * One worksheet part, written row by row: the cells go out as they come, and
 * what stands before and after them (columns, views, rules) is put around
 * them when the worksheet is finished.
 */
import { cellLabel, columnLabel } from '../../formula';
import { type FormulaValue, numberToText } from '../../formula/value';
import type { CellStyle } from '../../workbook/cell-style';
import type { TextRun } from '../../workbook/rich-text';
import type { Area } from './area';
import { STORED_ERRORS } from './formula-write';
import { XmlSink } from './package-write';
import type { SharedStrings } from './shared-strings-write';
import { CELL_CHROME, EXTRA_PADDING, halfWidths, pixelsToWidth, PX_PER_POINT, widthToPixels } from './sizes';
import type { SheetDefaults, StyleTable } from './styles-write';
import { attrs, escapeXml, RELATIONSHIP_NS, SPREADSHEET_NS, tag } from './xml';

/** Longest text a cell of the format holds. */
export const MAX_CELL_TEXT = 32_767;
/** The font size and row height of the app's cells, in points; the file's default font is as large. */
export const FONT_SIZE = 11;
const ROW_HEIGHT = 18;
const MAX_ROW_POINTS = 409;
/** The app draws a cell without a font size of its own at 13 px, half that per half-width character. */
const APP_HALF_WIDTH = 6.5;
/** The app's cell padding and grid line, px. */
const APP_CHROME = CELL_CHROME + EXTRA_PADDING + 1;
const APP_COL_WIDTH = 104;
/** Text longer than this is not measured: it does not fit a column anyway. */
const MAX_MEASURED = 180;

/** What stands around the rows, in the order the format wants it. */
export interface SheetFrame {
  tabColor?: string;
  views: string;
  columnCount: number;
  /** Set when every row and column is one square of this size, px. */
  paper?: number;
  /** The elements after the rows: protection, filter, rules. */
  after: string;
  /** The elements at the end: drawings. */
  last: string;
}

/** How the app shows a worksheet, its own settings and those it takes from the file or the browser. */
export interface SheetLook {
  wrap: boolean;
  gridlines: boolean;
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
  /** Write the row even when it has no cells. */
  always?: boolean;
}

export class SheetWriter {
  private readonly rows = new XmlSink('');
  private cells: string[] = [];
  private row = 0;
  private look: RowLook = {};
  /** Lines and font size the tallest cell of the row needs. */
  private need = ROW_HEIGHT;
  private used: Area | null = null;
  /** Per column, the pixels its contents need where they fitted in the app. */
  private readonly fitted: number[] = [];
  /** Cells with text that reads as a number, which some applications would flag. */
  private quoted: Area | null = null;

  constructor(
    readonly defaults: SheetDefaults,
    private readonly strings: SharedStrings,
    private readonly styles: StyleTable,
    /** The width of a digit in the default font, px. */
    private readonly digit: number,
    /** The app's width of each column, px (sparse; a missing one is the app's default). */
    private readonly colWidths: readonly number[],
  ) {}

  startRow(row: number, look: RowLook = {}): void {
    this.endRow();
    this.row = row;
    this.look = look;
  }

  /** A cell with only a look. */
  blank(col: number, style: CellStyle): void {
    this.push(col, attrs({ s: this.styles.cellIndex({ style, sheet: this.defaults }) }), '');
  }

  /** A typed value; `shown` is its text as the app shows it (numbers only). */
  value(col: number, value: FormulaValue, style: CellStyle | null, shown = ''): void {
    if (value.type === 'string') {
      this.text(col, value.value, style);
      return;
    }
    const s = this.styles.cellIndex({
      style,
      sheet: this.defaults,
      plainNumber: isPlain(value, style, shown),
    });
    this.fitNumber(col, value, style, shown);
    this.push(col, attrs({ s: s || undefined, t: typeOf(value) }), cached(value));
  }

  /** Text; `quoted` when it would be read as something else if typed again. */
  text(
    col: number,
    text: string,
    style: CellStyle | null,
    quoted = false,
    runs?: readonly TextRun[] | null,
  ): void {
    const s = this.styles.cellIndex({ style, sheet: this.defaults, quoted });
    const index = runs
      ? this.strings.richIndex(runs, { style: style ?? {}, font: this.defaults.font }, this.styles)
      : this.strings.plainIndex(text);
    this.fitText(col, text, style);
    if (quoted) {
      this.quoted = joined(this.quoted, this.row, col);
    }
    this.push(col, attrs({ s: s || undefined, t: 's' }), `<v>${index}</v>`);
  }

  /** A formula and its result; `block` is the range an array formula fills. */
  formula(
    col: number,
    formula: string,
    result: FormulaValue,
    style: CellStyle | null,
    { block, shown = '' }: { block?: string; shown?: string } = {},
  ): void {
    const s = this.styles.cellIndex({
      style,
      sheet: this.defaults,
      plainNumber: isPlain(result, style, shown),
    });
    if (result.type === 'number') {
      this.fitNumber(col, result, style, shown);
    } else {
      this.fitText(col, shown, style);
    }
    // A function this app does not have may be known to the application that opens the file: leave the result to it.
    const known = result.type !== 'error' || result.code !== '#NAME?';
    const t = !known ? undefined : result.type === 'string' ? 'str' : typeOf(result);
    // `cm` marks the one kind of cell metadata there is: an array that spills (`xl/metadata.xml`).
    this.push(
      col,
      attrs({ s: s || undefined, t, cm: block ? 1 : undefined }),
      `<f${block ? attrs({ t: 'array', ref: block }) : ''}>${escapeXml(formula)}</f>${known ? cached(result) : ''}`,
    );
  }

  /** The width of a column in the file, px, once every row is written. */
  columnPixels(col: number, paper?: number): number {
    return widthToPixels(this.width(col, paper), this.digit);
  }

  finish(frame: SheetFrame): Uint8Array {
    this.endRow();
    const sink = new XmlSink();
    const { used } = this;
    const dimension = used ? `A1:${cellLabel(used.bottom, used.right)}` : 'A1';
    const pageFit =
      '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>';
    sink.push(
      `<worksheet xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}">` +
        (frame.tabColor ? `<sheetPr>${tag('tabColor', { rgb: frame.tabColor })}</sheetPr>` : '') +
        `<dimension ref="${dimension}"/>` +
        frame.views +
        tag('sheetFormatPr', {
          // The columns past the last one, which objects may lie over.
          defaultColWidth: this.width(frame.columnCount, frame.paper),
          defaultRowHeight: frame.paper ? points(frame.paper) : ROW_HEIGHT,
          customHeight: true,
        }) +
        this.columns(frame) +
        '<sheetData>',
    );
    sink.pushBytes(this.rows.bytes());
    sink.push(`</sheetData>${frame.after}${pageFit}${this.ignored()}${frame.last}</worksheet>`);
    return sink.bytes();
  }

  private push(col: number, attributes: string, content: string): void {
    const start = `<c r="${cellLabel(this.row, col)}"${attributes}`;
    this.cells.push(content === '' ? `${start}/>` : `${start}>${content}</c>`);
    this.used = joined(this.used, this.row, col);
  }

  private endRow(): void {
    const { cells, look } = this;
    const own = look.height !== undefined ? points(look.height) : undefined;
    const tall =
      own === undefined && this.need > ROW_HEIGHT ? Math.min(MAX_ROW_POINTS, this.need) : undefined;
    if (cells.length > 0 || own !== undefined || look.hidden || look.always) {
      const attributes = attrs({
        r: this.row + 1,
        ht: own ?? tall,
        customHeight: own !== undefined,
        hidden: look.hidden,
      });
      this.rows.push(cells.length > 0 ? `<row${attributes}>${cells.join('')}</row>` : `<row${attributes}/>`);
    }
    this.cells = [];
    this.look = {};
    this.need = ROW_HEIGHT;
  }

  // ----- Sizes -----

  /**
   * A number that does not fit its column is drawn as `####`, so its column
   * is made wide enough for it. One without a format is rounded to fit
   * instead, down to its whole part.
   */
  private fitNumber(col: number, value: FormulaValue, style: CellStyle | null, shown: string): void {
    if (value.type !== 'number' || shown === '') {
      return;
    }
    const text = style?.numberFormat ? shown : shown.replace(/\..*$/, '').slice(0, 11);
    const size = style?.fontSize ?? FONT_SIZE;
    this.widen(col, (halfWidths(text) * this.digit * size) / FONT_SIZE + CELL_CHROME);
    this.grow(1, size);
  }

  /** Text that fitted its column in the app, whose font is a little smaller, still fits. */
  private fitText(col: number, text: string, style: CellStyle | null): void {
    const size = style?.fontSize ?? FONT_SIZE;
    const content = (this.colWidths[col] ?? APP_COL_WIDTH) - APP_CHROME;
    const appHalf = style?.fontSize === undefined ? APP_HALF_WIDTH : (size * PX_PER_POINT) / 2;
    const half = (size * PX_PER_POINT) / 2;
    let lines = 0;
    for (const line of this.defaults.wrap ? text.split('\n', 30) : [text]) {
      const units = line.length > MAX_MEASURED ? line.length : halfWidths(line);
      if (units * appHalf <= content) {
        this.widen(col, units * half + CELL_CHROME);
      }
      lines += this.defaults.wrap ? Math.max(1, Math.ceil((units * appHalf) / Math.max(1, content))) : 1;
    }
    this.grow(lines, size);
  }

  private widen(col: number, px: number): void {
    if (px > (this.fitted[col] ?? 0)) {
      this.fitted[col] = px;
    }
  }

  private grow(lines: number, size: number): void {
    if (lines > 1 || size > 13) {
      this.need = Math.max(this.need, Math.round(lines * size * 1.3 + 3.7));
    }
  }

  /** The width of a column in the file, in its unit. */
  private width(col: number, paper?: number): number {
    const own = (this.colWidths[col] ?? APP_COL_WIDTH) - EXTRA_PADDING;
    return pixelsToWidth(paper ?? Math.ceil(Math.max(own, this.fitted[col] ?? 0)), this.digit);
  }

  private columns({ columnCount, paper }: SheetFrame): string {
    const width = (col: number): number => this.width(col, paper);
    const out: string[] = [];
    for (let from = 0; from < columnCount;) {
      const own = width(from);
      let to = from + 1;
      while (to < columnCount && width(to) === own) to += 1;
      out.push(tag('col', { min: from + 1, max: to, width: own, customWidth: true }));
      from = to;
    }
    return out.length === 0 ? '' : `<cols>${out.join('')}</cols>`;
  }

  /** Text such as `00123` is meant to be text: no mark in the corner of the cell. */
  private ignored(): string {
    const { quoted } = this;
    return quoted
      ? `<ignoredErrors>${tag('ignoredError', { sqref: areaLabel(quoted), numberStoredAsText: true })}</ignoredErrors>`
      : '';
  }
}

const points = (px: number): number => Math.min(MAX_ROW_POINTS, Math.round((px / PX_PER_POINT) * 100) / 100);

/** `<sheetViews>`: the worksheet as it is shown; `selected` when the file opens on it. */
export function sheetViews({ gridlines, zoom, freeze }: SheetLook, selected: boolean): string {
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
    tabSelected: selected,
    zoomScale: zoom,
    zoomScaleNormal: zoom,
    workbookViewId: 0,
  };
  return `<sheetViews>${tag('sheetView', view, panes)}</sheetViews>`;
}

/** `A1:C3`, or `A1` for a single cell. */
export function areaLabel({ top, left, bottom, right }: Area): string {
  const from = cellLabel(top, left);
  return top === bottom && left === right ? from : `${from}:${cellLabel(bottom, right)}`;
}

/** `'Sheet 1'!$A$1:$C$3`. */
export function absoluteArea(sheet: string, { top, left, bottom, right }: Area): string {
  const corner = (row: number, col: number): string => `$${columnLabel(col)}$${row + 1}`;
  const from = corner(top, left);
  const range = top === bottom && left === right ? from : `${from}:${corner(bottom, right)}`;
  return `'${sheet.replace(/'/g, "''")}'!${range}`;
}

function joined(area: Area | null, row: number, col: number): Area {
  return area
    ? {
        top: Math.min(area.top, row),
        left: Math.min(area.left, col),
        bottom: Math.max(area.bottom, row),
        right: Math.max(area.right, col),
      }
    : { top: row, left: col, bottom: row, right: col };
}

/** Whether the cell's date format cannot draw the number, which the app then shows as it is. */
function isPlain(value: FormulaValue, style: CellStyle | null, shown: string): boolean {
  return (
    value.type === 'number' &&
    style?.numberFormat?.dateFormat !== undefined &&
    shown === numberToText(value.value)
  );
}

function typeOf(value: FormulaValue): string | undefined {
  return value.type === 'boolean'
    ? 'b'
    : value.type === 'error'
      ? 'e'
      : value.type === 'empty'
        ? 'str'
        : undefined;
}

function cached(value: FormulaValue): string {
  switch (value.type) {
    case 'number':
      return `<v>${value.value}</v>`;
    case 'boolean':
      return value.value ? '<v>1</v>' : '<v>0</v>';
    case 'error':
      return `<v>${STORED_ERRORS[value.code] ?? value.code}</v>`;
    case 'string':
      return `<v>${escapeXml(value.value)}</v>`;
    case 'empty':
      return '<v></v>';
  }
}
