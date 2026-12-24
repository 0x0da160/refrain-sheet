// SPDX-License-Identifier: MIT
/**
 * File > Print…: lays the chosen sheets out as plain tables in a print-only
 * layer and hands the page to the browser's own print (whose "Save as PDF"
 * makes the PDF). On screen the layer is never shown; while printing, only
 * it is (`src/styles/print.css`). The layer is removed once printing ends.
 *
 * What prints is what the sheet shows: displayed values (formula results,
 * number formats), cell formatting and conditional formatting, column
 * widths, on the active sheet its sort order and filter, and the shapes,
 * pictures and charts over the cells (hidden ones left out), each drawn at
 * its offset from the cell it is anchored to. Rows are as tall as on screen:
 * one line each, text cut at the cell's edge, unless the sheet wraps text,
 * when they grow to fit it. Banded rows print when the sheet shows them, in
 * its band strength (the selected row and column highlights follow the
 * cursor, so they do not print). Everything is text, never HTML. Page size and orientation go to `@page` through a
 * constructed stylesheet (a `<style>` element would be refused by the
 * offline build's CSP); where the browser cannot adopt one, its own print
 * dialog still lets the user pick them.
 */
import { isCsv, isWorkbook } from '../core/editor-document';
import type { AppState, Tab } from '../app/state';
import { resolveGridLook, resolveWrap } from '../app/state/view-layers';
import { hiddenLinesOn } from '../app/state/hidden-lines';
import { sheetLook, shownLook } from '../app/state/shown-look';
import { canHoldPrintArea, printAreaOf, selectionPrintArea, setPrintArea } from '../app/state/print-area';
import { type MergedRange, type MergeIndex, mergeIndex } from '../core/workbook/merged-cells';
import { joinedCells } from '../core/workbook/merged-layout';
import { type HiddenSpans, pastHidden, spanAt } from '../core/workbook/hidden-lines';
import type { CellBlock } from '../core/workbook/range-index';
import type { RsfDocument } from '../core/workbook/rsf-document';
import type { Worksheet } from '../core/workbook/worksheet';
import { clipPrintArea, parsePrintArea, printAreaToText } from '../core/workbook/print-area';
import type { BandLevel } from '../core/grid-look';
import { t } from '../app/i18n';
import { getPrintSettings, setPrintSettings } from '../app/settings';
import { columnLabel } from '../core/formula';
import {
  MAX_PRINT_CELLS,
  PRINT_MARGIN_MM,
  pageBreakRows,
  pageSizeCss,
  printArea,
  printScale,
  type PrintArea,
  type PrintSettings,
} from '../core/print-layout';
import { borderSideValue, type CellStyle, type HorizontalAlign } from '../core/workbook/cell-style';
import { autoAlign, autoAlignText } from '../core/auto-align';
import type { ConditionalFormatStyle } from '../core/workbook/conditional-format';
import type { SheetObject } from '../core/workbook/sheet-objects';
import type { DrawnValue } from '../core/formula/format-draw';
import { drawnByCode, shownTextColor } from '../core/workbook/cell-number-format';
import { runsForText } from '../core/workbook/rich-text';
import { el } from './dom';
import { COL_WIDTH, ROW_HEAD_WIDTH, ROW_HEIGHT } from './grid/geometry';
import { cssBorder, fillerNode } from './grid/cell-paint';
import { openPrintPanel } from './dialogs/print-dialog';
import { PREVIEW_MAX_CELLS, renderPrintPreview } from './print-preview';
import { renderMarkdownDocument } from './markdown-render';
import { paintFont } from './font-choices';
import { richTextNodes } from './rich-text-render';
import { drawObject } from './sheet-object-view';

