// SPDX-License-Identifier: MIT
/**
 * What changed in a workbook since its `.xlsx` file was read or last written:
 * the cells whose input or look is another one now, how the worksheets are
 * shown, and every change the file cannot be given in place, counted by kind.
 *
 * The undo history holds every change of the cells since then, so they are not
 * compared with a copy of the workbook. It only says where to look: a cell
 * counts when what it holds now differs from what it held first, so an edit
 * taken back is none.
 */
import { cellStylesEqual, type CellStyle } from '../../workbook/cell-style';
import { conditionalFormatListsEqual } from '../../workbook/conditional-format';
import { validationListsEqual } from '../../workbook/data-validation';
import { filtersEqual } from '../../workbook/filter';
import type { HistoryEntry, Operation } from '../../workbook/history';
import { printAreasEqual } from '../../workbook/print-area';
import type { RowHeights } from '../../workbook/row-heights';
import type { RsfDocument } from '../../workbook/rsf-document';
import { objectListsEqual } from '../../workbook/sheet-objects';
import type { FreezePanes, Worksheet } from '../../workbook/worksheet';
import type { LossLog, XlsxEditLossKind } from './losses';

/** How the app shows a worksheet, as far as the file has a place for it. None of it is in the undo history. */
export interface SheetShown {
  /** The width of each column, px; a missing one or 0 is the usual one. */
  readonly colWidths: readonly number[];
  readonly rowHeights: RowHeights;
  readonly freeze: FreezePanes | null;
  readonly gridlines: boolean;
  /** `#rrggbb`. */
  readonly tabColor: string | undefined;
  /** Percent, only when the user has set one since the file was opened. */
  readonly zoom?: number;
  /** Long text wraps. */
  readonly wrap: boolean;
}

/** A worksheet as the file has it. */
export interface BaseSheet {
  readonly id: string;
  readonly name: string;
  /** Its size in the app then. Cells added past it are new; none before it may have moved. */
  readonly rows: number;
  readonly cols: number;
  readonly locked: boolean;
  /** How the app showed it then. */
  readonly shown: SheetShown;
}

/** How a worksheet is shown now, where that is not as before. */
export interface ShownChange {
  tabColor?: string | null;
  freeze?: FreezePanes | null;
  gridlines?: boolean;
  zoom?: number;
  /** Column widths and row heights in px; null is the usual one. */
  widths: Map<number, number | null>;
  heights: Map<number, number | null>;
}

export interface StyleEdit {
  before: CellStyle | null;
  after: CellStyle | null;
}

/** What is to be written into one worksheet of the file. */
export interface SheetEdit {
  /** The cells with another input, by the one they have now. */
  readonly cells: CellMap<string>;
  /** The cells that look different. */
  readonly styles: CellMap<StyleEdit>;
  /** How it is shown now, and what of that is new; null when the user changed nothing on it. */
  readonly now: SheetShown | null;
  readonly shown: ShownChange | null;
}

/**
 * Whether `op` adds, removes, renames or moves worksheets, rows or columns the
 * file has. Its other parts name them, so nothing can be written into the
 * file while such a change stands.
 */
export function movesParts(op: Operation, base: readonly BaseSheet[]): boolean {
  if (op.type === 'sheets') {
    return op.op.action !== 'tabColor' && op.op.action !== 'organize';
  }
  if (op.type !== 'rows' && op.type !== 'cols') {
    return false;
  }
  const sheet = base.find(({ id }) => id === op.sheetId);
  return sheet !== undefined && op.index < (op.type === 'rows' ? sheet.rows : sheet.cols);
}

/** Cells by row and column. */
export type CellMap<T> = Map<number, Map<number, T>>;

export function setCell<T>(cells: CellMap<T>, row: number, col: number, value: T): void {
  const line = cells.get(row);
  if (line) {
    line.set(col, value);
  } else {
    cells.set(row, new Map([[col, value]]));
  }
}

