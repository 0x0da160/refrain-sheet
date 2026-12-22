// SPDX-License-Identifier: MIT
/**
 * What an imported worksheet has beside its cells: its view, protection,
 * comments, rules, filter, print area and objects, added once the workbook
 * exists and its formulas are settled.
 */
import { clipPrintArea } from '../../workbook/print-area';
import { RSF_ZOOM_MAX, RSF_ZOOM_MIN } from '../../workbook/rsf-view';
import type { RsfDocument } from '../../workbook/rsf-document';
import { MAX_FILE_IMAGES } from '../../workbook/sheet-images';
import { type SheetObject, validateObject } from '../../workbook/sheet-objects';
import type { Worksheet } from '../../workbook/worksheet';
import { LAST_ROW, readArea, readAreas } from './area';
import { readOperand, StoredCells } from './cell-reader';
import { readChart } from './chart-read';
import { sheetColor } from './color';
import type { ReadComment } from './comments-read';
import type { ReadObject } from './drawing-read';
import { readFilter } from './filter-read';
import type { LossLog } from './losses';
import type { XlsxPackage } from './package';
import { readConditionalFormats, readValidations, type RuleContext, validationNodes } from './rules-read';
import type { SheetBuilder } from './sheet-build';
import type { StyleSheet } from './styles-read';
import type { Book, BookSheet } from './workbook-read';
import { boolAttr, child, childrenOf, numAttr, type XmlNode } from './xml';

/** A worksheet of the new workbook with everything read for it. */
export interface LoadedSheet {
  sheet: Worksheet;
  source: BookSheet;
  builder: SheetBuilder;
  comments: readonly ReadComment[];
  objects: readonly ReadObject[];
}

export interface FeatureContext {
  pack: XlsxPackage;
  book: Book;
  doc: RsfDocument;
  styles: StyleSheet;
  losses: LossLog;
}

/** Rows a rule for blank cells keeps on the worksheet (a form to fill in). */
const MAX_RULE_ROWS = 1000;

/** How many rows and columns comments, objects and rules for blank cells need. */
export function reachOf(sheet: Pick<LoadedSheet, 'builder' | 'comments' | 'objects'>): {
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
  const { colWidth, rowHeight } = sheet.builder.geometry;
  for (const { object } of sheet.objects) {
    let [row, col] = [object.row, object.col];
    for (
      let left = object.dx + object.width - colWidth(col);
      left > 0 && col < 16_383;
      left -= colWidth(col)
    ) {
      col += 1;
    }
    for (
      let left = object.dy + object.height - rowHeight(row);
      left > 0 && row < LAST_ROW;
      left -= rowHeight(row)
    ) {
      row += 1;
    }
    reach(row, col);
  }
  for (const node of validationNodes(sheet.builder.parts)) {
    for (const area of readAreas(node.attrs.sqref ?? child(node, 'sqref')?.text)) {
      if (area.bottom < LAST_ROW && area.right - area.left < 256) {
        reach(Math.min(area.bottom, MAX_RULE_ROWS - 1), area.right);
      } else if (area.right - area.left < 256) {
        reach(area.top, area.right);
      }
    }
  }
  return { rows, cols };
}

/** Add every worksheet's features to `ctx.doc`. */
export function addFeatures(ctx: FeatureContext, sheets: readonly LoadedSheet[]): void {
  const pictures = new Set<string>();
  const cells = new StoredCells(
    ctx.doc,
    new Map(sheets.map(({ sheet, builder }) => [sheet, builder.stored])),
  );
  for (const loaded of sheets) {
    const { sheet, builder, source, comments } = loaded;
    const { parts } = builder;
    applyView(sheet, parts.get('sheetViews')?.[0]);
    sheet.tabColor =
      sheetColor(child(parts.get('sheetPr')?.[0], 'tabColor'), ctx.styles.palette) ?? undefined;
    sheet.locked = boolAttr(parts.get('sheetProtection')?.[0]?.attrs.sheet);
    for (const { row, col, text } of comments) {
      if (sheet.contains(row, col)) {
        sheet.setComment(row, col, text);
      }
    }
    const rules: RuleContext = {
      sheet,
      cells,
      scope: source.scope,
      styles: ctx.styles,
      losses: ctx.losses,
    };
    sheet.conditionalFormats = readConditionalFormats(parts, rules);
    sheet.validations = readValidations(parts, rules);
    addFilter(ctx, loaded, cells);
    sheet.printArea = printAreaOf(ctx.book, source, sheet);
    sheet.objects = buildObjects(ctx, loaded, cells, pictures);
    countRest(ctx, loaded, cells);
  }
}