/** One grid to print: its rows (document rows, in print order) and columns. */
interface GridPart {
  kind: 'grid';
  title: string;
  rows: number[];
  cols: number[];
  widths: number[];
  value: (row: number, col: number) => string;
  input: (row: number, col: number) => string;
  style: (row: number, col: number) => CellStyle | null;
  conditional: (row: number, col: number) => ConditionalFormatStyle | null;
  /** What the cell's number format code makes of its value (`drawnByCode`). */
  coded: (row: number, col: number) => DrawnValue | null;
  /** Where the text sits when the cell sets no alignment (numbers and dates on the right). */
  autoAlign: (row: number, col: number) => HorizontalAlign;
  /** Cells shown as one; those already printed show their value no more where a page goes on with them. */
  merges: MergeIndex;
  printed: Set<MergedRange>;
  /** The shown objects anchored to each cell (`row:col`), bottom to top, with their stacking place. */
  objects: Map<string, Array<{ o: SheetObject; z: number }>>;
  /** Draw an object at its offset from the cell's corner, `right` and `down` pixels further. */
  draw: (o: SheetObject, right: number, down: number) => HTMLElement;
  /** Objects already drawn: a repeated first row draws its objects on the first page only. */
  drawn: Set<string>;
  /** A grid-paper sheet's square (px): every row and column prints one square wide. */
  paper?: number;
  /** Row heights the person set (document row → px). */
  rowHeights: ReadonlyMap<number, number>;
  /** Whether long text wraps onto more lines (as the sheet shows it) or is cut at the cell's edge. */
  wrap: boolean;
  /** The band strength when the sheet shows banded rows. */
  bands: BandLevel | null;
}

/** A Markdown, JSON, YAML or text sheet: its source. */
interface TextPart {
  kind: 'markdown' | 'text';
  title: string;
  text: string;
}

type PrintPart = GridPart | TextPart;

/** Why nothing was printed. */
export type PrintRefusal = 'empty' | 'tooLarge';

/**
 * Lay `tab` out for printing with `settings`: the print layer, one section
 * per sheet, or why nothing would print. `maxCells` bounds the work (the
 * print panel's preview asks for less than a print may hold).
 */
export function buildPrintRoot(
  state: AppState,
  tab: Tab,
  settings: PrintSettings,
  area: PrintArea | null,
  maxCells = MAX_PRINT_CELLS,
): HTMLElement | PrintRefusal {
  const parts = collectParts(state, tab, settings, area);
  const cells = parts.reduce((n, p) => n + (p.kind === 'grid' ? p.rows.length * p.cols.length : 0), 0);
  if (parts.length === 0) {
    return 'empty';
  }
  if (cells > maxCells) {
    return 'tooLarge';
  }
  const root = el('div', { className: 'print-root', attrs: { 'aria-hidden': 'true' } });
  root.classList.toggle('print-gridlines', settings.gridlines);
  const showTitles = parts.length > 1;
  for (const part of parts) {
    const section = el('section', { className: 'print-sheet' });
    if (showTitles) {
      section.append(el('h2', { className: 'print-sheet-title', text: part.title }));
    }
    if (part.kind === 'grid') {
      section.append(...gridTables(part, settings));
    } else if (part.kind === 'markdown') {
      section.append(el('div', { className: 'print-markdown' }, renderMarkdownDocument(part.text, true)));
    } else {
      section.append(el('pre', { className: 'print-text', text: part.text }));
    }
    root.append(section);
  }
  return root;
}

/**
 * Print `tab` with `settings`. Returns why nothing printed, or null once
 * the browser's print has been opened.
 */
export function printTab(
  state: AppState,
  tab: Tab,
  settings: PrintSettings,
  win: Window = window,
  area: PrintArea | null = printAreaOf(tab),
): PrintRefusal | null {
  const root = buildPrintRoot(state, tab, settings, area);
  if (typeof root === 'string') {
    return root;
  }
  const doc = win.document;
  // Only the print layer itself: the print panel's preview pages are print layers too.
  doc.querySelector('body > .print-root')?.remove();
  doc.body.append(root);
  const restorePage = setPageStyle(doc, settings);
  let done = false;
  const cleanup = (): void => {
    if (done) {
      return;
    }
    done = true;
    root.remove();
    restorePage();
    win.removeEventListener('afterprint', cleanup);
  };
  win.addEventListener('afterprint', cleanup);
  try {
    win.print();
  } finally {
    // `print()` returns once the dialog closes in every current browser;
    // `afterprint` covers any that return early.
    if (typeof win.onafterprint === 'undefined') {
      cleanup();
    }
  }
  return null;
}

