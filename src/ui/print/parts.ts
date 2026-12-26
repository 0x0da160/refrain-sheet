// SPDX-License-Identifier: MIT
/** What a print takes from the sheets of a file (`./view.ts`): their cells, looks and objects, as they are shown. */
import type { AppState, Tab } from '../../app/state';
import { hiddenLinesOn } from '../../app/state/hidden-lines';
import { sheetLook, shownLook } from '../../app/state/shown-look';
import { resolveGridLook, resolveWrap } from '../../app/state/view-layers';
import { isWorkbook } from '../../core/editor-document';
import { type FormulaValue, literalToValue } from '../../core/formula/value';
import type { BandLevel } from '../../core/grid-look';
import { EXTRA_PADDING } from '../../core/interchange/xlsx/sizes';
import { MAX_PRINT_CELLS, type PrintArea, printArea, type PrintSettings } from '../../core/print-layout';
import type { RsfDocument } from '../../core/rsf/document';
import { drawnByCode } from '../../core/workbook/cell/number-format';
import { type ShownLook, shownText } from '../../core/workbook/conditional/shown';
import { type HiddenSpan, pastHidden, spanAt } from '../../core/workbook/hidden-lines';
import { mergeIndex } from '../../core/workbook/merged-cells';
import type { PageSetup } from '../../core/workbook/page-setup';
import { clipPrintArea } from '../../core/workbook/print-area';
import { printExtent, showsBlank } from '../../core/workbook/print-extent';
import type { Worksheet } from '../../core/workbook/worksheet';
import { el } from '../dom';
import { COL_WIDTH, ROW_HEIGHT } from '../grid/geometry';
import { drawObject } from '../sheet-object-view';
import { CellPrinter } from './cell';
import type { GridPart, PlacedObject } from './pages';

/** A Markdown, JSON, YAML or text sheet: its source. */
export interface TextPart {
  kind: 'markdown' | 'text';
  title: string;
  setup: PageSetup;
  text: string;
}

export type PrintPart = GridPart | TextPart;

/** The sheets "Entire file" prints: those the strip shows, so also a hidden one that is open. */
export const printedSheets = (doc: RsfDocument): Worksheet[] =>
  doc.sheets.filter((sheet) => !sheet.hidden || sheet === doc.activeSheet);

/** The width of a column without one in a sheet that came from an `.xlsx` file, with the padding the app's cells have. */
const TIGHT_COL_WIDTH = 64 + EXTRA_PADDING;

/** A row or column that prints: its number in the sheet, and its place as the sheet is shown. */
interface Line {
  line: number;
  place: number;
}

/**
 * The sheets to print, each cut to what prints of it. `areaHere` is the
 * active sheet's print area (the "Print area" choice, and within "Entire
 * file"); every other sheet prints its own when it has one. The active sheet
 * prints by `settings`, another one by its own setup, or else by `usual`.
 */
export function collectParts(
  state: AppState,
  tab: Tab,
  { scope, page }: PrintSettings,
  areaHere: PrintArea | null,
  usual: PageSetup,
): PrintPart[] {
  const doc = tab.doc;
  const selection = scope === 'selection' ? state.selectedRange(tab) : null;
  if (scope === 'area' && !areaHere) {
    return [];
  }
  const ownArea = scope === 'area' || scope === 'file';
  if (!isWorkbook(doc)) {
    const used = { rows: doc.rowCount, cols: doc.columnCount };
    const area = printArea(used, selection ?? (ownArea ? areaHere : null));
    return area ? [tablePart(tab, area, page)] : [];
  }
  const parts: PrintPart[] = [];
  for (const sheet of scope === 'file' ? printedSheets(doc) : [doc.activeSheet]) {
    const active = sheet === doc.activeSheet;
    const setup = active ? page : (sheet.pageSetup ?? usual);
    if (sheet.kind !== 'grid') {
      const text = sheet.getValue(0, 0);
      if (text.trim() !== '') {
        const kind = sheet.kind === 'markdown' ? 'markdown' : 'text';
        parts.push({ kind, title: sheet.name, setup, text });
      }
      continue;
    }
    const own = !ownArea
      ? null
      : active
        ? areaHere
        : sheet.printArea && clipPrintArea(sheet.printArea, sheet.rowCount, sheet.columnCount);
    const part = sheetPart(state, tab, doc, sheet, setup, { selection: active ? selection : null, own });
    if (part) {
      parts.push(part);
    }
  }
  return parts;
}

