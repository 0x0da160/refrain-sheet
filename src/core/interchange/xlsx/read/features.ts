// SPDX-License-Identifier: MIT
/**
 * What an imported worksheet has beside its cells: its view, protection,
 * comments, rules, sparklines, filter, print area, links and objects, added once the workbook
 * exists and, but for the filter, its formulas are settled.
 */
import { setFilteredRows } from '../../../workbook/filter';
import { mergeIndex, tidyMerges } from '../../../workbook/merged-cells';
import { clipPrintArea } from '../../../workbook/print-area';
import { RSF_ZOOM_MAX, RSF_ZOOM_MIN } from '../../../rsf/view';
import type { RsfDocument } from '../../../rsf/document';
import { MAX_FILE_IMAGES, type SheetImage } from '../../../workbook/sheet/images';
import { tidyLinks } from '../../../workbook/sheet/links';
import { type SheetObject, validateObject } from '../../../workbook/sheet/objects';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, cellCount, clipArea, LAST_ROW, readArea } from '../area';
import { readPageSetup } from '../sheet/page-setup';
import { readOperand, StoredCells } from '../cell-reader';
import { chartFrom1904 } from '../chart/days-1904';
import { readChart } from '../chart/read';
import { sheetColor } from '../color';
import type { ReadComment } from './comments';
import { pictureOf, type ReadObject } from './drawing';
import { readFilter } from './filter';
import { tellLeftOut } from './left-out';
import { readLinks } from './links';
import { withPagePictures } from './page-pictures';
import { MAX_FORM_ROWS, openAreas, openCells } from './open-cells';
import { daysOn } from '../days-1904';
import type { LossLog } from '../losses';
import type { XlsxPackage } from '../package';
import { readConditionalFormats } from '../conditional/read';
import { readSparklines, sparklineAreas } from '../sparkline/read';
import { readValidations, validatedAreas, validationNodes } from './validations';
import { ScanBudget } from '../scan-budget';
import { addTables, type ReadTable } from './sheet-tables';
import { locksCells, type SheetBuilder } from '../sheet/build';
import { MAX_COL_INDEX } from './sheet';
import type { StyleSheet } from './styles';
import type { Book, BookSheet } from './workbook';
import { boolAttr, child, childrenOf, numAttr, type XmlNode } from '../xml';

/** A worksheet of the new workbook with everything read for it. */
export interface LoadedSheet {
  sheet: Worksheet;
  source: BookSheet;
  builder: SheetBuilder;
  comments: readonly ReadComment[];
  objects: readonly ReadObject[];
  tables: readonly ReadTable[];
  /** Where each object the app has is in the drawing, once they are added. */
  places: Map<string, string>;
}

export interface FeatureContext {
  pack: XlsxPackage;
  book: Book;
  doc: RsfDocument;
  styles: StyleSheet;
  losses: LossLog;
  /** The pictures read so far, by their parts. */
  pictures: Map<string, SheetImage | null>;
}

/** How many rows and columns comments, objects, tables, sparklines and rules for blank cells need. */
export function reachOf(sheet: Pick<LoadedSheet, 'builder' | 'comments' | 'objects' | 'tables'>): {
  rows: number;
  cols: number;
} {
  let rows = 0;
  let cols = 0;
  const reach = (row: number, col: number): void => {
    rows = Math.max(rows, row + 1);
    cols = Math.max(cols, col + 1);
  };
  for (const { row, col } of sheet.comments) {
    reach(row, col);
  }
  for (const { object } of sheet.objects) {
    const { cols: across, rows: down } = sheet.builder.geometry;
    const { row, col, dx, dy, width, height } = object;
    reach(
      Math.max(row, down.endingAt(down.start(row) + dy + height)),
      Math.max(col, across.endingAt(across.start(col) + dx + width)),
    );
  }
  const linked = hyperlinksIn(sheet.builder.parts).flatMap(({ attrs }) => readArea(attrs.ref) ?? []);
  const tables = sheet.tables.map(({ area }) => area);
  for (const { top, left, bottom, right } of [...mergedAreas(sheet.builder.parts), ...linked, ...tables]) {
    // A block of whole rows or columns goes as far as the rest does.
    reach(bottom < LAST_ROW ? bottom : top, right < MAX_COL_INDEX ? right : left);
  }
  openAreas(sheet.builder).forEach(({ bottom, right }) => reach(bottom, right));
  sparklineAreas(sheet.builder.parts).forEach(({ bottom, right }) => reach(bottom, right));
  for (const node of validationNodes(sheet.builder.parts)) {
    for (const area of validatedAreas(node)) {
      if (area.bottom < LAST_ROW && area.right - area.left < 256) {
        reach(Math.min(area.bottom, MAX_FORM_ROWS - 1), area.right);
      } else if (area.right - area.left < 256) {
        reach(area.top, area.right);
      }
    }
  }
  return { rows, cols };
}