/** What a worksheet held before its first change, for everything a change was made to. */
class SheetBefore {
  readonly cells: CellMap<string> = new Map();
  readonly styles: CellMap<CellStyle | null> = new Map();
  readonly comments: CellMap<string | null> = new Map();
  /** Rows or columns moved that the file has. */
  rowsMoved = false;
  colsMoved = false;
  filter?: Extract<Operation, { type: 'filter' }>;
  validations?: Extract<Operation, { type: 'validations' }>;
  conditionalFormats?: Extract<Operation, { type: 'conditionalFormats' }>;
  objects?: Extract<Operation, { type: 'objects' }>;
  printArea?: Extract<Operation, { type: 'printArea' }>;

  constructor(readonly base: BaseSheet) {}

  note(op: Exclude<Operation, { type: 'sheets' }>): void {
    switch (op.type) {
      case 'cells':
        this.noteCells(this.cells, op.changes, (before) => before ?? '');
        break;
      case 'styles':
        this.noteCells(this.styles, op.changes, (before) => before);
        break;
      case 'comments':
        this.noteCells(this.comments, op.changes, (before) => before);
        break;
      case 'rows':
        this.rowsMoved ||= op.index < this.base.rows;
        break;
      case 'cols':
        this.colsMoved ||= op.index < this.base.cols;
        break;
      case 'filter':
        this.filter ??= op;
        break;
      case 'validations':
        this.validations ??= op;
        break;
      case 'conditionalFormats':
        this.conditionalFormats ??= op;
        break;
      case 'objects':
        this.objects ??= op;
        break;
      case 'printArea':
        this.printArea ??= op;
        break;
      default: // how the worksheet is shown, and what a file never held
    }
  }

  private noteCells<B, T>(
    into: CellMap<T>,
    changes: ReadonlyArray<{ row: number; col: number; before: B }>,
    valueOf: (before: B) => T,
  ): void {
    for (const { row, col, before } of changes) {
      // Past the file's cells everything is new, and its place may have changed since.
      if (row < this.base.rows && col < this.base.cols && !into.get(row)?.has(col)) {
        setCell(into, row, col, valueOf(before));
      }
    }
  }
}

/**
 * What to write, by worksheet; anything else that changed goes to `losses`.
 * A worksheet whose rows or columns moved is left out. `shown` has an entry
 * for each worksheet of `doc`.
 */
export function collectEdits(
  doc: RsfDocument,
  base: readonly BaseSheet[],
  entries: readonly HistoryEntry[],
  shown: readonly SheetShown[],
  losses: LossLog<XlsxEditLossKind>,
): Map<Worksheet, SheetEdit> {
  const known = new Map(base.map((sheet) => [sheet.id, new SheetBefore(sheet)]));
  let folders = 0;
  for (const op of entries.flatMap((entry) => entry.ops)) {
    if (op.type === 'sheets') {
      folders += op.op.action === 'organize' ? 1 : 0;
    } else if ('sheetId' in op && op.sheetId !== undefined) {
      known.get(op.sheetId)?.note(op);
    }
  }
  const same =
    doc.sheets.length === base.length &&
    doc.sheets.every((sheet, i) => sheet.id === base[i].id && sheet.name === base[i].name);
  if (!same) {
    losses.add('sheets');
  }
  losses.add('folder', null, -1, -1, folders);
  const edits = new Map<Worksheet, SheetEdit>();
  for (const [i, sheet] of doc.sheets.entries()) {
    const before = known.get(sheet.id);
    if (!before) {
      continue;
    }
    countRest(sheet, before, losses);
    if (!before.rowsMoved && !before.colsMoved) {
      const cells = changedCells(sheet, before);
      const styles = changedStyles(sheet, before, cells);
      const change = shownChange(before.base.shown, shown[i]);
      if (cells.size > 0 || styles.size > 0 || change) {
        edits.set(sheet, { cells, styles, now: shown[i], shown: change });
      }
    }
  }
  return edits;
}

