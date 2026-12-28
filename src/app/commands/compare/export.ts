// SPDX-License-Identifier: MIT
/** The differences of a comparison as rows of a CSV file. */
import type { Step, StepKind } from '../../../core/compare/tables';
import type { CompareResult } from './run';

/** The names in the file, the same in every language so that a program can read them. */
const KIND_NAMES: Record<StepKind, string> = {
  same: 'unchanged',
  changed: 'modified',
  added: 'added',
  removed: 'deleted',
  moved: 'moved',
  style: 'rewritten',
};

/** The number of a row or a line in its file, from 1; empty where the file does not have it. */
const place = (index: number, offset: number): string => (index < 0 ? '' : String(index + offset + 1));

/**
 * A heading row, then one row for each difference: what it is, where it stands
 * in each file, and its values before and after. Rows without one are left out.
 */
export function differenceRows(result: CompareResult): string[][] {
  if (result.as === 'text') {
    const { left, right, steps } = result.text;
    return [
      ['diff_type', 'before_line', 'after_line', 'before', 'after'],
      ...steps
        .filter((step) => step.kind !== 'same')
        .map((step) => [
          KIND_NAMES[step.kind],
          place(step.left, 0),
          place(step.right, 0),
          left[step.left] ?? '',
          right[step.right] ?? '',
        ]),
    ];
  }
  const { table } = result;
  const before = table.columns.filter((column) => column.left >= 0);
  const after = table.columns.filter((column) => column.right >= 0);
  const values = (step: Step): string[] => [
    ...before.map((column) => table.value(step, column, 'left')),
    ...after.map((column) => table.value(step, column, 'right')),
  ];
  return [
    [
      'diff_type',
      'before_row',
      'after_row',
      ...before.map((column) => `before:${column.formerName ?? column.name}`),
      ...after.map((column) => `after:${column.name}`),
    ],
    ...table.steps
      .filter((step) => step.kind !== 'same')
      .map((step) => [
        KIND_NAMES[step.kind],
        place(step.left, table.left.offset),
        place(step.right, table.right.offset),
        ...values(step),
      ]),
  ];
}