const hyperlinksIn = (parts: SheetBuilder['parts']): readonly XmlNode[] =>
  (parts.get('hyperlinks') ?? []).flatMap((list) => childrenOf(list, 'hyperlink'));

/** The ranges a worksheet of the file merges. */
const mergedAreas = (parts: SheetBuilder['parts']): Area[] =>
  (parts.get('mergeCells') ?? [])
    .flatMap((list) => childrenOf(list, 'mergeCell'))
    .flatMap((merge) => readArea(merge.attrs.ref) ?? []);

/**
 * Merge the cells the file merges, as far as the worksheet goes. Of ranges
 * that overlap, which the format does not allow, only the first is one.
 */
export function addMerges({ sheet, builder }: Omit<LoadedSheet, 'places'>, losses: LossLog): void {
  const { rowCount, columnCount } = sheet;
  const areas = mergedAreas(builder.parts);
  sheet.merges = tidyMerges(areas, rowCount, columnCount);
  const merges = mergeIndex(sheet.merges);
  for (const area of areas) {
    const shown = clipArea(area, rowCount, columnCount);
    if (shown && cellCount(shown) > 1 && !merges.exactly(shown)) {
      losses.add('mergedCells', sheet.name, area.top, area.left);
    }
  }
}

/** The cells of `sheets` with the results the file stores for them. */
const storedCells = (doc: RsfDocument, sheets: readonly LoadedSheet[]): StoredCells =>
  new StoredCells(doc, new Map(sheets.map(({ sheet, builder }) => [sheet, builder.stored])));

/** Add every worksheet's filter and hidden rows, which formulas can count by. */
export function addFilters(
  doc: RsfDocument,
  losses: LossLog,
  sheets: readonly LoadedSheet[],
  date1904: boolean,
): void {
  const cells = storedCells(doc, sheets);
  const budget = new ScanBudget();
  for (const loaded of sheets) {
    addFilter(losses, loaded, cells, budget, date1904);
  }
  // Reading them may have computed formulas that are still to be settled.
  doc.recalculate();
}

/** Add every worksheet's other features to `ctx.doc`. */
export function addFeatures(ctx: FeatureContext, sheets: readonly LoadedSheet[]): void {
  const pictures = new Map<SheetImage, string>();
  const cells = storedCells(ctx.doc, sheets);
  for (const loaded of sheets) {
    const { sheet, builder, source, comments } = loaded;
    const { parts } = builder;
    applyView(sheet, parts.get('sheetViews')?.[0]);
    sheet.tabColor =
      sheetColor(child(parts.get('sheetPr')?.[0], 'tabColor'), ctx.styles.palette) ?? undefined;
    sheet.hidden = source.hidden;
    sheet.locked = locksCells(parts);
    openCells(sheet, parts);
    for (const { row, col, text } of comments) {
      if (sheet.contains(row, col)) {
        sheet.setComment(row, col, text);
      }
    }
    const rules = { sheet, scope: source.scope, losses: ctx.losses };
    sheet.conditionalFormats = readConditionalFormats(parts, {
      ...{ ...rules, styles: ctx.styles },
      daysIn: ctx.book.date1904 ? daysOn(sheet) : undefined,
    });
    sheet.validations = readValidations(parts, { ...rules, date1904: ctx.book.date1904 });
    sheet.sparklines = readSparklines(parts, { ...rules, palette: ctx.styles.palette });
    addTables(sheet, loaded.tables, ctx.losses);
    sheet.printArea = printAreaOf(ctx.book, source, sheet);
    const titles = ctx.book.builtInName('_xlnm.Print_Titles', source);
    const page = { parts, titles, palette: ctx.styles.palette, isChart: source.isChart };
    const setup = readPageSetup(page, sheet.rowCount, sheet.columnCount);
    sheet.pageSetup = withPagePictures(setup, parts, { ...ctx, path: source.path, sheet: sheet.name });
    sheet.background = source.isChart ? undefined : backgroundOf(ctx, loaded, pictures);
    sheet.objects = buildObjects(ctx, loaded, cells, pictures);
    addLinks(ctx, loaded);
    const pivots = ctx.pack.rels(source.path).filter(({ type }) => type === 'pivottable').length;
    ctx.losses.add('pivotTable', sheet.name, -1, -1, pivots);
    tellLeftOut(ctx.losses, parts, sheet);
  }
}