function applyView(sheet: Worksheet, views: XmlNode | undefined): void {
  const view = child(views, 'sheetView');
  if (!view) {
    return;
  }
  if (!boolAttr(view.attrs.showGridLines, true)) {
    sheet.displayLook = { gridlines: false };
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

/** The worksheet's filter, or its first table's; rows it does not account for are reported as hidden. */
function addFilter(ctx: FeatureContext, { sheet, builder, source }: LoadedSheet, cells: StoredCells): void {
  const tables = ctx.pack
    .rels(source.path)
    .filter((rel) => rel.type === 'table' && !rel.external)
    .flatMap((rel) => ctx.pack.xml(rel.target) ?? []);
  const node =
    builder.parts.get('autoFilter')?.[0] ??
    tables.map((table) => child(table, 'autoFilter')).find((filter) => filter !== undefined);
  sheet.filter = readFilter(node, { sheet, cells, hidden: builder.hiddenRowSet, losses: ctx.losses });
  builder.reportHidden(sheet.filter && sheet.filter.columns.length > 0 ? sheet.filter : null);
  for (const table of tables) {
    const area = readArea(table.attrs.ref);
    ctx.losses.add('table', sheet.name, area?.top ?? 0, area?.left ?? 0);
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

function buildObjects(
  ctx: FeatureContext,
  { sheet, source, objects }: LoadedSheet,
  cells: StoredCells,
  /** The ids of the pictures used so far, on every worksheet. */
  pictures: Set<string>,
): SheetObject[] {
  const out: SheetObject[] = [];
  const { losses, doc, pack } = ctx;
  for (const read of objects) {
    const object: SheetObject = { id: `o${out.length + 1}`, ...read.object };
    const { row, col } = object;
    const kind = object.kind === 'image' ? 'picture' : object.kind === 'chart' ? 'chart' : 'shape';
    if (read.picture) {
      object.image = doc.images.add(read.picture);
      pictures.add(object.image);
    }
    if (read.chartPart !== undefined) {
      const chart = readChart(pack.xml(read.chartPart), {
        cells,
        scope: source.scope,
        palette: ctx.styles.palette,
      });
      if (!chart) {
        losses.add('chart', sheet.name, row, col);
        continue;
      }
      object.chart = chart.spec;
      if (!chart.exact) {
        losses.add('chartDetail', sheet.name, row, col);
      }
    }
    const valid = validateObject(object, sheet.rowCount, sheet.columnCount);
    if (valid && (!valid.image || pictures.size <= MAX_FILE_IMAGES)) {
      out.push(valid);
    } else {
      losses.add(kind, sheet.name, row, col);
    }
  }
  return out;
}

/** Count what is only on the file's worksheet: merged cells, links, pivot tables. */
function countRest(ctx: FeatureContext, { sheet, builder, source }: LoadedSheet, cells: StoredCells): void {
  const { losses, pack } = ctx;
  for (const merge of childrenOf(builder.parts.get('mergeCells')?.[0], 'mergeCell')) {
    const area = readArea(merge.attrs.ref);
    if (area && (area.bottom > area.top || area.right > area.left)) {
      losses.add('mergedCells', sheet.name, area.top, area.left);
    }
  }
  for (const link of childrenOf(builder.parts.get('hyperlinks')?.[0], 'hyperlink')) {
    const area = readArea(link.attrs.ref);
    const target = pack.rels(source.path).find((rel) => rel.id === link.attrs.id)?.target;
    const shown = area ? cells.display(sheet, area.top, area.left).trim() : '';
    const same = [target, target?.replace(/^mailto:/i, ''), target?.replace(/\/$/, '')].includes(shown);
    if (area && !same) {
      losses.add('hyperlink', sheet.name, area.top, area.left);
    }
  }
  const pivots = pack.rels(source.path).filter((rel) => rel.type === 'pivottable').length;
  losses.add('pivotTable', sheet.name, -1, -1, pivots);
}
