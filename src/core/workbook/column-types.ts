// SPDX-License-Identifier: MIT
/**
 * The types of the values in one column (`./cell/types.ts`), most of them
 * first. The texts a column starts with, above values of another type, are
 * its heading and do not count.
 */
import { type CellType, cellTypeAt, lookalikeAt } from './cell/types';
import type { RsfDocument } from '../rsf/document';

/** The types in a column with how many cells have each, the most first. */
export interface ColumnTypes {
  counts: [TypeCount, ...TypeCount[]];
  /** Whether the texts above the first other value were left out. */
  hasHeading: boolean;
}

interface TypeCount {
  type: CellType;
  count: number;
}

interface ColumnTypeCounter {
  /** Count the cell in `row`; every row, from the top. */
  look: (row: number) => void;
  /** What was found, or null for a column with nothing in it. */
  result: () => ColumnTypes | null;
}

export function columnTypeCounter(doc: RsfDocument, col: number): ColumnTypeCounter {
  const counts = new Map<CellType, number>();
  let atTop = 0;
  const look = (row: number): void => {
    const type = cellTypeAt(doc, row, col);
    if (type === 'text' && counts.size === 0 && lookalikeAt(doc, row, col) === null) {
      atTop++;
    } else if (type !== null) {
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
  };
  const result = (): ColumnTypes | null => {
    const below = [...counts.values()].reduce((sum, count) => sum + count, 0);
    // More texts than values below them: that is what the column is about.
    const hasHeading = atTop > 0 && atTop <= below;
    const all = new Map(counts);
    if (atTop > 0 && !hasHeading) {
      all.set('text', (all.get('text') ?? 0) + atTop);
    }
    const [first, ...others] = [...all]
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count);
    return first ? { counts: [first, ...others], hasHeading } : null;
  };
  return { look, result };
}