/** The table of a CSV file, which has only text. */
function tablePart(tab: Tab, area: PrintArea, setup: PageSetup): GridPart {
  const { doc } = tab;
  const [rows, cols] = [
    withTitles(range(area.top, area.bottom), setup.titleRows, (row) => row),
    withTitles(range(area.left, area.right), setup.titleCols, (col) => col),
  ];
  return {
    kind: 'grid',
    title: tab.name,
    setup,
    isBlank: () => false,
    ...rowsAndCols(rows, cols),
    overhang: 0,
    width: (c) => tab.colWidths[c] || COL_WIDTH,
    isSheet: false,
    value: (r, c) => doc.getDisplayValue(r, c),
    input: (r, c) => doc.getDisplayValue(r, c),
    style: () => null,
    coded: () => null,
    evaluate: (r, c) => literalToValue(doc.getValue(r, c)),
    merges: mergeIndex([]),
    objects: [],
    draw: () => el('div'),
    rowHeights: new Map(),
    usualHeight: 0,
    isTight: false,
    wrap: tab.wrapCells,
    bands: bandsOf(resolveGridLook(doc)),
  };
}

/** What prints of a grid sheet: `selection` of it, its print area `own`, or all that is used; null for nothing. */
function sheetPart(
  state: AppState,
  tab: Tab,
  doc: RsfDocument,
  sheet: Worksheet,
  setup: PageSetup,
  { selection, own }: { selection: PrintArea | null; own: PrintArea | null },
): GridPart | null {
  const active = sheet === doc.activeSheet;
  const hidden = { rows: hiddenLinesOn(sheet, 'row'), cols: hiddenLinesOn(sheet, 'col') };
  const objects = sheet.objects
    .filter((o) => !o.hidden && !o.control?.unprinted)
    .map((o) => ({ o, row: pastHidden(hidden.rows, o.row), col: pastHidden(hidden.cols, o.col) }));
  const isTight = setup.rowHeight !== undefined;
  const width = (c: number): number =>
    sheet.paper ??
    ((active ? tab.colWidths : sheet.view.colWidths)[c] || (isTight ? TIGHT_COL_WIDTH : COL_WIDTH)) -
      (isTight ? EXTRA_PADDING : 0);
  const usualHeight = setup.rowHeight ?? ROW_HEIGHT;
  const height = (r: number): number => sheet.paper ?? sheet.rowHeights.get(r) ?? usualHeight;
  const area = printArea(
    extentWithObjects(printExtent(sheet), objects, sheet, { width, height }),
    selection ?? own,
  );
  if (!area) {
    return null;
  }
  /** The row shown at a place, unless it is hidden. A sort changes the places, a filter hides rows. */
  const rowAt = (place: number): number | null => {
    const row = active ? state.docRow(tab, place) : place;
    return spanAt(hidden.rows, row) || (active && state.isRowHidden(tab, row)) ? null : row;
  };
  // A selection is in shown order; a print area and the used cells are rows of the sheet, printed in shown order.
  const from = selection ? 'selection' : own ? 'area' : 'used';
  const places = active ? shownPlaces(state, tab, area, from) : range(area.top, area.bottom);
  const rows = withTitles(places, setup.titleRows, rowAt);
  const colAt = (col: number): number | null => (spanAt(hidden.cols, col) ? null : col);
  const colsTo = (right: number): PrintedAxis => withTitles(range(area.left, right), setup.titleCols, colAt);
  if (rows.all.length === rows.repeated || colsTo(area.right).all.length === colsTo(area.right).repeated) {
    return null;
  }
  const look = active ? shownLook(state, tab) : sheetLook(doc, sheet);
  // A print of all goes on over columns the sheet does not have where the text of its last ones does.
  const has = (c: number): boolean => c < sheet.columnCount;
  const style: ShownLook = (r, c) => (has(c) ? look(r, c) : null);
  const value = (r: number, c: number): string => (has(c) ? shownText(doc, sheet, r, c) : '');
  const evaluate = (r: number, c: number): FormulaValue =>
    has(c) ? doc.evaluateInSheet(sheet, r, c) : { type: 'empty' };
  const partOf = (right: number): GridPart => ({
    kind: 'grid',
    title: sheet.name,
    setup,
    // As much as a person said is to print does, blank pages too.
    isBlank: from === 'used' ? (r, c) => value(r, c) === '' && !showsBlank(style(r, c)) : () => false,
    ...rowsAndCols(rows, colsTo(right)),
    overhang: right - area.right,
    width,
    isSheet: true,
    paper: sheet.paper,
    rowHeights: sheet.rowHeights,
    usualHeight,
    isTight,
    value,
    input: (r, c) => sheet.getValue(r, c),
    style,
    coded: (r, c) => drawnByCode(evaluate(r, c), style(r, c)?.numberFormat),
    evaluate,
    merges: mergeIndex(sheet.merges),
    objects,
    draw: (o, x, y) => drawObject(doc, o, { x, y, w: o.width, h: o.height }, 1),
    wrap: active ? tab.wrapCells : resolveWrap(doc, sheet).value,
    bands: bandsOf(resolveGridLook(doc, sheet)),
  });
  return partOf(from === 'used' ? textReach(partOf(area.right + MAX_TEXT_REACH), area.right) : area.right);
}

