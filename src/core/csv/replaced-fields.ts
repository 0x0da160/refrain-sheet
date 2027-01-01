// SPDX-License-Identifier: MIT
/**
 * What the cells one save rewrote held in the file before it. An undo entry
 * made before the save says "the value the file had" for such a cell, which
 * the file has no more; this is where Undo finds it (`LosslessDocument.restoreOriginal`).
 *
 * A save may rewrite hundreds of thousands of cells, so they are kept in a
 * few flat arrays, ordered by cell, and not as an object each.
 */

/** What a cell held: its value, and the bytes of it in the file. */
export interface ReplacedField {
  value: string;
  bytes: Uint8Array;
}

/** More columns than a table has, so that a record and a column make one number. */
const COLUMNS = 2 ** 24;

const keyOf = (record: number, col: number): number => record * COLUMNS + col;

export class ReplacedFields {
  private constructor(
    private readonly keys: Float64Array,
    private readonly values: readonly string[],
    /** The bytes of all the cells, one after the other. */
    private readonly bytes: Uint8Array,
    private readonly ends: Uint32Array,
  ) {}

  static from(
    cells: Array<{ record: number; col: number; value: string; bytes: Uint8Array }>,
  ): ReplacedFields {
    cells.sort((a, b) => a.record - b.record || a.col - b.col);
    const bytes = new Uint8Array(cells.reduce((total, cell) => total + cell.bytes.length, 0));
    const ends = new Uint32Array(cells.length);
    let end = 0;
    cells.forEach((cell, i) => {
      bytes.set(cell.bytes, end);
      end += cell.bytes.length;
      ends[i] = end;
    });
    return new ReplacedFields(
      Float64Array.from(cells, ({ record, col }) => keyOf(record, col)),
      cells.map(({ value }) => value),
      bytes,
      ends,
    );
  }

  /** The same for a table that got `count` records more at `from`. */
  moved(from: number, count: number): ReplacedFields {
    const keys = this.keys.map((key) => (key < keyOf(from, 0) ? key : key + keyOf(count, 0)));
    return new ReplacedFields(keys, this.values, this.bytes, this.ends);
  }

  /** What the cell held, or null when the save left it as it was. */
  get(record: number, col: number): ReplacedField | null {
    const key = keyOf(record, col);
    let lo = 0;
    let hi = this.keys.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (this.keys[mid] < key) lo = mid + 1;
      else if (this.keys[mid] > key) hi = mid - 1;
      else {
        const start = mid > 0 ? this.ends[mid - 1] : 0;
        return { value: this.values[mid], bytes: this.bytes.subarray(start, this.ends[mid]) };
      }
    }
    return null;
  }
}
