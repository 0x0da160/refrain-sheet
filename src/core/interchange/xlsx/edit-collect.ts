// SPDX-License-Identifier: MIT
/**
 * What changed in a workbook since its `.xlsx` file was read or last written:
 * where its worksheets, rows and columns are now, the cells whose input or
 * look is another one, what a worksheet has beside them (comments, rules, a
 * filter), how the worksheets are shown, and every change the file cannot be
 * given in place, counted by kind.
 *
 * The undo history holds every change of the cells since then, so they are not
 * compared with a copy of the workbook. It only says where to look: a cell
 * counts when what it holds now differs from what it held first, so an edit
 * taken back is none. Cells are kept by their place in the file until then,
 * and what they held is what the changes of places made of it since.
 */
import { isFormula } from '../../formula';
import type { PrintArea } from '../../print-layout';
import { cellStylesEqual, type CellStyle } from '../../workbook/cell/style';
import { sameRules } from '../../workbook/rules/area';
import { filtersEqual } from '../../workbook/filter';
import type { CommentChange } from './patch/comments';
import type { HistoryEntry, Operation } from '../../workbook/history';
import type { HiddenSpans } from '../../workbook/hidden-lines';
import { type LineGroups, NO_GROUPS } from '../../workbook/line-groups';
import { mergeIndex, mergesEqual } from '../../workbook/merged-cells';
import { type PageSetup, pageSetupsEqual } from '../../workbook/page-setup';
import { printAreasEqual } from '../../workbook/print-area';
import type { RowHeights } from '../../workbook/row-heights';
import type { RsfDocument } from '../../rsf/document';
import type { SheetOrganization } from '../../workbook/sheet/folders';
import {
  isLineKind,
  objectListsEqual,
  type SheetObject,
  type SheetObjectKind,
  wholePixels,
} from '../../workbook/sheet/objects';
import type { SheetTables } from '../../workbook/sheet/tables';
import type { FreezePanes, Worksheet } from '../../workbook/worksheet';
import { type Axis, AxisMap, type AxisStep, pointAfter, type SheetSteps } from './axis-steps';
import {
  type AxisOperation,
  formatsNow,
  inputNow,
  isAxisOperation,
  mergesNow,
  moveStep,
  objectsNow,
  type PlaceChange,
  pageSetupNow,
  printAreaNow,
  sparklinesNow,
  validationsNow,
  tablesNow,
} from './history-places';
import type { ObjectPlaces } from './patch/drawing';
import type { FeatureEdit } from './patch/features';
import { type HiddenChange, hiddenChange } from './hidden-change';
import type { LossLog, XlsxEditLossKind } from './losses';
import { type Outline, outlineChange } from './outline';
import { hasTableNews, refilters, type TablesEdit, tablesEdit } from './table-changes';

/** How the app shows a worksheet, as far as the file has a place for it. None of it is in the undo history. */
export interface SheetShown {
  /** The width of each column, px; a missing one or 0 is the usual one. */
  readonly colWidths: readonly number[];
  readonly rowHeights: RowHeights;
  readonly freeze: FreezePanes | null;
  readonly gridlines: boolean;
  /** Cells with a 0 show it; left out: they do. */
  readonly zeros?: boolean;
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
  /** Its size in the app then. Cells added past it are new. */
  readonly rows: number;
  readonly cols: number;
  readonly locked: boolean;
  /** The picture behind its cells. */
  readonly background: string | undefined;
  /** How the app showed it then. */
  readonly shown: SheetShown;
  /** What was hidden: its rows, its columns, and the worksheet itself. */
  readonly hiddenRows: HiddenSpans;
  readonly hiddenCols: HiddenSpans;
  readonly hidden: boolean;
  readonly rowGroups: LineGroups;
  readonly colGroups: LineGroups;
  /** Where its objects are in its drawing. */
  readonly places: ObjectPlaces;
}

/** What the file has of a worksheet it does not have yet. */
const nothing = ({ id, name }: Worksheet): BaseSheet => ({
  id,
  name,
  rows: 0,
  cols: 0,
  locked: false,
  background: undefined,
  shown: {
    colWidths: [],
    rowHeights: new Map(),
    freeze: null,
    gridlines: true,
    tabColor: undefined,
    wrap: false,
  },
  hiddenRows: [],
  hiddenCols: [],
  hidden: false,
  rowGroups: NO_GROUPS,
  colGroups: NO_GROUPS,
  places: new Map(),
});