/** The sheets "Entire file" prints: those the strip shows, so also a hidden one that is open. */
const printedSheets = (doc: RsfDocument): Worksheet[] =>
  doc.sheets.filter((sheet) => !sheet.hidden || sheet === doc.activeSheet);

/**
 * The sheets to print, each cut to what prints of it. `printAreaHere` is
 * the active sheet's print area (the "Print area" choice, and within
 * "Entire file"); every other sheet prints its own when it has one.
 */
function collectParts(
  state: AppState,
  tab: Tab,
  settings: PrintSettings,
  printAreaHere: PrintArea | null,
): PrintPart[] {
  const doc = tab.doc;
  const selection = settings.scope === 'selection' ? state.selectedRange(tab) : null;
  if (settings.scope === 'area' && !printAreaHere) {
    return [];
  }
  const ownArea = settings.scope === 'area' || settings.scope === 'file';
  if (!isWorkbook(doc)) {
    const area = printArea(
      { rows: doc.rowCount, cols: doc.columnCount },
      selection ?? (ownArea ? printAreaHere : null),
    );
    if (!area) {
      return [];
    }
    return [
      {
        kind: 'grid',
        title: tab.name,
        rows: range(area.top, area.bottom),
        cols: range(area.left, area.right),
        widths: tab.colWidths,
        value: (r, c) => doc.getDisplayValue(r, c),
        input: (r, c) => doc.getDisplayValue(r, c),
        style: () => null,
        conditional: () => null,
        coded: () => null,
        autoAlign: (r, c) => autoAlignText(doc.getValue(r, c)),
        merges: mergeIndex([]),
        printed: new Set(),
        objects: new Map(),
        draw: () => el('div'),
        drawn: new Set(),
        rowHeights: new Map(),
        wrap: tab.wrapCells,
        bands: bandsOf(resolveGridLook(doc)),
      },
    ];
  }
  const sheets = settings.scope === 'file' ? printedSheets(doc) : [doc.activeSheet];
  const parts: PrintPart[] = [];
  for (const sheet of sheets) {
    if (sheet.kind !== 'grid') {
      const text = sheet.getValue(0, 0);
      if (text.trim() !== '') {
        parts.push({ kind: sheet.kind === 'markdown' ? 'markdown' : 'text', title: sheet.name, text });
      }
      continue;
    }
    const active = sheet === doc.activeSheet;
    const look = resolveGridLook(doc, sheet);
    const hiddenRows = hiddenLinesOn(sheet, 'row');
    const hiddenCols = hiddenLinesOn(sheet, 'col');
    const shown = sheet.objects
      .filter((o) => !o.hidden)
      .map((o) => ({ o, row: pastHidden(hiddenRows, o.row), col: pastHidden(hiddenCols, o.col) }));
    const own = !ownArea
      ? null
      : active
        ? printAreaHere
        : sheet.printArea && clipPrintArea(sheet.printArea, sheet.rowCount, sheet.columnCount);
    const used = extentWithObjects(extentWithBlocks(sheet), shown);
    const area = printArea(used, active ? (selection ?? own) : own);
    if (!area) {
      continue;
    }
    const rows = without(
      hiddenRows,
      active
        ? shownRows(state, tab, area, selection ? 'selection' : own ? 'area' : 'used')
        : range(area.top, area.bottom),
    );
    const cols = without(hiddenCols, range(area.left, area.right));
    if (rows.length === 0 || cols.length === 0) {
      continue;
    }
    parts.push({
      kind: 'grid',
      title: sheet.name,
      rows,
      cols,
      widths: sheet.paper ? [] : active ? tab.colWidths : sheet.view.colWidths,
      paper: sheet.paper,
      rowHeights: sheet.rowHeights,
      value: (r, c) => doc.getSheetDisplayValue(sheet.id, r, c),
      input: (r, c) => sheet.getValue(r, c),
      style: active ? shownLook(state, tab) : sheetLook(sheet),
      conditional: (r, c) => doc.getConditionalFormatStyleOn(sheet.id, r, c),
      coded: (r, c) => drawnByCode(doc.evaluateInSheet(sheet, r, c), sheet.getStyle(r, c)?.numberFormat),
      autoAlign: (r, c) => autoAlign(doc.evaluateInSheet(sheet, r, c)),
      merges: mergeIndex(sheet.merges),
      printed: new Set(),
      objects: objectsByCell(shown),
      draw: (o, right, down) =>
        drawObject(doc, o, { x: o.dx + right, y: o.dy + down, w: o.width, h: o.height }, 1),
      drawn: new Set(),
      wrap: active ? tab.wrapCells : resolveWrap(doc, sheet).value,
      bands: bandsOf(look),
    });
  }
  return parts;
}

