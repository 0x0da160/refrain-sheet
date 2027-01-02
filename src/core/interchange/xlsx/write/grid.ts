// SPDX-License-Identifier: MIT
/** One worksheet of the app written into an `.xlsx` file: its cells row by row, then everything around them. */
import { EMPTY_VALUE, type FormulaValue, isFormula } from '../../../formula';
import { pictureOfInput } from '../../../formula/picture-value';
import { forEachIndexSliced, type SliceOptions } from '../../../scheduler';
import { redrawnDate, redraws } from '../../../workbook/cell/number-format';
import type { CellStyle } from '../../../workbook/cell/style';
import { linksOfFormulas } from '../../../workbook/formula-links';
import type { PagePicture } from '../../../workbook/page-pictures';
import { DEFAULT_ROW_HEIGHT } from '../../../workbook/row-heights';
import { spanAt } from '../../../workbook/hidden-lines';
import { NO_GROUPS } from '../../../workbook/line-groups';
import type { RsfDocument } from '../../../rsf/document';
import { withLinks } from '../../../workbook/sheet/links';
import type { SheetObject } from '../../../workbook/sheet/objects';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, areaLabel, LAST_ROW } from '../area';
import { arrayBlock } from '../array-block';
import { literalFormulaValue, needsQuoting } from '../cell-input';
import { chartXml } from '../chart/write';
import { commentShapes, commentsXml, type SheetComment } from './comments';
import { CONTROL_SHAPE_TYPE, controlShape } from './controls';
import { drawingXml, type ObjectParts, Placement, type SheetSizes } from './drawing';
import { autoFilter, filterArea, filteredRows } from './filter';
import { pageElements, titlesFormula } from '../sheet/page-setup';
import { formulaAt, StoredFormulas } from '../formula-copies';
import type { LossLog, XlsxExportLossKind } from '../losses';
import { FlatTables } from '../flat-tables';
import { hyperlinks, linkTarget } from './links';
import { mergeCells } from './merges';
import { rowBreaksInFile } from './page-breaks';
import { pagePictureShapes } from './page-pictures';
import type { WrittenPictures } from './pictures';
import type { FileNames } from './formula';
import type { StoredNames } from './names';
import { laterSparklines, sparklineGroups } from '../sparkline/write';
import { dataValidations } from './validations';
import { conditionalFormats } from '../conditional/write';
import { MAX_COL_INDEX } from '../read/sheet';
import { hasFilter, type TableNames, tableXml, type WrittenTable, writtenTables } from './sheet-tables';
import {
  MAX_CELL_TEXT,
  SHEET_LOCK,
  type SheetFrame,
  type SheetLook,
  type SheetOutput,
  sheetViews,
} from '../sheet/frame';
import { outlineOf } from '../outline';
import { hasParts, textParts } from './shared-strings';
import { argb } from './styles';
import type { WorkbookWriter } from './workbook';
import { tag } from '../xml';

