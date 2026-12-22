// SPDX-License-Identifier: MIT
/** One worksheet of the app written into an `.xlsx` file: its cells row by row, then everything around them. */
import { dateStamp } from '../../date-stamp';
import { EMPTY_VALUE, type FormulaValue, isFormula } from '../../formula';
import { forEachIndexSliced, type SliceOptions } from '../../scheduler';
import { dateTextSerial, formatCellText } from '../../workbook/cell-number-format';
import type { CellStyle } from '../../workbook/cell-style';
import { computeHiddenRows, parseFilterNumber } from '../../workbook/filter';
import { DEFAULT_ROW_HEIGHT } from '../../workbook/row-heights';
import type { RsfDocument } from '../../workbook/rsf-document';
import { runsForText } from '../../workbook/rich-text';
import type { SheetImage } from '../../workbook/sheet-images';
import type { SheetObject } from '../../workbook/sheet-objects';
import { timeZoneOffsetMs } from '../../workbook/timezone';
import type { Worksheet } from '../../workbook/worksheet';
import { type Area, LAST_ROW } from './area';
import { literalFormulaValue, needsQuoting } from './cell-input';
import { chartXml } from './chart-write';
import { commentShapes, commentsXml, type SheetComment } from './comments-write';
import { drawingXml, type ObjectParts } from './drawing-write';
import { autoFilter, filterArea } from './filter-write';
import { formulaAt, type StoredFormula, StoredFormulas } from './formula-copies';
import type { LossLog, XlsxExportLossKind } from './losses';
import { conditionalFormatting, dataValidations } from './rules-write';
import { MAX_COL_INDEX } from './sheet-read';
import { areaLabel, MAX_CELL_TEXT, type SheetLook, type SheetOutput, sheetViews } from './sheet-frame';
import { argb } from './styles-write';
import type { WorkbookWriter } from './workbook-write';
import { tag } from './xml';

