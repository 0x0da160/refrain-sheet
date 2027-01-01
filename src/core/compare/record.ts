// SPDX-License-Identifier: MIT
/** What a comparison found, as a change record lists it (`../csv/change-record.ts`). */
import {
  CHANGE_RECORD_MAX_CHANGES,
  type ChangeRecordCell,
  type ChangeRecordChanges,
  type ChangeRecordColumn,
  type ChangeRecordRow,
} from '../csv/change-record';
import type { Finding } from './findings';
import { styleReason } from './loose';
import type { ComparedColumn, Step, TableComparison } from './tables';

/** A column as a record names it: by its place in the file after, or in the one before when only that has it. */
export const recordedColumn = ({ left, right, name }: ComparedColumn): ChangeRecordColumn => ({
  col: right < 0 ? left : right,
  heading: name,
});

/** The cells and the rows of `table` that differ, up to `room` of them: other values and rows come first. */
function listChanges(
  table: TableComparison,
  room: number,
): Pick<ChangeRecordChanges, 'cells' | 'addedRows' | 'deletedRows'> {
  const { steps, columns, keys, left, right, hasHeader } = table;
  const cells: ChangeRecordCell[] = [];
  const addedRows: ChangeRecordRow[] = [];
  const deletedRows: ChangeRecordRow[] = [];
  const isFull = (): boolean => cells.length + addedRows.length + deletedRows.length >= room;
  const rowOf = (step: Step, side: 'left' | 'right'): ChangeRecordRow => {
    const { rows, offset } = table[side];
    return { row: step[side] + offset, values: [...rows[step[side]]] };
  };
  const addCells = (step: Step, isStyle: boolean): void => {
    const key = keys.map((column) => table.value(step, column, 'right'));
    for (const column of columns) {
      const how = table.difference(step, column);
      if (how === null || (how === 'style') !== isStyle || isFull()) continue;
      const [before, after] = [table.value(step, column, 'left'), table.value(step, column, 'right')];
      cells.push({
        ...{ row: step.right + right.offset, col: column.right },
        ...{ beforeRow: step.left + left.offset, beforeCol: column.left },
        ...(hasHeader ? { heading: column.name } : {}),
        ...(key.length > 0 ? { key } : {}),
        ...{ before, after },
        ...(isStyle ? { style: styleReason(before, after) } : {}),
      });
    }
  };
  for (const step of steps) {
    if (isFull()) break;
    if (step.kind === 'added') addedRows.push(rowOf(step, 'right'));
    else if (step.kind === 'removed') deletedRows.push(rowOf(step, 'left'));
    else if (step.kind === 'changed') addCells(step, false);
  }
  for (const step of steps) {
    if (isFull()) break;
    if (step.kind === 'changed' || step.kind === 'style') addCells(step, true);
  }
  return { cells, addedRows, deletedRows };
}

/** All that `table` and its `findings` say, with at most `room` cells and rows of it. */
export function changesOfComparison(
  table: TableComparison,
  findings: readonly Finding[],
  room = CHANGE_RECORD_MAX_CHANGES,
): ChangeRecordChanges {
  const { columns, counts, steps, changedNotes } = table;
  const sum = (of: 'changed' | 'restyled'): number => columns.reduce((n, column) => n + column[of], 0);
  return {
    counts: {
      cells: sum('changed'),
      restyledCells: sum('restyled'),
      addedRows: counts.added,
      deletedRows: counts.removed,
      movedRows: steps.filter((step) => step.moved && step.left >= 0 && step.right >= 0).length,
      movedColumns: columns.filter((column) => column.moved).length,
      notes: changedNotes,
    },
    ...listChanges(table, room),
    columns: {
      added: columns.filter((column) => column.left < 0).map(recordedColumn),
      deleted: columns.filter((column) => column.right < 0).map(recordedColumn),
      renamed: columns.flatMap(({ left, right, name, formerName }) =>
        formerName === undefined ? [] : [{ col: right, beforeCol: left, before: formerName, after: name }],
      ),
    },
    moved: findings.flatMap(({ kind, column, count, offset = null }) =>
      kind === 'elsewhere' && column ? [{ ...recordedColumn(column), rows: count, offset }] : [],
    ),
    writing: findings.flatMap(({ writing }) =>
      writing
        ? [{ kind: writing.kind, before: writing.left, after: writing.right, count: writing.count }]
        : [],
    ),
  };
}