/** How a worksheet is shown now, where that is not as before. */
export interface ShownChange {
  tabColor?: string | null;
  freeze?: FreezePanes | null;
  gridlines?: boolean;
  zeros?: boolean;
  zoom?: number;
  /** Column widths and row heights in px; null is the usual one. */
  widths: Map<number, number | null>;
  heights: Map<number, number | null>;
  /** The rows and columns to hide and to show, null for none. */
  hiddenRows: HiddenChange | null;
  hiddenCols: HiddenChange | null;
  /** The groups of rows and those of columns, null for the ones that stay. */
  outline?: { rows: Outline | null; cols: Outline | null };
}

export interface StyleEdit {
  before: CellStyle | null;
  after: CellStyle | null;
  /** The file does not have the cell, or has it for one row alone, so where its text goes has to be said. */
  added?: true;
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
  /** What it has beside its cells, null when nothing of that changed. */
  readonly features: FeatureEdit | null;
}

/** An edit of cells alone. */
export const cellsEdit = (cells: CellMap<string>): SheetEdit => ({
  cells,
  styles: new Map(),
  now: null,
  shown: null,
  features: null,
});

/** A worksheet of the workbook that the file is to have. */
interface PlacedSheet {
  readonly sheet: Worksheet;
  /** Its place among the worksheets of the file, or null when it is new. */
  readonly from: number | null;
  /** Where its rows and columns went. */
  readonly steps: SheetSteps;
  /** What became of its tables. */
  readonly tables: TablesEdit;
}

/** What is to be done to the file. */
export interface Collected {
  /** The worksheets it is to have, in order. */
  readonly sheets: readonly PlacedSheet[];
  readonly edits: Map<Worksheet, SheetEdit>;
  /** Every change of places since. */
  readonly places: readonly PlaceChange[];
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

/** What something was before its first change, and how many changes of places there had been by then. */
interface First<T> {
  value: T;
  since: number;
}

type Ranged = Extract<
  Operation,
  {
    type:
      | 'filter'
      | 'validations'
      | 'conditionalFormats'
      | 'sparklines'
      | 'objects'
      | 'printArea'
      | 'pageSetup'
      | 'merges'
      | 'tables';
  }
>;
/** What `op` changed was before it, or nothing when it changed nothing. */
const firstOf = <T>({ before, after }: { before: T; after: T }, since: number): First<T> | undefined =>
  before === after ? undefined : { value: before, since };

type RangedOf<K extends Ranged['type']> = First<Extract<Ranged, { type: K }>['before']>;

/** The kinds that are looks of one element, told by one of them: a shape made round, a line with a head. */
const elementOf = (kind: SheetObjectKind): SheetObjectKind =>
  isLineKind(kind) ? 'line' : kind === 'ellipse' ? 'rect' : kind;

/** What a worksheet held before its first change, for everything a change was made to. */
class SheetBefore {
  /** By the cells' places in the file. */
  readonly cells: CellMap<First<string>> = new Map();
  readonly styles: CellMap<CellStyle | null> = new Map();
  readonly comments: CellMap<string | null> = new Map();
  readonly steps: { rows: AxisStep[]; cols: AxisStep[] } = { rows: [], cols: [] };
  private readonly rowMap = new AxisMap();
  readonly colMap = new AxisMap();
  filter?: RangedOf<'filter'>;
  validations?: RangedOf<'validations'>;
  conditionalFormats?: RangedOf<'conditionalFormats'>;
  sparklines?: RangedOf<'sparklines'>;
  objects?: RangedOf<'objects'>;
  /** The ids of objects that were gone or something else at some time, which may be given to new ones. */
  readonly goneObjects = new Set<string>();
  printArea?: RangedOf<'printArea'>;
  pageSetup?: RangedOf<'pageSetup'>;
  merges?: RangedOf<'merges'>;
  tables?: RangedOf<'tables'>;
  /** Whether any link may be another one than in the file; the file's own are compared when it is written. */
  links = false;
  /** Its size at the time of the entry looked at. */
  private readonly size: { rows: number; cols: number };