function bandsOf(look: { bands: boolean; bandLevel: BandLevel }): BandLevel | null {
  return look.bands ? look.bandLevel : null;
}

/** The used cells grown to reach every shown object's anchor cell, so a sheet of only objects prints too. */
function extentWithObjects(
  used: { rows: number; cols: number },
  objects: readonly PlacedObject[],
): { rows: number; cols: number } {
  return objects.reduce(
    (at, { row, col }) => ({ rows: Math.max(at.rows, row + 1), cols: Math.max(at.cols, col + 1) }),
    used,
  );
}

/** Rows and columns past the used cells that a block of them makes a print go on for: not those of whole columns. */
const MAX_REACH = 1000;

/** The used cells grown to hold the merged cells and tables that start in them, whose last cells are often blank. */
function extentWithBlocks(sheet: Worksheet): { rows: number; cols: number } {
  const { rows, cols } = sheet.usedExtent();
  const blocks: readonly CellBlock[] = [...sheet.merges, ...sheet.tables.filter(({ look }) => look)];
  return blocks.reduce(
    (at, { top, left, bottom, right }) =>
      top < rows && left < cols && bottom < rows + MAX_REACH && right < cols + MAX_REACH
        ? { rows: Math.max(at.rows, bottom + 1), cols: Math.max(at.cols, right + 1) }
        : at,
    { rows, cols },
  );
}

/** An object and the cell it prints in: past hidden rows and columns, where the sheet draws it too. */
interface PlacedObject {
  o: SheetObject;
  row: number;
  col: number;
}

function objectsByCell(objects: readonly PlacedObject[]): GridPart['objects'] {
  const map: GridPart['objects'] = new Map();
  objects.forEach(({ o, row, col }, i) => {
    const key = `${row}:${col}`;
    map.set(key, [...(map.get(key) ?? []), { o, z: i + 1 }]);
  });
  return map;
}

/**
 * The active sheet's rows as shown: in its sort order, without rows its
 * filter hides. `area` is in display positions for a selection and in
 * document rows otherwise (where rows below the data are left out).
 */
function shownRows(
  state: AppState,
  tab: Tab,
  area: PrintArea,
  from: 'selection' | 'area' | 'used',
): number[] {
  // A selection is in shown order (sorted rows where the sort put them); a
  // print area and the used block are document rows, printed in shown order.
  const rows: number[] = [];
  const isSelection = from === 'selection';
  const [first, last] = isSelection ? [area.top, area.bottom] : [0, tab.doc.rowCount - 1];
  const top = from === 'area' ? area.top : 0;
  for (let slot = first; slot <= last; slot++) {
    const row = state.docRow(tab, slot);
    const inside = isSelection || (row >= top && row <= area.bottom);
    if (inside && !state.isRowHidden(tab, row)) {
      rows.push(row);
    }
  }
  return rows;
}