/** The picture behind the worksheet's cells, put among the workbook's; undefined when it has none the app can show. */
function backgroundOf(
  { pack, doc, pictures }: FeatureContext,
  { source, builder }: LoadedSheet,
  used: Map<SheetImage, string>,
): string | undefined {
  const part = pack.partOf(source.path, builder.parts.get('picture')?.[0]?.attrs.id);
  const picture = part === null ? null : pictureOf(part, { pack, pictures });
  if (!picture || doc.images.size >= MAX_FILE_IMAGES) {
    return undefined;
  }
  const id = used.get(picture) ?? doc.images.add(picture);
  used.set(picture, id);
  return id;
}

function applyView(sheet: Worksheet, views: XmlNode | undefined): void {
  const view = child(views, 'sheetView');
  if (!view) {
    return;
  }
  if (!boolAttr(view.attrs.showGridLines, true)) {
    sheet.displayLook.gridlines = false;
  }
  if (!boolAttr(view.attrs.showZeros, true)) {
    sheet.displayLook.hidesZeros = true;
  }
  const zoom = numAttr(view.attrs.zoomScale);
  if (zoom !== null && zoom !== 100) {
    sheet.displayZoom = Math.max(RSF_ZOOM_MIN, Math.min(RSF_ZOOM_MAX, Math.round(zoom)));
  }
  const pane = child(view, 'pane');
  if (pane && /^frozen/.test(pane.attrs.state ?? '')) {
    // The last row and column always scroll.
    const split = (value: string | undefined, count: number): number =>
      Math.max(0, Math.min(count - 1, Math.round(numAttr(value) ?? 0)));
    const freeze = {
      rows: split(pane.attrs.ySplit, sheet.rowCount),
      cols: split(pane.attrs.xSplit, sheet.columnCount),
    };
    sheet.view.freeze = freeze.rows > 0 || freeze.cols > 0 ? freeze : null;
  }
}

/** The worksheet's filter, or its first table's, and what is hidden: rows it does not account for are so by hand. */
function addFilter(
  losses: LossLog,
  { sheet, builder, tables }: LoadedSheet,
  cells: StoredCells,
  budget: ScanBudget,
  date1904: boolean,
): void {
  const node =
    builder.parts.get('autoFilter')?.[0] ?? tables.find(({ filter }) => filter !== undefined)?.filter;
  const hidden = builder.hiddenRows(sheet);
  const { filter, hides } = readFilter(node, { sheet, cells, hidden, losses, budget, date1904 });
  sheet.filter = filter;
  if (filter) {
    setFilteredRows(filter, new Set(hides));
  }
  builder.hide(sheet, hides);
  // A worksheet of the app has one filter: what the others hide stays hidden, as if by hand.
  for (const { filter: other, area } of tables) {
    if (other !== node && childrenOf(other, 'filterColumn').some(({ children }) => children.length > 0)) {
      losses.add('filter', sheet.name, area.top, area.left);
    }
  }
}

function printAreaOf(book: Book, source: BookSheet, sheet: Worksheet): Worksheet['printArea'] {
  const text = book.builtInName('_xlnm.Print_Area', source);
  // Several areas are separated by commas; the app prints one.
  const first = text === null ? undefined : /^(?:'(?:[^']|'')*'|[^,'])*/.exec(text)?.[0];
  const operand = readOperand(first, source.scope);
  return operand && 'area' in operand && operand.area.sheet === sheet.name
    ? clipPrintArea(operand.area, sheet.rowCount, sheet.columnCount)
    : null;
}

/** Whether the file says that Excel 2007 wrote it, which leaves out what is off in a chart, not what is on. */
function isOfExcel2007(pack: XlsxPackage): boolean {
  const part = pack.partOfType('', 'extended-properties');
  const properties = part === null ? null : pack.xml(part);
  return /^12\./.test(child(properties ?? undefined, 'AppVersion')?.text ?? '');
}