  constructor(
    readonly base: BaseSheet,
    isNew = false,
  ) {
    this.size = { rows: base.rows, cols: base.cols };
    if (isNew) {
      const none = { value: [], since: 0 };
      Object.assign(this, {
        filter: { value: null, since: 0 },
        validations: none,
        conditionalFormats: none,
        sparklines: none,
        objects: none,
        printArea: { value: null, since: 0 },
        pageSetup: { value: null, since: 0 },
        merges: none,
        tables: none,
        links: true,
      });
    }
  }

  /**
   * Follow the size of the worksheet through `op`, and return the step it
   * makes: rows or columns added behind the last one move nothing.
   */
  follow({ type: axis, action: kind, index: at, count }: AxisOperation): AxisStep | null {
    const moves = at < this.size[axis];
    this.size[axis] += kind === 'insert' ? count : -count;
    return moves ? { kind, at, count } : null;
  }

  lengthOf(axis: Axis): number {
    return this.size[axis];
  }

  take(axis: Axis, step: AxisStep): void {
    this.steps[axis].push(step);
    (axis === 'rows' ? this.rowMap : this.colMap).apply(step);
  }

  /**
   * Note what `op` changes, unless it is known. `placed` tells that it is a
   * part of a change of places, and `deletes` that this one deletes cells.
   */
  note(op: Exclude<Operation, { type: 'sheets' }>, since: number, placed: boolean, deletes: boolean): void {
    switch (op.type) {
      case 'cells': {
        // The formulas a change of places rewrites are the same ones as before.
        const own = placed
          ? op.changes.filter(({ before, after }) => !isFormula(before ?? '') || !isFormula(after ?? ''))
          : op.changes;
        this.noteCells(this.cells, own, (before) => ({ value: before ?? '', since }));
        break;
      }
      case 'styles':
        this.noteCells(this.styles, op.changes, (before) => before);
        break;
      case 'comments':
        this.noteCells(this.comments, op.changes, (before) => before);
        break;
      case 'filter':
        this.noteFilter(op, since, placed, deletes);
        break;
      case 'validations':
        this.validations ??= firstOf(op, since);
        break;
      case 'conditionalFormats':
        this.conditionalFormats ??= firstOf(op, since);
        break;
      case 'sparklines':
        this.sparklines ??= firstOf(op, since);
        break;
      case 'objects':
        this.objects ??= firstOf(op, since);
        if (op.before !== op.after) {
          const left = new Map(op.after.map(({ id, kind }) => [id, elementOf(kind)]));
          op.before
            .filter(({ id, kind }) => left.get(id) !== elementOf(kind))
            .forEach(({ id }) => this.goneObjects.add(id));
        }
        break;
      case 'printArea':
        this.printArea ??= firstOf(op, since);
        break;
      case 'pageSetup':
        this.pageSetup ??= firstOf(op, since);
        break;
      case 'merges':
        this.merges ??= firstOf(op, since);
        break;
      case 'tables':
        this.tables ??= firstOf(op, since);
        break;
      case 'links':
        this.links ||= op.before !== op.after;
        break;
      default: // how the worksheet is shown, and what a file never held
    }
  }

  /**
   * A filter that went along with its rows or columns is the same one, and so
   * is the file's, which goes with the row its buttons are in. The app also
   * drops one when rows or columns move, which the file keeps: that shows
   * where it hides rows.
   */
  private noteFilter(
    { before, after }: Extract<Operation, { type: 'filter' }>,
    since: number,
    placed: boolean,
    deletes: boolean,
  ): void {
    this.filter ??= { value: before, since };
    const same = after !== null || deletes || before?.columns.length === 0;
    if (placed && same && filtersEqual(this.filter.value, before)) {
      this.filter = { value: after, since };
    }
  }

  private noteCells<B, T>(
    into: CellMap<T>,
    changes: ReadonlyArray<{ row: number; col: number; before: B }>,
    valueOf: (before: B) => T,
  ): void {
    const { rows, cols } = this.base;
    for (const { row, col, before } of changes) {
      const [r, c] = [this.rowMap.at(row), this.colMap.at(col)];
      // Whatever is in a new row or column is new.
      if (r >= 0 && r < rows && c >= 0 && c < cols && !into.get(r)?.has(c)) {
        setCell(into, r, c, valueOf(before));
      }
    }
  }

