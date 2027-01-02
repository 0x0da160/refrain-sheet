// SPDX-License-Identifier: MIT
/**
 * One cell of a print (`./view.ts`): its text, its look and its lines,
 * as on the sheet. The text of a worksheet's cell stands in it as it does
 * there (`../cell/layout.ts`), but for lines of dashes and dots, which the
 * joined borders of a printed table cannot have: they print as the nearest
 * line CSS knows.
 */
import { EXTRA_PADDING } from '../../core/interchange/xlsx/sizes';
import { autoAlign } from '../../core/auto-align';
import type { DrawnValue } from '../../core/formula/format-draw';
import type { FormulaValue } from '../../core/formula/value';
import { gridlineOver } from '../../core/workbook/cell/fill';
import { shownTextColor } from '../../core/workbook/cell/number-format';
import {
  type BorderSide,
  type BorderSideValue,
  borderSideValue,
  type CellStyle,
  resolveSharedBorder,
} from '../../core/workbook/cell/style';
import { wrapsText } from '../../core/workbook/cell/tall-text';
import { besideText, lineHeightOf } from '../../core/workbook/cell/text-fit';
import { type Spill, type SpillRow, spillsIn } from '../../core/workbook/cell/text-spill';
import type { ShownLook } from '../../core/workbook/conditional/shown';
import type { MergedRange, MergeIndex } from '../../core/workbook/merged-cells';
import { runsForText, type TextRun } from '../../core/workbook/rich-text';
import { drawings, fillLayers, paintLayers } from '../cell/layers';
import { fitText, layAsLooked, layOver } from '../cell/layout';
import { SHEET_FONT_SIZE_PROPERTY } from '../../app/cell-fonts';
import { CellMeasurer, widthOfText } from '../../app/cell-measure';
import { el } from '../dom';
import { cssBorder, fillerNode, paintTextLook } from '../grid/cell-paint';
import { paintFont } from '../font-choices';
import { richTextNodes } from '../rich-text-render';

/** What a printed grid says of its cells. */
export interface PrintedCells {
  /** The columns that print. */
  cols: number[];
  /** The width of a column, px. */
  width: (col: number) => number;
  /** Row heights the person set (document row → px). */
  rowHeights: ReadonlyMap<number, number>;
  value: (row: number, col: number) => string;
  input: (row: number, col: number) => string;
  evaluate: (row: number, col: number) => FormulaValue;
  /** Whether the cells are those of a worksheet, not of a CSV table, which has only text. */
  isSheet: boolean;
  style: ShownLook;
  /** What the cell's number format code makes of its value (`drawnByCode`). */
  coded: (row: number, col: number) => DrawnValue | null;
  merges: MergeIndex;
  /** Whether cells have only the room beside their text that `.xlsx` files count on. */
  isTight: boolean;
  /** Whether long text wraps onto more lines (as the sheet shows it) or is cut at the cell's edge. */
  wrap: boolean;
}

/** The rows and columns printed next to a cell, or null at the edge of the table. */
export interface PrintedNear {
  above: number | null;
  below: number | null;
  before: number | null;
  after: number | null;
}

/** The size of printed text, its line and the room beside it, px, as in print.css. */
const FONT_SIZE = 12;
const LINE_HEIGHT = 16;
const CELL_CHROME = 13;
const TIGHT_CHROME = CELL_CHROME - EXTRA_PADDING;

export class CellPrinter {
  private readonly measurer: CellMeasurer | null;
  /** The texts of the row printed last that go beyond their cell; its columns count from the first that prints. */
  private spills: { row: number; found: Spill[] } = { row: -1, found: [] };

  constructor(private readonly part: PrintedCells) {
    const root = typeof document === 'undefined' ? null : document.documentElement;
    const looks = root ? getComputedStyle(root) : null;
    const family = looks?.getPropertyValue('--font-sheet').trim();
    const size = Number.parseFloat(looks?.getPropertyValue(SHEET_FONT_SIZE_PROPERTY) ?? '') || FONT_SIZE;
    this.measurer = part.isSheet
      ? CellMeasurer.of({
          family: family || 'sans-serif',
          size,
          weight: '400',
          style: 'normal',
          spacing: 0,
        })
      : null;
  }

