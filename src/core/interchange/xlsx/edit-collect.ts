// SPDX-License-Identifier: MIT
/**
 * What changed in a workbook since its `.xlsx` file was read or last written:
 * the cells whose input is another one now, and every change the file cannot
 * be given in place, counted by kind.
 *
 * The undo history holds every change since then, so nothing is compared with
 * a copy of the workbook. It only says where to look: a cell counts when what
 * it holds now differs from what it held first, so an edit taken back is none.
 */
import { cellStylesEqual, type CellStyle } from '../../workbook/cell-style';
import { conditionalFormatListsEqual } from '../../workbook/conditional-format';
import { validationListsEqual } from '../../workbook/data-validation';
import { filtersEqual } from '../../workbook/filter';
import type { HistoryEntry, Operation } from '../../workbook/history';
import { printAreasEqual } from '../../workbook/print-area';
import type { RsfDocument } from '../../workbook/rsf-document';
import { objectListsEqual } from '../../workbook/sheet-objects';
import type { Worksheet } from '../../workbook/worksheet';
import type { LossLog, XlsxEditLossKind } from './losses';

/** A worksheet as the file has it. */
export interface BaseSheet {
  readonly id: string;
  readonly name: string;
  /** Its size in the app then. Cells added past it are new; none before it may have moved. */
  readonly rows: number;
  readonly cols: number;
  readonly locked: boolean;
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
 * The cells to write, by worksheet; anything else that changed goes to
 * `losses`. Cells of a worksheet whose rows or columns moved are left out.
 */
export function collectEdits(
  doc: RsfDocument,
  base: readonly BaseSheet[],
  entries: readonly HistoryEntry[],
  losses: LossLog<XlsxEditLossKind>,
): Map<Worksheet, CellMap<string>> {
  const known = new Map(base.map((sheet) => [sheet.id, new SheetBefore(sheet)]));
  let tabs = 0;
  for (const op of entries.flatMap((entry) => entry.ops)) {
    if (op.type === 'sheets') {
      tabs += op.op.action === 'tabColor' || op.op.action === 'organize' ? 1 : 0;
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
  losses.add('sheetTab', null, -1, -1, tabs);
  const edits = new Map<Worksheet, CellMap<string>>();
  for (const sheet of doc.sheets) {
    const before = known.get(sheet.id);
    if (before) {
      const cells = changedCells(sheet, before);
      countRest(sheet, before, cells, losses);
      if (cells.size > 0 && !before.rowsMoved && !before.colsMoved) {
        edits.set(sheet, cells);
      }
    }
  }
  return edits;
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

/** Every cell of `sheet` past the size it had in the file. */
function forEachAdded(sheet: Worksheet, base: BaseSheet, visit: (row: number, col: number) => void): void {
  for (let row = base.cols < sheet.columnCount ? 0 : base.rows; row < sheet.rowCount; row++) {
    for (let col = row < base.rows ? base.cols : 0; col < sheet.columnCount; col++) {
      visit(row, col);
    }
  }
}

/** Count what changed beside the cells' inputs. */
function countRest(
  sheet: Worksheet,
  before: SheetBefore,
  cells: CellMap<string>,
  losses: LossLog<XlsxEditLossKind>,
): void {
  const { name } = sheet;
  const count = (kind: XlsxEditLossKind, changed: boolean, row = -1, col = -1): void =>
    losses.add(kind, name, row, col, changed ? 1 : 0);
  count('rows', before.rowsMoved);
  count('columns', before.colsMoved);
  for (const [row, line] of before.styles) {
    for (const [col, style] of line) {
      const now = sheet.getStyle(row, col);
      // Another text is not made of the same parts, so the looks of the old one's parts end with it.
      const retyped = now?.runs === undefined && cells.get(row)?.has(col) === true;
      count('style', !cellStylesEqual(retyped ? { ...style, runs: undefined } : style, now), row, col);
    }
  }
  for (const [row, line] of before.comments) {
    for (const [col, comment] of line) {
      count('comment', (sheet.getComment(row, col) ?? null) !== comment, row, col);
    }
  }
  forEachAdded(sheet, before.base, (row, col) => {
    count('style', sheet.getStyle(row, col) !== null, row, col);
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