/** Functions whose result is an array even when it fills one cell. */
const GIVES_ARRAY = /\b(?:FILTER|SEQUENCE|SORT|SORTBY|TEXTSPLIT|UNIQUE|XLOOKUP)\(/i;

export interface GridWriteContext {
  doc: RsfDocument;
  book: WorkbookWriter;
  losses: LossLog<XlsxExportLossKind>;
  /** Write each formula's result instead of the formula. */
  values: boolean;
  /** A picture as PNG, for the types the format does not have, or null when it cannot be drawn. */
  toPng: (image: SheetImage) => Promise<Uint8Array | null>;
  /** The pictures already in the file, by id: the part and, for a drawing, its original. */
  pictures: Map<string, { bitmap: string; svg?: string } | null>;
  /** Parts named so far, by kind, so every one gets a number of its own. */
  counts: { drawing: number; chart: number; comments: number };
}

/** Write worksheet `index`; false when `slices.shouldStop` ended it early. */
export async function writeGrid(
  ctx: GridWriteContext,
  sheet: Worksheet,
  index: number,
  look: SheetLook,
  slices: SliceOptions,
): Promise<boolean> {
  const writer = new GridWriter(ctx, sheet, index, look);
  if (!(await forEachIndexSliced(writer.rowCount, (row) => writer.row(row), slices))) {
    return false;
  }
  await writer.finish();
  return true;
}

class GridWriter {
  readonly rowCount: number;
  private readonly columnCount: number;
  private readonly out: SheetOutput;
  private readonly hidden: ReadonlySet<number>;
  private readonly spills: boolean;
  private readonly formulas: StoredFormulas;

  constructor(
    private readonly ctx: GridWriteContext,
    private readonly sheet: Worksheet,
    private readonly index: number,
    private readonly look: SheetLook,
  ) {
    const { doc, book } = ctx;
    this.rowCount = Math.min(sheet.rowCount, LAST_ROW + 1);
    this.columnCount = Math.min(sheet.columnCount, MAX_COL_INDEX + 1);
    if (this.rowCount < sheet.rowCount) {
      ctx.losses.add('rowLimit', sheet.name, this.rowCount, 0, sheet.rowCount - this.rowCount);
    }
    if (this.columnCount < sheet.columnCount) {
      ctx.losses.add('columnLimit', sheet.name, 0, this.columnCount, sheet.columnCount - this.columnCount);
    }
    this.out = book.sheet({ font: look.font, wrap: look.wrap }, look.colWidths ?? []);
    this.spills = doc.hasSpills(sheet.id);
    const names = new Map(doc.sheets.map((s, i) => [s.name.trim().toLowerCase(), book.names[i]]));
    this.formulas = new StoredFormulas(sheet, (name) => names.get(name.trim().toLowerCase()) ?? null);
    this.hidden = this.hiddenRows();
  }

  row(row: number): void {
    const { sheet, out } = this;
    out.startRow(row, { height: sheet.rowHeights.get(row), hidden: this.hidden.has(row) });
    const styles = sheet.rowStyles(row);
    for (let col = 0; col < this.columnCount; col++) {
      const input = sheet.getValue(row, col);
      const style = styles?.get(col) ?? null;
      if (input !== '') {
        this.cell(row, col, input, style);
        continue;
      }
      const value = this.spills ? this.ctx.doc.evaluateInSheet(sheet, row, col) : EMPTY_VALUE;
      if (value.type !== 'empty') {
        this.plain(row, col, value, style);
      } else if (style) {
        out.blank(col, style);
      }
    }
  }

  async finish(): Promise<void> {
    const { ctx, sheet, index, look } = this;
    const { book, losses } = ctx;
    const path = book.pathOf(index);
    const lost =
      (kind: XlsxExportLossKind) =>
      (area: Area): void =>
        losses.add(kind, sheet.name, area.top, area.left);
    if (sheet.pivot) {
      losses.add('pivotTable', sheet.name);
    }
    if (sheet.printArea) {
      book.name('_xlnm.Print_Area', index, this.within(sheet.printArea));
    }
    const after = [
      sheet.locked ? '<sheetProtection sheet="1" objects="1" scenarios="1"/>' : '',
      this.filter(),
      conditionalFormatting(sheet.conditionalFormats, book.styles, lost('conditionalFormat')),
      dataValidations(sheet.validations, lost('validation')),
    ];
    const last = [await this.drawing(path), this.comments(path)];
    const data = this.out.finish({
      tabColor: sheet.tabColor === undefined ? undefined : argb(sheet.tabColor),
      views: sheetViews(look, sheet.id === ctx.doc.activeSheetId),
      columnCount: this.columnCount,
      paper: sheet.paper,
      after: after.join(''),
      last: last.join(''),
    });
    book.pack.add(path, 'worksheet', data);
  }

  // ----- Cells -----

  private cell(row: number, col: number, input: string, style: CellStyle | null): void {
    const { ctx, sheet, out } = this;
    const typed = !isFormula(input);
    if (
      typed &&
      input.length <= MAX_CELL_TEXT &&
      (style === null || (style.runs === undefined && style.numberFormat?.dateFormat === undefined))
    ) {
      out.input(col, input, style);
      return;
    }
    const literal = typed ? null : literalFormulaValue(input);
    if (literal) {
      this.plain(row, col, literal, style);
      return;
    }
    const value = ctx.doc.evaluateInSheet(sheet, row, col);
    if (typed || ctx.values) {
      this.plain(row, col, value, style, input);
      return;
    }
    const formula = this.formulas.at(row, col, input);
    if (formula === null) {
      ctx.losses.add('formula', sheet.name, row, col);
      this.plain(row, col, value, style);
      return;
    }
    const result =
      value.type === 'string' && value.value.length > MAX_CELL_TEXT
        ? { ...value, value: value.value.slice(0, MAX_CELL_TEXT) }
        : value;
    out.formula(col, formula, result, style, this.block(row, col, formula));
  }

  /** The range the result of an array formula fills, or undefined for any other formula. */
  private block(row: number, col: number, formula: StoredFormula): string | undefined {
    const { doc, book } = this.ctx;
    if (!this.sheet.formulas.runAt(row, col)?.template.canSpill) {
      return undefined;
    }
    const spill = doc.spillAnchorAt(this.sheet.id, row, col);
    const fills = spill?.row === row && spill.col === col;
    if (!fills && !GIVES_ARRAY.test(formulaAt(formula, row))) {
      return undefined;
    }
    book.hasSpills = true;
    const { bottom, right } = fills ? spill : { bottom: row, right: col };
    return areaLabel({ top: row, left: col, bottom, right });
  }

  /** A cell without a formula. `input` is the text it was typed as, when it has parts with looks of their own. */
  private plain(
    row: number,
    col: number,
    value: FormulaValue,
    style: CellStyle | null,
    input?: string,
  ): void {
    const { ctx, out, sheet } = this;
    if (value.type !== 'string') {
      out.value(col, value, style);
      return;
    }
    const text = value.value;
    // A date typed as text that the cell's format redraws is a date in the file.
    const format = style?.numberFormat;
    const serial =
      format && formatCellText(text, format, ctx.doc.displayLanguage) !== null ? dateTextSerial(text) : null;
    if (serial !== null) {
      out.value(col, { type: 'number', value: serial }, style);
      return;
    }
    if (text.length > MAX_CELL_TEXT) {
      ctx.losses.add('longText', sheet.name, row, col);
      out.text(col, text.slice(0, MAX_CELL_TEXT), style, { quoted: needsQuoting(text) });
      return;
    }
    out.text(col, text, style, { runs: input === undefined ? null : runsForText(style?.runs, input) });
  }

  // ----- Around the cells -----

  private within({ top, left, bottom, right }: Area): Area {
    return {
      top: Math.min(top, this.rowCount - 1),
      left: Math.min(left, this.columnCount - 1),
      bottom: Math.min(bottom, this.rowCount - 1),
      right: Math.min(right, this.columnCount - 1),
    };
  }

  private hiddenRows(): ReadonlySet<number> {
    const { sheet } = this;
    const { doc } = this.ctx;
    if (!sheet.filter || sheet.filter.columns.length === 0) {
      return new Set();
    }
    const now = Date.now();
    return computeHiddenRows(sheet.filter, {
      display: this.display,
      number: (row, col) => {
        const value = doc.evaluateInSheet(sheet, row, col);
        return value.type === 'number'
          ? value.value
          : value.type === 'string'
            ? parseFilterNumber(value.value)
            : null;
      },
      today: dateStamp('date', now, timeZoneOffsetMs(now, doc.timezone)),
    });
  }

  private readonly display = (row: number, col: number): string =>
    this.ctx.doc.getSheetDisplayValue(this.sheet.id, row, col);

  private filter(): string {
    const { filter } = this.sheet;
    if (!filter) {
      return '';
    }
    const area = filterArea(filter);
    if (!area) {
      this.ctx.losses.add('filter', this.sheet.name, filter.top, filter.left);
      return '';
    }
    const clipped = this.within(area);
    this.ctx.book.name('_xlnm._FilterDatabase', this.index, clipped, true);
    return autoFilter(filter, clipped, this.display, this.hidden);
  }

  private comments(path: string): string {
    const { book, counts } = this.ctx;
    const comments: SheetComment[] = this.sheet
      .collectComments()
      .filter(([row, col]) => row < this.rowCount && col < this.columnCount)
      .map(([row, col, text]) => ({ row, col, text }));
    if (comments.length === 0) {
      return '';
    }
    const n = (counts.comments += 1);
    book.pack.add(`xl/comments${n}.xml`, 'comments', commentsXml(comments, book.styles.defaultFont.name));
    book.pack.relate(path, 'comments', `xl/comments${n}.xml`);
    const shapes = `xl/drawings/vmlDrawing${n}.vml`;
    book.pack.add(shapes, 'vmlDrawing', new TextEncoder().encode(commentShapes(comments, this.index + 1)));
    return tag('legacyDrawing', { 'r:id': book.pack.relate(path, 'vmlDrawing', shapes) });
  }

  private async drawing(path: string): Promise<string> {
    const { ctx, sheet } = this;
    const { book, counts } = ctx;
    if (sheet.objects.length === 0) {
      return '';
    }
    const part = `xl/drawings/drawing${counts.drawing + 1}.xml`;
    const parts = new Map<SheetObject, ObjectParts>();
    for (const object of sheet.objects) {
      const made = await this.partsOf(object, part);
      if (made) {
        parts.set(object, made);
      } else {
        ctx.losses.add(object.kind === 'chart' ? 'chart' : 'picture', sheet.name, object.row, object.col);
      }
    }
    if (parts.size === 0) {
      return '';
    }
    counts.drawing += 1;
    const sizes = {
      colWidth: (col: number) => this.out.columnPixels(col, sheet.paper),
      rowHeight: (row: number) =>
        this.hidden.has(row) ? 0 : (sheet.paper ?? sheet.rowHeights.get(row) ?? DEFAULT_ROW_HEIGHT),
    };
    book.pack.add(
      part,
      'drawing',
      drawingXml(sheet.objects, sizes, (object) => parts.get(object) ?? null),
    );
    return tag('drawing', { 'r:id': book.pack.relate(path, 'drawing', part) });
  }

  /** Add the parts an object needs, or null when it cannot be written. */
  private async partsOf(object: SheetObject, drawing: string): Promise<ObjectParts | null> {
    const { ctx } = this;
    const { book, doc, counts } = ctx;
    if (object.kind === 'chart') {
      const xml = object.chart
        ? chartXml(doc, object.chart, (id) => book.names[doc.sheetIndex(id)] ?? null)
        : null;
      if (xml === null) {
        return null;
      }
      const part = `xl/charts/chart${(counts.chart += 1)}.xml`;
      book.pack.add(part, 'chart', xml);
      return { chart: book.pack.relate(drawing, 'chart', part) };
    }
    if (object.kind !== 'image') {
      return {};
    }
    const picture = object.image === undefined ? null : await this.picture(object.image);
    return (
      picture && {
        picture: {
          bitmap: book.pack.relate(drawing, 'image', picture.bitmap),
          ...(picture.svg === undefined ? {} : { svg: book.pack.relate(drawing, 'image', picture.svg) }),
        },
      }
    );
  }

  /** The picture `id` in the file, added the first time it is asked for. */
  private async picture(id: string): Promise<{ bitmap: string; svg?: string } | null> {
    const { book, doc, pictures, toPng } = this.ctx;
    const known = pictures.get(id);
    if (known !== undefined) {
      return known;
    }
    const image = doc.images.get(id);
    const direct = image?.type === 'image/png' || image?.type === 'image/jpeg';
    const bytes = !image ? null : direct ? image.bytes : await toPng(image);
    let made: { bitmap: string; svg?: string } | null = null;
    if (image && bytes) {
      const name = `xl/media/image${pictures.size + 1}`;
      made = { bitmap: `${name}.${image.type === 'image/jpeg' ? 'jpeg' : 'png'}` };
      book.pack.add(made.bitmap, 'image', bytes);
      if (image.type === 'image/svg+xml') {
        made.svg = `${name}.svg`;
        book.pack.add(made.svg, 'image', image.bytes);
      }
    }
    pictures.set(id, made);
    return made;
  }
}