/** `lines` without the ones a person hid. */
const without = (hidden: HiddenSpans, lines: number[]): number[] =>
  hidden.length === 0 ? lines : lines.filter((line) => !spanAt(hidden, line));

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function columnWidth(part: GridPart, col: number): number {
  const width = part.paper ?? part.widths[col];
  return width && width > 0 ? width : COL_WIDTH;
}

/** One table per page run, each with its own header rows (repeated on every printed page). */
function gridTables(part: GridPart, settings: PrintSettings): HTMLElement[] {
  const widths = part.cols.map((c) => columnWidth(part, c));
  const contentWidth = widths.reduce((a, b) => a + b, 0) + (settings.headings ? ROW_HEAD_WIDTH : 0);
  const zoom = printScale(settings, contentWidth);
  const firstRow = settings.repeatFirstRow ? part.rows[0] : null;
  const bodyRows = settings.repeatFirstRow ? part.rows.slice(1) : part.rows;
  const breaks = pageBreakRows(part.rows.length, settings.rowsPerPage, settings.repeatFirstRow).map(
    (at) => at - (settings.repeatFirstRow ? 1 : 0),
  );
  const runs: number[][] = [];
  let start = 0;
  for (const at of [...breaks, bodyRows.length]) {
    runs.push(bodyRows.slice(start, at));
    start = at;
  }
  return runs.map((rows, i) => {
    const table = el('table', { className: `print-table${part.paper ? ' print-paper' : ''}` });
    table.classList.toggle('print-nowrap', !part.wrap);
    if (part.bands) {
      table.classList.add('print-banded');
      table.dataset.bandLevel = String(part.bands);
    }
    table.style.width = `${contentWidth}px`;
    table.style.zoom = String(zoom);
    if (i > 0) {
      table.classList.add('print-page-break');
    }
    const colgroup = el('colgroup');
    if (settings.headings) {
      colgroup.append(widthCol(ROW_HEAD_WIDTH));
    }
    colgroup.append(...widths.map(widthCol));
    const head = el('thead');
    if (settings.headings) {
      head.append(
        el('tr', { className: 'print-headings' }, [
          el('th'),
          ...part.cols.map((c) => el('th', { text: columnLabel(c) })),
        ]),
      );
    }
    if (firstRow !== null) {
      head.append(...rowElements(part, [firstRow], settings.headings, true));
    }
    // Bands count shown rows from the top of the sheet, as on screen, so they carry on across pages.
    const offset = part.rows.indexOf(rows[0]);
    const body = el('tbody', {}, rowElements(part, rows, settings.headings));
    [...body.children].forEach((tr, k) => tr.classList.toggle('alt', (offset + k) % 2 === 1));
    table.append(colgroup, head, body);
    return table;
  });
}

function widthCol(width: number): HTMLElement {
  const col = el('col');
  col.style.width = `${width}px`;
  return col;
}

/**
 * The rows of one part of a table. Merged cells go no further than it: where
 * a page break or a repeated first row parts them, each piece is a cell with
 * their fill and edges, and the first piece alone, or every `repeated` one,
 * shows the value.
 */
function rowElements(
  part: GridPart,
  rows: readonly number[],
  headings: boolean,
  repeated = false,
): HTMLElement[] {
  const { cols } = part;
  const joined = joinedCells(part.merges, rows, cols);
  const crossed = new Set([...joined.keys()].map((place) => Math.floor(place / cols.length)));
  return rows.map((row, i) => {
    const tr = el('tr', { className: crossed.has(i) ? 'print-joined' : '' });
    const height = part.paper ?? part.rowHeights.get(row);
    if (height) {
      tr.style.height = `${height}px`;
    }
    if (headings) {
      tr.append(el('th', { className: 'print-row-heading', text: String(row + 1) }));
    }
    cols.forEach((col, j) => {
      const cell = joined.get(i * cols.length + j);
      if (!cell) {
        if (cell === undefined) tr.append(cellElement(part, row, col));
        return;
      }
      const { block, rowSpan, colSpan } = cell;
      const td = cellElement(part, block.top, block.left, block, repeated || !part.printed.has(block));
      part.printed.add(block);
      td.setAttribute('rowspan', String(rowSpan));
      td.setAttribute('colspan', String(colSpan));
      if (rowSpan > 1 && !part.wrap && td.style.verticalAlign === '') {
        td.style.verticalAlign = 'middle'; // as on screen; a single line fills any other cell
      }
      if (part.objects.size > 0) {
        placeObjectsOver(part, rows.slice(i, i + rowSpan), cols.slice(j, j + colSpan), td);
      }
      tr.append(td);
    });
    return tr;
  });
}