export interface GridWriteContext {
  doc: RsfDocument;
  book: WorkbookWriter;
  losses: LossLog<XlsxExportLossKind>;
  /** Write each formula's result instead of the formula. */
  values: boolean;
  pictures: WrittenPictures;
  /** The worksheet the file opens on: the one the app shows, or the next one when that is hidden. */
  active: string;
  /** Parts named so far, by kind, so every one gets a number of its own. */
  counts: { drawing: number; chart: number; comments: number; table: number };
  /** The defined names the file has. */
  names: StoredNames;
  /** Gives the tables of the file their names. */
  tableNames: TableNames;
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
  /** The rows its filter hides. */
  private readonly filtered: ReadonlySet<number>;
  private readonly outline: SheetFrame['outline'];
  private readonly spills: boolean;
  private readonly formulas: StoredFormulas;
  /** What its formulas may refer to in the file. */
  private readonly names: FileNames;
  /** The tables the file has as tables, and those whose cells only look like one there. */
  private readonly tables: readonly WrittenTable[];
  private readonly flat: FlatTables;
  /** The names of tables' columns, which are the texts of the cells in their first rows. */
  private readonly headers: ReadonlyMap<number, ReadonlyMap<number, string>>;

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
    this.names = ctx.names.on(sheet.id);
    this.formulas = new StoredFormulas(sheet, this.names);
    this.filtered = filteredRows(ctx.doc, sheet);
    this.outline =
      sheet.rowGroups === NO_GROUPS && sheet.colGroups === NO_GROUPS
        ? undefined
        : {
            rows: outlineOf(sheet.rowGroups, sheet.hiddenRows, sheet.rowCount),
            cols: outlineOf(sheet.colGroups, sheet.hiddenCols, sheet.columnCount),
          };
    const written = writtenTables(sheet, doc);
    this.tables = [...written.values()].filter((table) => table !== null);
    const flat = sheet.tables.filter((table) => table.look && !written.get(table));
    flat.forEach(({ top, left }) => ctx.losses.add('table', sheet.name, top, left));
    this.flat = new FlatTables(flat, sheet, this.filtered);
    this.headers = headerTexts(this.tables);
  }

  private isHidden(row: number): boolean {
    return this.filtered.has(row) || spanAt(this.sheet.hiddenRows, row) !== null;
  }

  row(row: number): void {
    const { sheet, out } = this;
    const outline = this.outline?.rows.at(row);
    out.startRow(row, { height: sheet.rowHeights.get(row), hidden: this.isHidden(row), outline });
    const styles = sheet.rowStyles(row);
    const headers = this.headers.get(row);
    for (let col = 0; col < this.columnCount; col++) {
      const input = sheet.getValue(row, col);
      const style = this.flat.styleAt(row, col, styles?.get(col) ?? null);
      const header = headers?.get(col);
      if (header !== undefined) {
        // A header cell is a text, also where the app reads it as a number.
        out.text(col, header, style, {
          quoted: needsQuoting(header),
          parts: textParts(style, header),
        });
        continue;
      }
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
    const setup = sheet.pageSetup ?? {};
    const titles = titlesFormula(setup, book.names[index]);
    if (titles) {
      book.nameFormula('_xlnm.Print_Titles', index, titles);
    }
    const { styles } = book;
    const formats = conditionalFormats(
      sheet.conditionalFormats,
      {
        differentialIndex: (style) => styles.differentialIndex(style),
        differential: (style) => styles.differential(style),
        names: this.names,
        sheet: sheet.name,
      },
      index,
      lost('conditionalFormat'),
    );
    const after = [
      sheet.locked ? SHEET_LOCK : '',
      this.filter(),
      mergeCells(sheet.merges),
      formats.main,
      dataValidations(sheet.validations, { names: this.names, sheet: sheet.name }, lost('validation')),
      // `HYPERLINK` is written as its value (`formula.ts`), so where it leads now goes with that.
      hyperlinks(withLinks(linksOfFormulas(ctx.doc, sheet), sheet.links), {
        sheetName: this.names.sheet,
        relate: (addresses) =>
          new Map(addresses.map((to) => [to, book.pack.relateExternal(path, 'hyperlink', to)])),
        lose: lost('hyperlink'),
      }),
      pageElements(
        setup,
        rowBreaksInFile(ctx.doc, sheet, setup, (row) => losses.add('pageBreaks', sheet.name, row, 0)),
      ),
    ];
    const sparklines = sparklineGroups(
      sheet.sparklines,
      { sheet: sheet.name, sheetName: this.names.sheet },
      lost('sparkline'),
    );
    const later = formats.later + laterSparklines(sparklines);
    const last = [
      await this.drawing(path),
      this.comments(path),
      await this.pagePictures(path),
      await this.background(path),
      this.tableParts(path),
      later && `<extLst>${later}</extLst>`,
    ];
    if (this.outline?.rows.at(this.rowCount).collapsed && this.rowCount <= LAST_ROW) {
      this.out.startRow(this.rowCount, { outline: { collapsed: true } });
    }
    const data = this.out.finish({
      tabColor: sheet.tabColor === undefined ? undefined : argb(sheet.tabColor),
      views: sheetViews(look, sheet.id === ctx.active),
      columnCount: this.columnCount,
      hiddenCols: sheet.hiddenCols,
      outline: this.outline,
      paper: sheet.paper,
      fitted: setup.fit !== undefined,
      after: after.join(''),
      last: last.join(''),
    });
    book.pack.add(path, 'worksheet', data);
  }

  // ----- Cells -----

  private cell(row: number, col: number, input: string, style: CellStyle | null): void {
    const { ctx, sheet, out } = this;
    if (style?.ellipsis) ctx.losses.add('ellipsis', sheet.name, row, col);
    const typed = !isFormula(input);
    if (
      typed &&
      input.length <= MAX_CELL_TEXT &&
      (style === null || (!hasParts(style) && !redraws(style.numberFormat)))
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
    const picture = typed ? undefined : ctx.book.cellPictures.numberOf(value);
    if (picture !== undefined) {
      this.picture(row, col, input, picture, style);
      return;
    }
    if (typed || ctx.values) {
      this.plain(row, col, value, style, input);
      return;
    }
    const formula = this.formulas.at(row, col, input);
    if (formula === null) {
      ctx.losses.add(pictureOfInput(input) ? 'picture' : 'formula', sheet.name, row, col);
      this.plain(row, col, value, style);
      return;
    }
    const result =
      value.type === 'string' && value.value.length > MAX_CELL_TEXT
        ? { ...value, value: value.value.slice(0, MAX_CELL_TEXT) }
        : value;
    out.formula(col, formula, result, style, this.block(row, col));
  }

  /** A cell that stands for a picture: one of its own, or one its formula hands on. */
  private picture(row: number, col: number, input: string, vm: number, style: CellStyle | null): void {
    const { ctx, sheet, out } = this;
    const isOwn = ctx.values || pictureOfInput(input) !== null;
    const formula = isOwn ? null : this.formulas.at(row, col, input);
    if (formula === null) {
      if (!isOwn) ctx.losses.add('formula', sheet.name, row, col);
      out.picture(col, vm, style);
      return;
    }
    out.picture(col, vm, style, formula, this.block(row, col));
  }

  /** The range the result of an array formula fills, or undefined for any other formula. */
  private block(row: number, col: number): string | undefined {
    const { doc, book } = this.ctx;
    const block = arrayBlock(doc, this.sheet, row, col);
    if (!block) {
      return undefined;
    }
    book.hasSpills = true;
    return areaLabel(block);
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
    const picture = ctx.book.cellPictures.numberOf(value);
    if (picture !== undefined) {
      out.picture(col, picture, style);
      return;
    }
    const text = value.value;
    // A date typed as text that the cell's format redraws is a date in the file.
    const serial = redrawnDate(text, style?.numberFormat);
    if (serial !== null) {
      out.value(col, { type: 'number', value: serial }, style);
      return;
    }
    if (text.length > MAX_CELL_TEXT) {
      ctx.losses.add('longText', sheet.name, row, col);
      out.text(col, text.slice(0, MAX_CELL_TEXT), style, { quoted: needsQuoting(text) });
      return;
    }
    out.text(col, text, style, { parts: input === undefined ? null : textParts(style, input) });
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

  private readonly display = (row: number, col: number): string =>
    this.ctx.doc.getSheetDisplayValue(this.sheet.id, row, col);

  private filter(): string {
    const { filter } = this.sheet;
    if (!filter || this.tables.some(({ table }) => hasFilter(this.sheet, table))) {
      return '';
    }
    const area = filterArea(filter);
    if (!area) {
      this.ctx.losses.add('filter', this.sheet.name, filter.top, filter.left);
      return '';
    }
    const clipped = this.within(area);
    this.ctx.book.name('_xlnm._FilterDatabase', this.index, clipped, true);
    return autoFilter(filter, clipped, this.display, this.filtered);
  }

  /** Add the part of each table, and name them. */
  private tableParts(path: string): string {
    const { sheet, tables, ctx } = this;
    const { book, counts, tableNames } = ctx;
    const parts = tables.map((written) => {
      const { table } = written;
      const id = (counts.table += 1);
      const part = `xl/tables/table${id}.xml`;
      const area = hasFilter(sheet, table) && filterArea(sheet.filter!);
      const xml = tableXml(written, sheet, {
        id,
        name: tableNames.next(table.name),
        style: table.look && book.styles.tableStyle(table.look),
        filter: area ? autoFilter(sheet.filter!, area, this.display, this.filtered) : '',
        formulaAt: (row, col) => {
          const formula = ctx.values ? null : this.formulas.at(row, col, sheet.getValue(row, col));
          return formula === null ? null : formulaAt(formula, row);
        },
      });
      book.pack.add(part, 'table', xml);
      return tag('tablePart', { 'r:id': book.pack.relate(path, 'table', part) });
    });
    return parts.length === 0 ? '' : tag('tableParts', { count: parts.length }, parts.join(''));
  }

  /** Add the notes of the cells, and the shapes of theirs and of the parts of forms. */
  private comments(path: string): string {
    const { book, counts } = this.ctx;
    const comments: SheetComment[] = this.sheet
      .collectComments()
      .filter(([row, col]) => row < this.rowCount && col < this.columnCount)
      .map(([row, col, text]) => ({ row, col, text }));
    const controls = this.sheet.objects.filter(({ control }) => control);
    if (comments.length + controls.length === 0) {
      return '';
    }
    for (const { control, text, row, col } of controls) {
      // The format has them in cells, which the app does not know.
      const isChoice = control!.type === 'list' || control!.type === 'dropdown';
      if (isChoice && text) this.ctx.losses.add('controlChoices', this.sheet.name, row, col);
    }
    const n = (counts.comments += 1);
    if (comments.length > 0) {
      book.pack.add(`xl/comments${n}.xml`, 'comments', commentsXml(comments, book.styles.defaultFont.name));
      book.pack.relate(path, 'comments', `xl/comments${n}.xml`);
    }
    const place = new Placement(this.sizes());
    const forms = {
      type: controls.length > 0 ? CONTROL_SHAPE_TYPE : '',
      shapes: controls.map((own) => (id: number, order: number) => controlShape(own, place, id, order)),
    };
    const shapes = `xl/drawings/vmlDrawing${n}.vml`;
    const xml = commentShapes(comments, this.index + 1, forms);
    book.pack.add(shapes, 'vmlDrawing', new TextEncoder().encode(xml));
    return tag('legacyDrawing', { 'r:id': book.pack.relate(path, 'vmlDrawing', shapes) });
  }

  /** Add the pictures above and below the cells of a page. */
  private async pagePictures(path: string): Promise<string> {
    const { ctx, sheet, index } = this;
    const { pack } = ctx.book;
    const part = `xl/drawings/vmlDrawingHF${index + 1}.vml`;
    const shown: Array<{ picture: PagePicture; id: string }> = [];
    for (const picture of sheet.pageSetup?.pictures ?? []) {
      const file = await ctx.pictures.of(picture.image);
      if (file) {
        shown.push({ picture, id: pack.relate(part, 'image', file.bitmap) });
      } else {
        ctx.losses.add('picture', sheet.name);
      }
    }
    if (shown.length === 0) {
      return '';
    }
    pack.add(part, 'vmlDrawing', new TextEncoder().encode(pagePictureShapes(shown, index + 1)));
    return tag('legacyDrawingHF', { 'r:id': pack.relate(path, 'vmlDrawing', part) });
  }

  /** Add the picture behind the cells. */
  private async background(path: string): Promise<string> {
    const { ctx, sheet } = this;
    if (sheet.background === undefined) {
      return '';
    }
    const file = await ctx.pictures.of(sheet.background);
    if (!file) {
      ctx.losses.add('picture', sheet.name);
      return '';
    }
    return tag('picture', { 'r:id': ctx.book.pack.relate(path, 'image', file.bitmap) });
  }

  private async drawing(path: string): Promise<string> {
    const { ctx, sheet } = this;
    const { book, counts } = ctx;
    const objects = sheet.objects.filter(({ control }) => !control);
    if (objects.length === 0) {
      return '';
    }
    const part = `xl/drawings/drawing${counts.drawing + 1}.xml`;
    const parts = new Map<SheetObject, ObjectParts>();
    for (const object of objects) {
      const made = await this.partsOf(object, part);
      if (made) {
        parts.set(object, { ...made, ...this.linkOf(object, part) });
      } else {
        ctx.losses.add(object.kind === 'chart' ? 'chart' : 'picture', sheet.name, object.row, object.col);
      }
    }
    if (parts.size === 0) {
      return '';
    }
    counts.drawing += 1;
    book.pack.add(
      part,
      'drawing',
      drawingXml(objects, this.sizes(), (object) => parts.get(object) ?? null),
    );
    return tag('drawing', { 'r:id': book.pack.relate(path, 'drawing', part) });
  }

  /** The sizes of the worksheet's rows and columns in the file, once its cells are written. */
  private sizes(): SheetSizes {
    const { sheet } = this;
    return {
      colWidth: (col) => (spanAt(sheet.hiddenCols, col) ? 0 : this.out.columnPixels(col, sheet.paper)),
      rowHeight: (row) =>
        this.isHidden(row) ? 0 : (sheet.paper ?? sheet.rowHeights.get(row) ?? DEFAULT_ROW_HEIGHT),
    };
  }

  /** Relate the drawing to where a click on `object` leads. */
  private linkOf({ link, row, col }: SheetObject, drawing: string): Pick<ObjectParts, 'link'> {
    const target = link && linkTarget(link, this.names.sheet);
    if (target === null) this.ctx.losses.add('hyperlink', this.sheet.name, row, col);
    return target ? { link: this.ctx.book.pack.relateLink(drawing, target) } : {};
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
    const picture = object.image === undefined ? null : await ctx.pictures.of(object.image);
    return (
      picture && {
        picture: {
          bitmap: book.pack.relate(drawing, 'image', picture.bitmap),
          ...(picture.svg === undefined ? {} : { svg: book.pack.relate(drawing, 'image', picture.svg) }),
        },
      }
    );
  }
}

/** The names of the columns of `tables`, by the rows and columns of the cells that show them. */
function headerTexts(tables: readonly WrittenTable[]): Map<number, Map<number, string>> {
  const texts = new Map<number, Map<number, string>>();
  for (const { table, names } of tables.filter(({ table: { header } }) => header)) {
    const line = texts.get(table.top) ?? new Map<number, string>();
    names.forEach((name, i) => line.set(table.left + i, name));
    texts.set(table.top, line);
  }
  return texts;
}
