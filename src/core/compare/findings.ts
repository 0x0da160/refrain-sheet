// SPDX-License-Identifier: MIT
/**
 * What a comparison found, as one list: each entry is one thing to look at,
 * such as "another value in this column" or "other quotes". The list leaves
 * nothing out. What was not compared, and what could not be told, stands in
 * it too, so that no one takes silence for "the same".
 */
import type { LosslessDocument } from '../csv/lossless-document';
import type { ComparedColumn } from './columns';
import type { LineComparison } from './lines';
import { findMovedValues, type ColumnMoves } from './moved-values';
import type { Pace } from './sequence';
import type { Step, StepKind, TableComparison } from './tables';
import { compareWriting, type WritingDifference } from './writing';

export type FindingKind =
  /** Values of a column that stand in other rows than before. */
  | 'elsewhere'
  /** Codes of a column with zeros in front of them on one side only, such as 0012 and 12. */
  | 'zeros'
  /** Other values in a column; without one, lines of a text that changed. */
  | 'values'
  /** Rows on one side only, and rows in another place. */
  | 'added'
  | 'removed'
  | 'moved'
  /** The same values of a column, written in another way. */
  | 'style'
  /** How the files are written: {@link WritingDifference}. */
  | 'writing'
  | 'columnAdded'
  | 'columnRemoved'
  | 'columnRenamed'
  /** The columns stand in another order. */
  | 'columnsMoved'
  /** Notes above the table. */
  | 'notes'
  /** A column that is left out of the comparison. */
  | 'skipped';

export interface Finding {
  kind: FindingKind;
  /** Names it among the others; the same after comparing again. */
  id: string;
  column: ComparedColumn | null;
  /** How many rows, cells or columns; 0 where there is nothing to count. */
  count: number;
  /** The first step to look at, or -1 when no row shows it. */
  at: number;
  /** For `elsewhere`, how far down each value came from ({@link ColumnMoves}), or null for no one distance. */
  offset?: number | null;
  /** For `values`: they repeat too much to tell whether they went to other rows. */
  isUndecided?: boolean;
  /** For `writing`. */
  writing?: WritingDifference;
}

/** The kinds about rows, by what became of them. */
const ROW_KINDS: ReadonlyArray<Extract<StepKind, FindingKind>> = ['added', 'removed', 'moved'];

const ofColumn = (kind: FindingKind, column: ComparedColumn, count: number, at: number): Finding => ({
  kind,
  id: `${kind} ${column.id}`,
  column,
  count,
  at,
});

/** The values that changed: of each column those that stand elsewhere, and those that are new. */
function valueFindings({ columns }: TableComparison, { moved, undecided }: ColumnMoves): Finding[] {
  const went = new Map(moved.map((one) => [one.column, one]));
  const elsewhere = moved.map(({ column, rows, offset, at }) => ({
    ...ofColumn('elsewhere', column, rows, at),
    offset,
  }));
  const zeros = columns
    .filter((column) => column.zeros > 0)
    .map((column) => ofColumn('zeros', column, column.zeros, column.zerosAt));
  // Edits among the values that only moved are changes of their own.
  const others = columns
    .map((column) => ({ column, count: column.changed - column.zeros - (went.get(column)?.rows ?? 0) }))
    .filter(({ count }) => count > 0)
    .map(({ column, count }) => ({
      ...ofColumn('values', column, count, column.changedAt),
      ...(undecided.includes(column) ? { isUndecided: true } : {}),
    }));
  return [...elsewhere, ...zeros, ...others];
}

function columnFindings({ columns, changedNotes }: TableComparison): Finding[] {
  const found: Finding[] = [];
  for (const column of columns) {
    if (column.left < 0) found.push(ofColumn('columnAdded', column, 1, -1));
    else if (column.right < 0) found.push(ofColumn('columnRemoved', column, 1, -1));
    else if (column.formerName !== undefined) found.push(ofColumn('columnRenamed', column, 1, -1));
  }
  const moved = columns.filter((column) => column.moved).length;
  if (moved > 0) found.push({ kind: 'columnsMoved', id: 'columnsMoved', column: null, count: moved, at: -1 });
  if (changedNotes > 0) found.push({ kind: 'notes', id: 'notes', column: null, count: changedNotes, at: -1 });
  return found;
}

function rowFindings({ steps, counts }: Pick<TableComparison, 'steps' | 'counts'>): Finding[] {
  const kinds = ROW_KINDS.filter((kind) => counts[kind] > 0);
  return kinds.map((kind) => ({
    ...{ kind, id: kind, column: null, count: counts[kind] },
    at: steps.findIndex((step) => step.kind === kind),
  }));
}

/** All that is to say about the lines of two texts. */
export function findInLines({ steps, counts }: LineComparison): Finding[] {
  const ofKind = (kind: FindingKind, step: StepKind): Finding[] =>
    counts[step] === 0
      ? []
      : [
          {
            ...{ kind, id: kind, column: null, count: counts[step] },
            at: steps.findIndex((one) => one.kind === step),
          },
        ];
  return [...ofKind('values', 'changed'), ...rowFindings({ steps, counts }), ...ofKind('style', 'style')];
}

/** All that is to say about `table`, whose two files are `files` when both are CSV or the like. */
export async function findAll(
  table: TableComparison,
  files: { left: LosslessDocument; right: LosslessDocument } | null,
  pace: Pace = () => null,
): Promise<Finding[]> {
  const moves = await findMovedValues(table, pace);
  const writing = files ? await compareWriting(table, files.left, files.right, pace) : [];
  return [
    ...valueFindings(table, moves),
    ...rowFindings(table),
    ...columnFindings(table),
    ...table.columns
      .filter((column) => column.restyled > 0)
      .map((column) => ofColumn('style', column, column.restyled, column.restyledAt)),
    ...writing.map((difference): Finding => ({
      ...{ kind: 'writing', id: `writing ${difference.kind}`, column: null, count: difference.count },
      at: difference.places.find(({ at }) => at >= 0)?.at ?? -1,
      writing: difference,
    })),
    ...table.columns.filter((column) => column.skipped).map((column) => ofColumn('skipped', column, 1, -1)),
  ];
}

/** The steps whose rows `finding` is about. `table` is null for the lines of a text. */
export function stepsAbout(
  { kind, column, writing }: Finding,
  steps: readonly Step[],
  table: TableComparison | null,
): Set<Step> {
  const found = (isAbout: (step: Step) => boolean): Set<Step> => new Set(steps.filter(isAbout));
  switch (kind) {
    case 'added':
    case 'removed':
    case 'moved':
      return found((step) => step.kind === kind);
    case 'writing':
      return new Set(writing?.places.flatMap(({ at }) => steps[at] ?? []));
    case 'elsewhere':
    case 'values':
    case 'zeros':
    case 'style': {
      if (!table || !column) return found((step) => step.kind === (kind === 'style' ? 'style' : 'changed'));
      const wanted = kind === 'style' || kind === 'zeros' ? kind : 'value';
      return found((step) => table.difference(step, column) === wanted);
    }
    default:
      return new Set();
  }
}