/** The font, colours and vertical alignment of a cell, `fill` a conditional format's; a `rich` text underlines its own parts. */
function paintLook(
  td: HTMLElement,
  style: ReturnType<GridPart['style']>,
  textColor: string,
  fill: string | undefined,
  rich: boolean,
): void {
  td.classList.toggle('cell-bold', !!style?.bold);
  td.classList.toggle('cell-italic', !!style?.italic);
  td.classList.toggle('cell-underline', !!style?.underline && !rich);
  paintFont(td, style);
  td.style.verticalAlign = style?.verticalAlign ?? '';
  td.style.color = textColor;
  td.style.backgroundColor = fill ?? style?.backgroundColor ?? '';
}

/** The borders of a cell: merged cells take the far ones from their last column and row. */
function paintBorders(td: HTMLElement, part: GridPart, row: number, col: number, block?: MergedRange): void {
  const own = part.style(row, col);
  td.style.borderRight = cssBorder(borderSideValue(part.style(row, block?.right ?? col), 'borderRight'));
  td.style.borderBottom = cssBorder(borderSideValue(part.style(block?.bottom ?? row, col), 'borderBottom'));
  td.style.borderTop = cssBorder(borderSideValue(own, 'borderTop'));
  td.style.borderLeft = cssBorder(borderSideValue(own, 'borderLeft'));
}

/** A cell, or the merged cells `block` from their first one; `shows` its value, or its look alone. */
function cellElement(
  part: GridPart,
  row: number,
  col: number,
  block?: MergedRange,
  shows = true,
): HTMLElement {
  const td = el('td');
  if (!block) {
    placeObjects(part, row, col, td);
  }
  const value = shows ? part.value(row, col) : '';
  const style = part.style(row, col);
  const conditional = part.conditional(row, col);
  const input = style?.runs ? part.input(row, col) : '';
  const runs = style?.runs && input.trim() === value.trim() ? runsForText(style.runs, input) : null;
  const drawn = part.coded(row, col);
  const text = runs
    ? richTextNodes(runs, style, conditional?.textColor)
    : [value !== '' && drawn?.fill ? fillerNode(drawn, drawn.fill) : value];
  // Unwrapped text shows one line, cut at the cell's edge as on screen; the
  // box keeps anchored objects out of that cut.
  td.append(...(part.wrap || value === '' ? text : [el('div', { className: 'print-line' }, text)]));
  const align = style?.horizontalAlign ?? (value === '' ? 'left' : part.autoAlign(row, col));
  td.style.textAlign = align === 'left' ? '' : align;
  paintBorders(td, part, row, col, block);
  if (style || conditional) {
    const color = shownTextColor(conditional, drawn, style);
    paintLook(td, style, color, conditional?.backgroundColor, runs !== null);
  }
  return td;
}

/**
 * The objects anchored to this cell, drawn in it at their offsets (over
 * later cells, in the sheet's stacking order). Objects anchored to a cell
 * that is not printed (outside the selection, or on a row the filter
 * hides) are left out.
 */
function placeObjects(
  part: GridPart,
  row: number,
  col: number,
  td: HTMLElement,
  at: { right: number; down: number } = { right: 0, down: 0 },
): void {
  const here = part.objects.get(`${row}:${col}`)?.filter(({ o }) => !part.drawn.has(o.id));
  if (!here?.length) {
    return;
  }
  td.classList.add('print-object-anchor');
  for (const { o, z } of here) {
    part.drawn.add(o.id);
    const node = part.draw(o, at.right, at.down);
    node.style.zIndex = String(z);
    td.append(node);
  }
}