  /** Visit the cells of `cells` that are left, where they are now. */
  forEachNow<T>(cells: CellMap<T>, visit: (row: number, col: number, value: T) => void): void {
    const cols = new Map<number, number | null>();
    for (const [r, line] of cells) {
      const row = pointAfter(this.steps.rows, r, 'rows');
      for (const [c, value] of row === null ? [] : line) {
        const col = cols.get(c) ?? pointAfter(this.steps.cols, c, 'cols');
        cols.set(c, col);
        if (col !== null) visit(row!, col, value);
      }
    }
  }

  /** Visit every cell of `sheet` that the file does not have. */
  forEachAdded(sheet: Worksheet, visit: (row: number, col: number) => void): void {
    const { base, rowMap, colMap } = this;
    const isNew = (at: number, size: number): boolean => at < 0 || at >= size;
    const all = Array.from({ length: sheet.columnCount }, (_, col) => col);
    const added = all.filter((col) => isNew(colMap.at(col), base.cols));
    const still = this.steps.rows.length === 0;
    for (let row = added.length > 0 || !still ? 0 : base.rows; row < sheet.rowCount; row++) {
      for (const col of isNew(rowMap.at(row), base.rows) ? all : added) {
        visit(row, col);
      }
    }
  }
}

/**
 * What to write into the file whose worksheets are `base`; anything else that
 * changed goes to `losses`. `shown` has an entry for each worksheet of `doc`.
 */
export function collectEdits(
  doc: RsfDocument,
  base: readonly BaseSheet[],
  entries: readonly HistoryEntry[],
  shown: readonly SheetShown[],
  losses: LossLog<XlsxEditLossKind>,
): Collected {
  const known = new Map(base.map((sheet) => [sheet.id, new SheetBefore(sheet)]));
  const places = followHistory(known, entries, losses);
  const sheets: PlacedSheet[] = [];
  const edits = new Map<Worksheet, SheetEdit>();
  for (const [i, sheet] of doc.sheets.entries()) {
    if (sheet.kind !== 'grid') {
      losses.add('textSheet', sheet.name);
      continue;
    }
    const before = known.get(sheet.id) ?? new SheetBefore(nothing(sheet), true);
    const from = base.indexOf(before.base);
    const cells = changedCells(sheet, before, places);
    const tables = tablesEdit(tablesBefore(sheet, before, places), sheet.tables, (row, col) =>
      Boolean(cells.get(row)?.has(col)),
    );
    sheets.push({ sheet, from: from < 0 ? null : from, steps: before.steps, tables });
    const styles = changedStyles(sheet, before, cells);
    const change = shownChange(sheet, before, shown[i]);
    placeInMerged(sheet, before, places, styles);
    const features = changedFeatures(sheet, before, places, tables);
    if (cells.size > 0 || styles.size > 0 || change || features) {
      edits.set(sheet, { cells, styles, now: shown[i], shown: change, features });
    }
  }
  return { sheets, edits, places };
}

/** Note what each entry changed, and return the changes of places among them. */
function followHistory(
  known: ReadonlyMap<string, SheetBefore>,
  entries: readonly HistoryEntry[],
  losses: LossLog<XlsxEditLossKind>,
): PlaceChange[] {
  const places: PlaceChange[] = [];
  const names = new Map([...known].map(([id, { base }]) => [id, base.name]));
  for (const entry of entries) {
    const steps = stepsOf(entry, known);
    const isMove = moveStep(entry) !== null;
    const deletes = !isMove && entry.ops.some((op) => isAxisOperation(op) && op.action === 'delete');
    const since = places.length;
    // Undoing a change of places gives formulas back that the change alone may not lead to.
    const placed = !entry.undone && (steps.size > 0 || entry.ops.some(({ type }) => type === 'sheets'));
    for (const op of entry.ops) {
      if (op.type === 'sheets') {
        const change = op.op;
        if (change.action === 'organize') {
          // One that only puts worksheets in another order has it written like any other.
          if (!foldersEqual(change.before, change.after)) losses.add('folder');
        } else if (change.action === 'rename') {
          const { sheetId, before, after } = change;
          places.push({ kind: 'rename', sheetId, before, after });
          names.set(sheetId, after);
        } else if (change.action === 'remove') {
          const { id, name } = change.sheet;
          places.push({ kind: 'remove', sheetId: id, sheet: names.get(id) ?? name });
        }
        continue;
      }
      const sheetId = 'sheetId' in op ? op.sheetId : undefined;
      const sheet = sheetId === undefined ? undefined : known.get(sheetId);
      if (!sheet || sheetId === undefined) {
        continue;
      }
      if (isAxisOperation(op)) {
        const step = steps.get(op);
        if (step) {
          sheet.take(op.type, step);
          const length = sheet.lengthOf(op.type);
          places.push({ kind: 'axis', sheetId, sheet: names.get(sheetId)!, axis: op.type, step, length });
        }
      } else if (!isMove || op.type === 'filter' || (entry.undone && !isLook(op))) {
        // A move carries the looks, comments and rules along on its own.
        sheet.note(op, since, placed, deletes);
      }
    }
  }
  return places;
}

const isLook = ({ type }: Operation): boolean => type === 'styles' || type === 'comments';

/** Whether the folders are the same, with the same worksheets in them. */
const foldersEqual = (a: SheetOrganization, b: SheetOrganization): boolean =>
  JSON.stringify(a.folders) === JSON.stringify(b.folders) &&
  Object.keys(b.folderOf).every((id) => a.folderOf[id] === b.folderOf[id]);

/** The step each operation of `entry` makes: the first of a move makes all of it. */
function stepsOf(
  entry: HistoryEntry,
  known: ReadonlyMap<string, SheetBefore>,
): ReadonlyMap<Operation, AxisStep> {
  const steps = new Map<Operation, AxisStep>();
  const move = moveStep(entry);
  for (const op of entry.ops.filter(isAxisOperation)) {
    const step = op.sheetId === undefined ? null : (known.get(op.sheetId)?.follow(op) ?? null);
    if (step && !(move && steps.size > 0)) {
      steps.set(op, move ?? step);
    }
  }
  return steps;
}

/** The groups of rows and those of columns that are not as the file has them. */
function groupChange(
  sheet: Worksheet,
  base: SheetBefore['base'],
  steps: SheetBefore['steps'],
): Pick<ShownChange, 'outline'> {
  const rows = outlineChange({ groups: base.rowGroups, spans: base.hiddenRows }, steps.rows, {
    ...{ groups: sheet.rowGroups, spans: sheet.hiddenRows, size: sheet.rowCount },
  });
  const cols = outlineChange({ groups: base.colGroups, spans: base.hiddenCols }, steps.cols, {
    ...{ groups: sheet.colGroups, spans: sheet.hiddenCols, size: sheet.columnCount },
  });
  return rows || cols ? { outline: { rows, cols } } : {};
}

/** What is another way in `now`, or null. */
function shownChange(
  sheet: Worksheet,
  { base, steps, colMap }: SheetBefore,
  now: SheetShown,
): ShownChange | null {
  const before = base.shown;
  const out: ShownChange = {
    widths: new Map(),
    heights: new Map(),
    hiddenRows: hiddenChange({ spans: base.hiddenRows, size: base.rows }, steps.rows, {
      spans: sheet.hiddenRows,
      size: sheet.rowCount,
    }),
    hiddenCols: hiddenChange({ spans: base.hiddenCols, size: base.cols }, steps.cols, {
      spans: sheet.hiddenCols,
      size: sheet.columnCount,
    }),
    ...groupChange(sheet, base, steps),
  };
  const columns = Math.max(before.colWidths.length, now.colWidths.length);
  for (let col = 0; col < columns; col++) {
    const width = now.colWidths[col] || null;
    if (width !== (before.colWidths[colMap.at(col)] || null)) out.widths.set(col, width);
  }
  if (now.rowHeights !== before.rowHeights) {
    const heights = new Map(
      [...before.rowHeights].map(([row, height]) => [pointAfter(steps.rows, row, 'rows'), height]),
    );
    heights.delete(null);
    for (const row of new Set([...heights.keys(), ...now.rowHeights.keys()])) {
      const height = now.rowHeights.get(row!) ?? null;
      if (height !== (heights.get(row) ?? null)) out.heights.set(row!, height);
    }
  }
  if (now.freeze?.rows !== before.freeze?.rows || now.freeze?.cols !== before.freeze?.cols) {
    out.freeze = now.freeze;
  }
  if (now.gridlines !== before.gridlines) out.gridlines = now.gridlines;
  if ((now.zeros ?? true) !== (before.zeros ?? true)) out.zeros = now.zeros ?? true;
  if (now.tabColor !== before.tabColor) out.tabColor = now.tabColor ?? null;
  if (now.zoom !== undefined && now.zoom !== before.zoom) out.zoom = now.zoom;
  const { widths, heights, hiddenRows, hiddenCols, ...rest } = out;
  const isSame = widths.size === 0 && heights.size === 0 && !hiddenRows && !hiddenCols;
  return isSame && Object.keys(rest).length === 0 ? null : out;
}

/** The cells of `sheet` whose input is not what it was, each with its input now. */
function changedCells(
  sheet: Worksheet,
  before: SheetBefore,
  places: readonly PlaceChange[],
): CellMap<string> {
  const out: CellMap<string> = new Map();
  before.forEachNow(before.cells, (row, col, { value, since }) => {
    const now = sheet.getValue(row, col);
    if (now !== inputNow(value, sheet.id, places.slice(since))) {
      setCell(out, row, col, now);
    }
  });
  before.forEachAdded(sheet, (row, col) => {
    const input = sheet.getValue(row, col);
    if (input !== '') {
      setCell(out, row, col, input);
    }
  });
  return out;
}

/** The cells of `sheet` that do not look as they did. */
function changedStyles(sheet: Worksheet, before: SheetBefore, cells: CellMap<string>): CellMap<StyleEdit> {
  const out: CellMap<StyleEdit> = new Map();
  before.forEachNow(before.styles, (row, col, style) => {
    const after = sheet.getStyle(row, col);
    // Another text is not made of the same parts, so the looks of the old one's parts end with it.
    const retyped = after?.runs === undefined && cells.get(row)?.has(col) === true;
    const known = retyped && style?.runs ? { ...style, runs: undefined } : style;
    if (!cellStylesEqual(known, after)) {
      setCell(out, row, col, { before: known, after });
    }
  });
  before.forEachAdded(sheet, (row, col) => {
    const after = sheet.getStyle(row, col);
    if (after !== null) {
      // A date typed there brings its number format, and stands in its row as other typed cells do.
      const isOnlyFormat = after.numberFormat !== undefined && Object.keys(after).length === 1;
      setCell(out, row, col, { before: null, after, ...(isOnlyFormat ? {} : { added: true }) });
    }
  });
  return out;
}

/**
 * Have the text of cells merged over several rows since the file was read
 * placed as the app shows it: in any other application it would go to the
 * bottom, which an ordinary row does not show.
 */
function placeInMerged(
  sheet: Worksheet,
  { merges }: SheetBefore,
  places: readonly PlaceChange[],
  styles: CellMap<StyleEdit>,
): void {
  if (!merges) {
    return;
  }
  const known = mergeIndex(mergesNow(merges.value, sheet.id, places.slice(merges.since)));
  for (const block of sheet.merges) {
    const { top, left, bottom } = block;
    const after = sheet.getStyle(top, left);
    if (bottom > top && after?.verticalAlign === undefined && !known.exactly(block)) {
      const { before } = styles.get(top)?.get(left) ?? { before: after };
      setCell(styles, top, left, { before, after, added: true });
    }
  }
}

/** The tables the file has, as they are now by the changes of places alone. */
const tablesBefore = (
  sheet: Worksheet,
  { tables }: SheetBefore,
  places: readonly PlaceChange[],
): SheetTables => (tables ? tablesNow(tables.value, sheet.id, places.slice(tables.since)) : sheet.tables);

/** What `sheet` has beside its cells that is not what the file has, or null. */
function changedFeatures(
  sheet: Worksheet,
  before: SheetBefore,
  places: readonly PlaceChange[],
  tables: TablesEdit,
): FeatureEdit | null {
  const { id } = sheet;
  const edit: FeatureEdit = {};
  const comments = changedComments(sheet, before);
  if (comments.length > 0) {
    edit.comments = comments;
  }
  if (hasTableNews(tables)) {
    edit.tables = tables;
  }
  const isRefiltered = before.filter && !filtersEqual(before.filter.value, sheet.filter);
  if (isRefiltered || refilters(tables, sheet)) {
    const { value, since } = before.filter ?? { value: sheet.filter, since: 0 };
    const isMoved = places.slice(since).some((change) => change.kind === 'axis' && change.sheetId === id);
    edit.filter = { before: isMoved ? null : value };
  }
  /** What was there first, as the later changes of places leave it, when that is not what is there now. */
  const changed = <T, N>(
    first: First<T> | undefined,
    after: (value: T, sheetId: string, later: readonly PlaceChange[]) => N,
    isSame: (known: N) => boolean,
  ): N | undefined => {
    const known = first && after(first.value, id, places.slice(first.since));
    return known === undefined || isSame(known) ? undefined : known;
  };
  edit.validations = changed(before.validations, validationsNow, (known) =>
    sameRules(known, sheet.validations),
  );
  edit.conditionalFormats = changed(before.conditionalFormats, formatsNow, (known) =>
    sameRules(known, sheet.conditionalFormats),
  );
  if (changed(before.sparklines, sparklinesNow, (known) => sameRules(known, sheet.sparklines))) {
    edit.sparklines = true;
  }
  const isPrinted = (area: PrintArea | null): boolean => printAreasEqual(area, sheet.printArea ?? null);
  if (changed(before.printArea, printAreaNow, isPrinted) !== undefined) {
    edit.printArea = true;
  }
  const isSetUp = (setup: PageSetup | null): boolean => pageSetupsEqual(setup, sheet.pageSetup);
  const setUp = changed(before.pageSetup, pageSetupNow, isSetUp);
  if (setUp !== undefined || sheet.pageSetup?.rowsPerPage) {
    // The rows a page starts with by their number are others when a row was added.
    edit.pageSetup = { before: setUp === undefined ? sheet.pageSetup : setUp };
  }
  if (changed(before.merges, mergesNow, (known) => mergesEqual(known, sheet.merges))) {
    edit.merges = true;
  }
  if (before.links) {
    edit.links = true;
  }
  if (sheet.locked !== before.base.locked) edit.lock = true;
  if (sheet.background !== before.base.background) edit.background = true;
  // Every edit of an object leaves all of them on whole pixels, which is no change to the others.
  const now = sheet.objects.map(wholePixels);
  const objects = changed(before.objects, objectsNow, (known) =>
    objectListsEqual(known.map(wholePixels), now),
  );
  if (objects) {
    const { goneObjects: gone, base } = before;
    const [was, is] = [objects.map(wholePixels), now].map((all) => all.filter(({ control }) => !control));
    if (!objectListsEqual(was, is)) edit.objects = { before: was, now: is, places: base.places, gone };
    edit.controls = changedControls(objects.map(wholePixels), now);
  }
  return Object.values(edit).some((value) => value !== undefined) ? edit : null;
}

/** The controls that are new, gone or something else, but for the locks, which the file does not have. */
function changedControls(
  before: readonly SheetObject[],
  now: readonly SheetObject[],
): SheetObject[] | undefined {
  const texts = (objects: readonly SheetObject[]): Map<string, SheetObject> =>
    new Map(
      objects.flatMap((object) => {
        const own = { ...object, lockEdit: undefined, lockPosition: undefined };
        return object.control ? [[JSON.stringify(own), object]] : [];
      }),
    );
  const [was, is] = [texts(before), texts(now)];
  const changed = [
    ...[...is].filter(([own]) => !was.has(own)),
    ...[...was].filter(([own, { id }]) => !is.has(own) && !now.some((object) => object.id === id)),
  ];
  return changed.length > 0 ? changed.map(([, object]) => object) : undefined;
}

function changedComments(sheet: Worksheet, before: SheetBefore): CommentChange[] {
  const out: CommentChange[] = [];
  const compare = (row: number, col: number, known: string | null): void => {
    const text = sheet.getComment(row, col) ?? null;
    if (text !== known) out.push({ row, col, text });
  };
  before.forEachNow(before.comments, compare);
  before.forEachAdded(sheet, (row, col) => compare(row, col, null));
  return out;
}

/** Cells that hold what the file has only the results of, where they are now and as they would read there. */
export function heldNow(
  held: ReadonlyMap<string, CellMap<string>>,
  { sheets, places }: Collected,
): Map<string, CellMap<string>> {
  const out = new Map<string, CellMap<string>>();
  for (const { sheet, steps } of sheets) {
    const cells: CellMap<string> = new Map();
    for (const [r, line] of held.get(sheet.id) ?? []) {
      const row = pointAfter(steps.rows, r, 'rows');
      for (const [c, input] of row === null ? [] : line) {
        const col = pointAfter(steps.cols, c, 'cols');
        if (col !== null) setCell(cells, row!, col, inputNow(input, sheet.id, places));
      }
    }
    if (cells.size > 0) out.set(sheet.id, cells);
  }
  return out;
}
