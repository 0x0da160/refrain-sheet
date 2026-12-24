// SPDX-License-Identifier: MIT
/**
 * What the undo history says of rows, columns and worksheets that changed
 * places, and what the app made of its formulas and rules on the way: with
 * it, what a cell held before is known by what it would hold now if the user
 * had not changed it since.
 */
import {
  adjustFormulaForAxis,
  invalidateSheetRefsInFormula,
  isFormula,
  moveFormulaAxis,
  renameSheetInFormula,
  sheetNameKey,
} from '../../formula';
import type { PrintArea } from '../../print-layout';
import {
  moveValidations,
  type RangedRule,
  shiftValidationsForDelete,
  shiftValidationsForInsert,
} from '../../workbook/data-validation';
import type { HistoryEntry, Operation } from '../../workbook/history';
import {
  type MergedRange,
  moveMerges,
  shiftMergesForDelete,
  shiftMergesForInsert,
} from '../../workbook/merged-cells';
import { movePrintArea, shiftPrintAreaForDelete, shiftPrintAreaForInsert } from '../../workbook/print-area';
import { followCharts } from '../../workbook/chart/follow';
import {
  formatsAfterDelete,
  formatsAfterInsert,
  formatsAfterMove,
  withFormulas,
} from '../../workbook/conditional/places';
import type { CellConditionalFormat } from '../../workbook/conditional/rule';
import {
  moveObjects,
  type SheetObject,
  shiftObjectsForDelete,
  shiftObjectsForInsert,
} from '../../workbook/sheet/objects';
import {
  moveTables,
  type SheetTables,
  shiftTablesForDelete,
  shiftTablesForInsert,
} from '../../workbook/sheet/tables';
import type { Axis, AxisStep } from './axis-steps';

/** One change of places. */
export type PlaceChange =
  | {
      kind: 'axis';
      sheetId: string;
      /** The worksheet's name when it was made. */
      sheet: string;
      axis: Axis;
      step: AxisStep;
      /** How many rows or columns the worksheet had after it. */
      length: number;
    }
  | { kind: 'rename'; sheetId: string; before: string; after: string }
  | { kind: 'remove'; sheetId: string; sheet: string };

/** The history's names for the entries that move rows or columns: as a deletion and an insertion. */
const MOVES: ReadonlySet<string> = new Set(['history.moveRows', 'history.moveCols']);

export type AxisOperation = Extract<Operation, { type: 'rows' | 'cols' }>;

export const isAxisOperation = (op: Operation): op is AxisOperation =>
  op.type === 'rows' || op.type === 'cols';

/** The step `entry` makes when it moves rows or columns, otherwise null. */
export function moveStep({ label, ops }: HistoryEntry): AxisStep | null {
  const [from, to] = MOVES.has(label) ? ops.filter(isAxisOperation) : [];
  if (!from || !to) {
    return null;
  }
  const { index: at, count } = from;
  return { kind: 'move', at, count, to: to.index > at ? to.index + count : to.index };
}

/** What the app makes of the input `input` of a cell of the worksheet `sheetId` when `change` is made. */
function inputAfter(input: string, sheetId: string, change: PlaceChange): string {
  if (change.kind === 'rename') {
    return renameSheetInFormula(input, change.before, change.after);
  }
  if (change.kind === 'remove') {
    return invalidateSheetRefsInFormula(input, change.sheet);
  }
  const { sheet, axis, step } = change;
  const key = sheetNameKey(sheet);
  const options = {
    homeSheet: change.sheetId === sheetId ? sheet : undefined,
    shouldMapCoords: (name: string | null): boolean => name !== null && sheetNameKey(name) === key,
  };
  const side = axis === 'rows' ? 'row' : 'col';
  return step.kind === 'move'
    ? moveFormulaAxis(input, side, step.at, step.count, step.to, options)
    : adjustFormulaForAxis(input, side, step.kind, step.at, step.count, options);
}

export const inputNow = (input: string, sheetId: string, changes: readonly PlaceChange[]): string =>
  isFormula(input) ? changes.reduce((now, change) => inputAfter(now, sheetId, change), input) : input;

type AxisChange = Extract<PlaceChange, { kind: 'axis' }>;