/** The objects anchored to the cells of `rows` × `cols`, which the merged cell `td` stands for. */
function placeObjectsOver(
  part: GridPart,
  rows: readonly number[],
  cols: readonly number[],
  td: HTMLElement,
): void {
  let down = 0;
  for (const row of rows) {
    let right = 0;
    for (const col of cols) {
      placeObjects(part, row, col, td, { right, down });
      right += columnWidth(part, col);
    }
    down += part.paper ?? part.rowHeights.get(row) ?? ROW_HEIGHT;
  }
}

/** Adopt an `@page` rule for this print; returns how to take it back. */
function setPageStyle(doc: Document, settings: PrintSettings): () => void {
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  if (!view || typeof view.CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in doc)) {
    return () => undefined;
  }
  try {
    const sheet = new view.CSSStyleSheet();
    sheet.replaceSync(`@page { size: ${pageSizeCss(settings)}; margin: ${PRINT_MARGIN_MM}mm; }`);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    return () => {
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  } catch {
    return () => undefined;
  }
}

/**
 * Open the File > Print… panel for the active tab. Each Print remembers the
 * settings in this browser and prints whatever tab is active at that moment.
 * Printing a print area typed in the panel also sets it as the sheet's
 * print area (undoably), unless the file is protected or the sheet locked:
 * then that one print uses it and the sheet keeps its own.
 */
export function openPrint(state: AppState, notify: (text: string) => void): void {
  const opened = state.activeTab;
  const doc = opened?.doc;
  const saved = opened ? printAreaOf(opened) : null;
  const start = saved ?? (opened ? selectionPrintArea(state, opened) : null);
  const settings = getPrintSettings();
  const scope = saved ? 'area' : settings.scope === 'area' ? 'sheet' : settings.scope;
  void openPrintPanel(
    {
      settings: { ...settings, scope },
      canPrintFile: isWorkbook(doc) && printedSheets(doc).length > 1,
      canPrintArea: opened ? canHoldPrintArea(opened) : false,
      area: start ? printAreaToText(start) : '',
      keepsArea: opened ? keepsPrintArea(opened) : false,
      preview: (chosen, areaText, host) => {
        const tab = state.activeTab;
        const root = tab
          ? buildPrintRoot(state, tab, chosen, areaFor(tab, chosen, areaText), PREVIEW_MAX_CELLS)
          : 'empty';
        renderPrintPreview(root, chosen, host);
      },
    },
    (chosen, areaText) => {
      setPrintSettings(chosen);
      const tab = state.activeTab;
      if (tab && chosen.scope === 'area') {
        const typed = parsePrintArea(areaText);
        if (typed && keepsPrintArea(tab)) {
          setPrintArea(state, tab, typed);
        }
      }
      const refusal = tab ? printTab(state, tab, chosen, window, areaFor(tab, chosen, areaText)) : 'empty';
      if (refusal) {
        notify(
          refusal === 'empty'
            ? t('print.empty')
            : t('print.tooLarge', { n: MAX_PRINT_CELLS.toLocaleString() }),
        );
      }
    },
  );
}

/** The print area a print uses: the one typed in the panel for "Print area", else the sheet's own. */
function areaFor(tab: Tab, chosen: PrintSettings, areaText: string): PrintArea | null {
  if (chosen.scope !== 'area') {
    return printAreaOf(tab);
  }
  const area = parsePrintArea(areaText);
  return area && clipPrintArea(area, tab.doc.rowCount, tab.doc.columnCount);
}

/** Whether printing a typed print area may also set it: not on a protected file or a locked sheet. */
function keepsPrintArea(tab: Tab): boolean {
  return isCsv(tab.doc) || (!tab.readOnly && isWorkbook(tab.doc) && !tab.doc.activeSheet.locked);
}