  /** How far to the right the texts of a row go: the place of the last column they are over, or of its last cell with one. */
  reach(row: number): number {
    const { cols } = this.part;
    let last = cols.length - 1;
    while (last > 0 && this.part.input(row, cols[last]) === '') last -= 1;
    const spill = this.findSpills(row, last, last + 1).find(({ col }) => col === last);
    return spill?.to ?? last;
  }

  /** The texts of a row that go on over blank cells; the columns are places among those that print. */
  textsOver(row: number): readonly Spill[] {
    return this.spillsOf(row);
  }

  /** Paint a cell, or the merged cells `block` from their first one, into `td`; `shows` its value, or its look alone. */
  paint(
    td: HTMLElement,
    [row, col]: readonly [number, number],
    near: PrintedNear,
    block: MergedRange | undefined,
    shows: boolean,
  ): void {
    const { part } = this;
    const value = shows ? part.value(row, col) : '';
    const style = part.style(row, col);
    const drawn = part.coded(row, col);
    const runs = this.runs(row, col, style, value);
    const text = runs
      ? richTextNodes(runs, style, style?.ruleTextColor)
      : [value !== '' && drawn?.fill ? fillerNode(drawn, drawn.fill) : value];
    // Unwrapped text shows one line, cut at the cell's edge as on screen; the
    // box keeps anchored objects out of that cut.
    const wraps = wrapsText(style, part.wrap);
    const isPlain = !wraps && style?.rotation === undefined && value !== '';
    td.append(...(isPlain ? [el('div', { className: 'print-line' }, text)] : text));
    const align = style?.horizontalAlign ?? (value === '' ? 'left' : autoAlign(part.evaluate(row, col)));
    td.style.textAlign = align === 'left' ? '' : align;
    this.paintBorders(td, row, col, near, block);
    if (style) {
      paintTextLook(td, runs ? withoutLines(style) : style);
      paintFont(td, style);
      td.style.color = shownTextColor(drawn, style);
      td.style.backgroundColor = style.backgroundColor ?? '';
      paintLayers(td, fillLayers(style));
      const drawing = drawings(style);
      td.classList.toggle('print-drawn', drawing.length > 0);
      td.append(...drawing);
    }
    // In a row taller than a line, text is in the middle as on the sheet, where it wraps at the top.
    td.style.verticalAlign = style?.verticalAlign ?? (part.isSheet && !part.wrap ? 'middle' : '');
    if (part.isSheet) {
      this.lay(td, row, col, block, style, value);
    }
  }

  private runs(row: number, col: number, style: CellStyle | null, shown: string): readonly TextRun[] | null {
    const input = style?.runs ? this.part.input(row, col) : '';
    const parts = style?.runs && input.trim() === shown.trim() ? runsForText(style.runs, input) : null;
    const script = style?.script && style.script !== 'baseline' && shown !== '';
    return parts ?? (script ? [{ text: shown }] : null);
  }

  /**
   * The borders of a cell: merged cells take the far ones from their last
   * column and row. Both cells beside a line have it, or the gridline of the
   * one without could win over it.
   */
  private paintBorders(
    td: HTMLElement,
    row: number,
    col: number,
    { above, below, before, after }: PrintedNear,
    block?: MergedRange,
  ): void {
    const side = (at: number | null, across: number | null, name: BorderSide): BorderSideValue | null =>
      at === null || across === null ? null : borderSideValue(this.part.style(at, across), name);
    const [bottom, right] = [block?.bottom ?? row, block?.right ?? col];
    const sides: Array<[BorderSide, BorderSideValue | null, BorderSideValue | null]> = [
      ['borderTop', side(above, col, 'borderBottom'), side(row, col, 'borderTop')],
      ['borderLeft', side(row, before, 'borderRight'), side(row, col, 'borderLeft')],
      ['borderBottom', side(bottom, col, 'borderBottom'), side(below, col, 'borderTop')],
      ['borderRight', side(row, right, 'borderRight'), side(row, after, 'borderLeft')],
    ];
    const fillOf = (at: number | null, across: number | null): string | null =>
      at === null || across === null ? null : (this.part.style(at, across)?.backgroundColor ?? null);
    const own = fillOf(row, col);
    const beside = [fillOf(above, col), fillOf(row, before), fillOf(below, col), fillOf(row, after)];
    sides.forEach(([name, first, second], i) => {
      td.style[name] = cssBorder(resolveSharedBorder(first, second));
      // A fill covers the gridlines around it, as on the sheet.
      if (td.style[name] === '') td.style[`${name}Color`] = gridlineOver(own, beside[i]) ?? '';
    });
  }