/** What is another way in `now`, or null. */
function shownChange(before: SheetShown, now: SheetShown): ShownChange | null {
  const out: ShownChange = { widths: new Map(), heights: new Map() };
  for (let col = 0; col < Math.max(before.colWidths.length, now.colWidths.length); col++) {
    const width = now.colWidths[col] || null;
    if (width !== (before.colWidths[col] || null)) out.widths.set(col, width);
  }
  if (now.rowHeights !== before.rowHeights) {
    for (const row of new Set([...before.rowHeights.keys(), ...now.rowHeights.keys()])) {
      const height = now.rowHeights.get(row) ?? null;
      if (height !== (before.rowHeights.get(row) ?? null)) out.heights.set(row, height);
    }
  }
  if (now.freeze?.rows !== before.freeze?.rows || now.freeze?.cols !== before.freeze?.cols) {
    out.freeze = now.freeze;
  }
  if (now.gridlines !== before.gridlines) out.gridlines = now.gridlines;
  if (now.tabColor !== before.tabColor) out.tabColor = now.tabColor ?? null;
  if (now.zoom !== undefined && now.zoom !== before.zoom) out.zoom = now.zoom;
  const { widths, heights, ...rest } = out;
  return widths.size > 0 || heights.size > 0 || Object.keys(rest).length > 0 ? out : null;
}

/** The cells of `sheet` whose input is not what it was, each with its input now. */
function changedCells(sheet: Worksheet, { base, cells }: SheetBefore): CellMap<string> {
  const out: CellMap<string> = new Map();
  for (const [row, line] of cells) {
    for (const [col, before] of line) {
      const now = sheet.getValue(row, col);
      if (now !== before) {
        setCell(out, row, col, now);
      }
    }
  }
  forEachAdded(sheet, base, (row, col) => {
    const input = sheet.getValue(row, col);
    if (input !== '') {
      setCell(out, row, col, input);
    }
  });
  return out;
}

/** The cells of `sheet` that do not look as they did. */
function changedStyles(
  sheet: Worksheet,
  { base, styles }: SheetBefore,
  cells: CellMap<string>,
): CellMap<StyleEdit> {
  const out: CellMap<StyleEdit> = new Map();
  for (const [row, line] of styles) {
    for (const [col, style] of line) {
      const after = sheet.getStyle(row, col);
      // Another text is not made of the same parts, so the looks of the old one's parts end with it.
      const retyped = after?.runs === undefined && cells.get(row)?.has(col) === true;
      const before = retyped && style?.runs ? { ...style, runs: undefined } : style;
      if (!cellStylesEqual(before, after)) {
        setCell(out, row, col, { before, after });
      }
    }
  }
  forEachAdded(sheet, base, (row, col) => {
    const after = sheet.getStyle(row, col);
    if (after !== null) {
      setCell(out, row, col, { before: null, after });
    }
  });
  return out;
}

/** Every cell of `sheet` past the size it had in the file. */
function forEachAdded(sheet: Worksheet, base: BaseSheet, visit: (row: number, col: number) => void): void {
  for (let row = base.cols < sheet.columnCount ? 0 : base.rows; row < sheet.rowCount; row++) {
    for (let col = row < base.rows ? base.cols : 0; col < sheet.columnCount; col++) {
      visit(row, col);
    }
  }
}

/** Count what changed that the file is not given. */
function countRest(sheet: Worksheet, before: SheetBefore, losses: LossLog<XlsxEditLossKind>): void {
  const { name } = sheet;
  const count = (kind: XlsxEditLossKind, changed: boolean, row = -1, col = -1): void =>
    losses.add(kind, name, row, col, changed ? 1 : 0);
  count('rows', before.rowsMoved);
  count('columns', before.colsMoved);
  for (const [row, line] of before.comments) {
    for (const [col, comment] of line) {
      count('comment', (sheet.getComment(row, col) ?? null) !== comment, row, col);
    }
  }
  forEachAdded(sheet, before.base, (row, col) => {
    count('comment', (sheet.getComment(row, col) ?? null) !== null, row, col);
  });
  const { filter, validations, conditionalFormats, objects, printArea } = before;
  count('filter', filter !== undefined && !filtersEqual(filter.before, sheet.filter));
  count(
    'validation',
    validations !== undefined && !validationListsEqual(validations.before, sheet.validations),
  );
  count(
    'conditionalFormat',
    conditionalFormats !== undefined &&
      !conditionalFormatListsEqual(conditionalFormats.before, sheet.conditionalFormats),
  );
  count('object', objects !== undefined && !objectListsEqual(objects.before, sheet.objects));
  count('lock', sheet.locked && !before.base.locked);
  count('printArea', printArea !== undefined && !printAreasEqual(printArea.before, sheet.printArea ?? null));
}