/** The changes of the rows and columns of the worksheet `sheetId` among `changes`. */
const axisChanges = (sheetId: string, changes: readonly PlaceChange[]): AxisChange[] =>
  changes.filter((change): change is AxisChange => change.kind === 'axis' && change.sheetId === sheetId);

/** The validations of the worksheet `sheetId` after `changes`. */
export const rulesNow = <T extends RangedRule>(
  rules: readonly T[],
  sheetId: string,
  changes: readonly PlaceChange[],
): readonly T[] =>
  axisChanges(sheetId, changes).reduce<readonly T[]>((now, { axis, step }) => {
    const side = axis === 'rows' ? 'row' : 'col';
    const { at, count } = step;
    return step.kind === 'move'
      ? moveValidations(now, side, at, count, step.to)
      : (step.kind === 'insert' ? shiftValidationsForInsert : shiftValidationsForDelete)(
          now,
          side,
          at,
          count,
        );
  }, rules);

/** The conditional formats of the worksheet `sheetId` after `changes`, with their formulas as those of cells. */
export const formatsNow = (
  formats: readonly CellConditionalFormat[],
  sheetId: string,
  changes: readonly PlaceChange[],
): readonly CellConditionalFormat[] =>
  changes.reduce<readonly CellConditionalFormat[]>((now, change) => {
    if (change.kind !== 'axis' || change.sheetId !== sheetId) {
      return withFormulas(now, (formula) => inputAfter(formula, sheetId, change));
    }
    const { sheet, axis, step } = change;
    const side = axis === 'rows' ? 'row' : 'col';
    const { at, count } = step;
    return step.kind === 'move'
      ? formatsAfterMove(now, sheet, side, at, count, step.to)
      : (step.kind === 'insert' ? formatsAfterInsert : formatsAfterDelete)(now, sheet, side, at, count);
  }, formats);

type Side = 'row' | 'col';
type Shift<T> = (value: T, side: Side, at: number, count: number) => T;

/** What becomes of something over the cells of a worksheet, by what an insertion, a deletion and a move make of it. */
const following =
  <T>(
    insert: Shift<T>,
    remove: Shift<T>,
    move: (value: T, side: Side, at: number, count: number, to: number) => T,
  ) =>
  (value: T, sheetId: string, changes: readonly PlaceChange[]): T =>
    axisChanges(sheetId, changes).reduce((now, { axis, step }) => {
      const side = axis === 'rows' ? 'row' : 'col';
      const { at, count } = step;
      return step.kind === 'move'
        ? move(now, side, at, count, step.to)
        : (step.kind === 'insert' ? insert : remove)(now, side, at, count);
    }, value);

/** The merged cells, the tables and the print area of the worksheet `sheetId` after `changes`. */
export const mergesNow = following<readonly MergedRange[]>(
  shiftMergesForInsert,
  shiftMergesForDelete,
  moveMerges,
);
export const tablesNow = following<SheetTables>(shiftTablesForInsert, shiftTablesForDelete, moveTables);
export const printAreaNow = following<PrintArea | null>(
  shiftPrintAreaForInsert,
  shiftPrintAreaForDelete,
  movePrintArea,
);

/** The objects of the worksheet `sheetId` after `changes`: a chart follows the cells it shows, wherever they are. */
export const objectsNow = (
  objects: readonly SheetObject[],
  sheetId: string,
  changes: readonly PlaceChange[],
): readonly SheetObject[] =>
  changes.reduce<readonly SheetObject[]>((now, change) => {
    if (change.kind !== 'axis') {
      return now;
    }
    const { axis, step, length } = change;
    const side = axis === 'rows' ? 'row' : 'col';
    const { at, count } = step;
    const own = change.sheetId === sheetId;
    if (step.kind === 'move') {
      return own ? moveObjects(now, side, at, count, step.to) : now;
    }
    const sheet = { objects: now };
    if (own) {
      sheet.objects =
        step.kind === 'insert'
          ? shiftObjectsForInsert(now, side, at, count)
          : shiftObjectsForDelete(now, side, at, count, length);
    }
    const changed = { id: change.sheetId, rowCount: length, columnCount: length };
    followCharts([sheet], changed, side, step.kind, at, count);
    return sheet.objects;
  }, objects);