function buildObjects(
  ctx: FeatureContext,
  { sheet, source, objects, places }: LoadedSheet,
  cells: StoredCells,
  /** The pictures used so far, on every worksheet, with their ids. */
  pictures: Map<SheetImage, string>,
): SheetObject[] {
  const out: SheetObject[] = [];
  const { losses, doc, pack } = ctx;
  const isLater = !isOfExcel2007(pack);
  /** The charts by their parts: a file may show one in many places. */
  const charts = new Map<string, ReturnType<typeof readChart>>();
  const chartAt = (part: string): ReturnType<typeof readChart> => {
    const known = charts.get(part);
    if (known !== undefined) {
      return known;
    }
    const chart = readChart(pack.xml(part, ctx.book.date1904 ? chartFrom1904 : undefined), {
      cells,
      scope: source.scope,
      palette: ctx.styles.palette,
      isLater,
    });
    charts.set(part, chart);
    return chart;
  };
  for (const read of objects) {
    const object: SheetObject = { id: `o${out.length + 1}`, ...read.object };
    const { row, col } = object;
    const kind = object.kind === 'image' ? 'picture' : object.kind === 'chart' ? 'chart' : 'shape';
    if (read.picture) {
      object.image = pictures.get(read.picture) ?? doc.images.add(read.picture);
      pictures.set(read.picture, object.image);
    }
    if (read.chartPart !== undefined) {
      const chart = chartAt(read.chartPart);
      if (!chart) {
        losses.add('chart', sheet.name, row, col);
        continue;
      }
      object.chart = chart.spec;
      if (!chart.exact) {
        losses.add('chartDetail', sheet.name, row, col);
      }
    }
    if (read.choices) {
      const text = shownChoices(doc, object, read.choices, source.scope);
      if (text !== '') object.text = text;
    }
    const valid = validateObject(object, sheet.rowCount, sheet.columnCount);
    if (valid && (!valid.image || doc.images.size <= MAX_FILE_IMAGES)) {
      out.push(valid);
      if (read.path !== null) places.set(valid.id, read.path);
    } else {
      losses.add(kind, sheet.name, row, col);
    }
  }
  return out;
}

/** What a list control shows of the cells its choices are in: as many as go in its box, or the one that is chosen. */
function shownChoices(
  doc: RsfDocument,
  { control, height }: SheetObject,
  { range, first }: NonNullable<ReadObject['choices']>,
  scope: BookSheet['scope'],
): string {
  const operand = readOperand(range, scope);
  const area = operand && 'area' in operand ? operand.area : null;
  const sheet = doc.sheetByName(area?.sheet ?? '');
  const isList = control?.type === 'list';
  const from = (area?.top ?? 0) + Math.max(0, isList ? first : first - 1);
  const count = isList ? Math.min(MAX_CHOICES, Math.ceil(height / CHOICE_HEIGHT)) : Math.min(1, first);
  return Array.from({ length: Math.max(0, count) }, (_, i) => from + i)
    .filter((row) => area && sheet && row <= area.bottom && sheet.contains(row, area.left))
    .map((row) => doc.getSheetDisplayValue(sheet!.id, row, area!.left).replace(/\s+/g, ' '))
    .join('\n');
}
/** The height of a line of a list, px, and the most lines read for one. */
const CHOICE_HEIGHT = 14;
const MAX_CHOICES = 100;

/** The worksheet's links, and which of the file's the app does not have. */
function addLinks({ losses, pack }: FeatureContext, { sheet, builder, source }: LoadedSheet): void {
  const elements = hyperlinksIn(builder.parts).map(({ attrs }) => attrs);
  if (elements.length === 0) {
    return;
  }
  const links = readLinks(elements, {
    relationship: (id) => pack.rel(source.path, id),
    ...{ scope: source.scope, rowCount: sheet.rowCount, columnCount: sheet.columnCount },
  });
  sheet.links = tidyLinks(
    links.flatMap(({ link }) => link ?? []),
    sheet.rowCount,
    sheet.columnCount,
  );
  links
    .filter(({ area, link }) => area && !link)
    .forEach(({ area }) => losses.add('hyperlink', sheet.name, area!.top, area!.left));
}