  private lay(
    td: HTMLElement,
    row: number,
    col: number,
    block: MergedRange | undefined,
    style: CellStyle | null,
    shown: string,
  ): void {
    const { part, measurer } = this;
    const at = part.cols.indexOf(col);
    const spills = block ? [] : this.spillsOf(row);
    td.classList.toggle(
      'under-text',
      spills.some(({ from, to }) => at >= from && at < to),
    );
    if (shown === '') {
      return;
    }
    const cols = block ? part.cols.filter((c) => c >= block.left && c <= block.right) : [col];
    const height = part.rowHeights.get(row);
    const box = {
      room: cols.reduce((sum, c) => sum + part.width(c), 0) - this.chrome(style),
      height: height === undefined || block ? null : height,
      line:
        measurer && style ? lineHeightOf(style, LINE_HEIGHT, (format) => measurer.size(format)) : LINE_HEIGHT,
      wraps: part.wrap,
      zoom: 1,
      measurer,
    };
    if (style) {
      layAsLooked(td, style, shown, box);
    }
    if (style?.rotation !== undefined || style?.spread === 'fill') {
      return;
    }
    const spill = spills.find((s) => s.col === at);
    if (spill) {
      const widths = part.cols.map(part.width);
      const span = (from: number, to: number): number => widths.slice(from, to).reduce((a, b) => a + b, 0);
      layOver(td, {
        before: span(spill.from, at),
        width: span(spill.from, spill.to + 1) - 1,
        align: spill.align,
      });
      return;
    }
    fitText(td, style, shown, () => part.evaluate(row, col), box);
  }

  /** The width of a cell that is not for its text, px. */
  private chrome(style: CellStyle | null): number {
    return (
      (this.part.isTight ? TIGHT_CHROME : CELL_CHROME) +
      besideText(style, this.measurer?.size(style) ?? FONT_SIZE, 1)
    );
  }

  private spillsOf(row: number): Spill[] {
    if (this.spills.row !== row) {
      this.spills = { row, found: this.findSpills(row) };
    }
    return this.spills.found;
  }

  private findSpills(row: number, from = 0, to = this.part.cols.length): Spill[] {
    const { part, measurer } = this;
    if (!measurer) {
      return [];
    }
    const { cols } = part;
    const isPart = (at: number): boolean => at >= 0 && at < cols.length && !part.merges.at(row, cols[at]);
    const cells: SpillRow = {
      blank: (at) => isPart(at) && part.input(row, cols[at]) === '',
      look: (at) => (isPart(at) ? part.style(row, cols[at]) : null),
      text: (at) => {
        const value = isPart(at) ? part.evaluate(row, cols[at]) : null;
        const shown = value?.type === 'string' ? part.value(row, cols[at]) : '';
        return value === null || shown === ''
          ? null
          : { shown, align: part.style(row, cols[at])?.horizontalAlign ?? autoAlign(value) };
      },
      width: (at) => part.width(cols[at]),
      measure: (text, style) => widthOfText(measurer, text, style),
      size: (style) => measurer.size(style),
      chrome: (style) => this.chrome(style),
      wraps: part.wrap,
    };
    return spillsIn(cells, from, to);
  }
}

/** A look without the lines of its text, which its parts have of their own. */
const withoutLines = (style: CellStyle | null): CellStyle | null =>
  style && { ...style, underline: false, strike: false };