/** The most columns past the last one that a text goes on over. */
const MAX_TEXT_REACH = 64;

/** The last column the texts of `part` are over, at least `right`, as far as there is room for more cells. */
function textReach(part: GridPart, right: number): number {
  const { rows, cols, overhang } = part;
  const cells = new CellPrinter(part);
  const reach = rows.reduce((most, row) => Math.max(most, cols[cells.reach(row)]), right);
  const room = Math.floor(MAX_PRINT_CELLS / rows.length) - (cols.length - overhang);
  return Math.min(reach, right + Math.max(0, room));
}

function bandsOf(look: { bands: boolean; bandLevel: BandLevel }): BandLevel | null {
  return look.bands ? look.bandLevel : null;
}

interface PrintedAxis {
  all: Line[];
  /** How many of the first ones print only because they are repeated. */
  repeated: number;
}

/** The lines at `places` that are shown, after the lines of `titles` that come before all of them. */
function withTitles(
  places: readonly number[],
  titles: HiddenSpan | undefined,
  lineAt: (place: number) => number | null,
): PrintedAxis {
  const shown = (all: readonly number[]): Line[] =>
    all.flatMap((place) => {
      const line = lineAt(place);
      return line === null ? [] : [{ line, place }];
    });
  const own = shown(places);
  const before = titles && own.length > 0 ? range(titles.from, Math.min(titles.to, own[0].place - 1)) : [];
  const repeated = shown(before);
  return { all: [...repeated, ...own], repeated: repeated.length };
}

const rowsAndCols = (
  rows: PrintedAxis,
  cols: PrintedAxis,
): Pick<GridPart, 'rows' | 'places' | 'cols' | 'repeated'> => ({
  rows: rows.all.map(({ line }) => line),
  places: rows.all.map(({ place }) => place),
  cols: cols.all.map(({ line }) => line),
  repeated: { rows: rows.repeated, cols: cols.repeated },
});

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
}

/** The cells that print grown to reach what every shown object covers, so a sheet of only objects prints too. */
function extentWithObjects(
  used: { rows: number; cols: number },
  objects: readonly PlacedObject[],
  { rowCount, columnCount }: Worksheet,
  size: { width: (col: number) => number; height: (row: number) => number },
): { rows: number; cols: number } {
  /** The number of lines up to the last one that `length` px from the start of `line` reach. */
  const reach = (line: number, length: number, sizeOf: (line: number) => number, count: number): number => {
    let [at, left] = [line, length];
    while (left > sizeOf(at) && at < count - 1) {
      left -= sizeOf(at);
      at += 1;
    }
    return at + 1;
  };
  return objects.reduce(
    (at, { o, row, col }) => ({
      rows: Math.max(at.rows, reach(row, o.dy + o.height, size.height, rowCount)),
      cols: Math.max(at.cols, reach(col, o.dx + o.width, size.width, columnCount)),
    }),
    used,
  );
}

/**
 * The places of the active sheet's rows in `area`, which is in shown places
 * for a selection and in rows of the sheet otherwise (where rows below the
 * data are left out).
 */
function shownPlaces(
  state: AppState,
  tab: Tab,
  area: PrintArea,
  from: 'selection' | 'area' | 'used',
): number[] {
  if (from === 'selection') {
    return range(area.top, area.bottom);
  }
  const top = from === 'area' ? area.top : 0;
  return range(0, tab.doc.rowCount - 1).filter((place) => {
    const row = state.docRow(tab, place);
    return row >= top && row <= area.bottom;
  });
}
