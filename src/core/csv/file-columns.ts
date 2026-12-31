// SPDX-License-Identifier: MIT
/**
 * How the columns of an open CSV file differ from the ones its file has,
 * once columns were added or deleted (`column-change.ts`).
 */

/** A column of the file that was deleted: where it was, from 0, and the heading it had. */
export interface DeletedColumn {
  col: number;
  heading: string;
}

export interface FileColumns {
  /** For each column that is there now, the one of the file it is, from 0, or -1 for an added one. */
  readonly from: readonly number[];
  /** The columns of the file that are not there any more, in their order. */
  readonly deleted: readonly DeletedColumn[];
}

/** Columns that are added, empty or not, or deleted: `count` of them, the first one at `at`. */
export interface ColumnsAt {
  kind: 'add' | 'delete';
  at: number;
  count: number;
}

/**
 * `before` (null while the columns are the file's own `width` ones) after `change`, or null when they are the
 * file's own again. `headingOf` gives the heading a column of the file had.
 */
export function columnsAfter(
  before: FileColumns | null,
  width: number,
  change: ColumnsAt,
  headingOf: (col: number) => string,
): FileColumns | null {
  const from = before ? [...before.from] : Array.from({ length: width }, (_, col) => col);
  const deleted = before ? [...before.deleted] : [];
  if (change.kind === 'add') {
    from.splice(change.at, 0, ...new Array<number>(change.count).fill(-1));
  } else {
    from.splice(change.at, change.count).forEach((col, i) => {
      if (col >= 0) {
        deleted.push({ col, heading: headingOf(change.at + i) });
      }
    });
    deleted.sort((a, b) => a.col - b.col);
  }
  return deleted.length === 0 && !from.includes(-1) ? null : { from, deleted };
}

/** How many of the columns the file does not have. */
export function addedColumnCount(columns: FileColumns | null): number {
  return columns === null ? 0 : columns.from.filter((col) => col < 0).length;
}
