// SPDX-License-Identifier: MIT
/**
 * Which records of a `LosslessDocument` show as rows. A record that is
 * deleted stays in the parse and only gets a flag, so undoing the deletion
 * brings its bytes back exactly.
 *
 * A record can also be *absent*: a save left it out, so the file does not
 * have it, but it is kept so that Undo still reaches the deletion
 * (`saved-document.ts`). An absent record that shows again is *restored*:
 * the next save puts it back into the file. A row that is added to the table
 * (`row-insertion.ts`) is such a record too, from the start: absent and
 * deleted until it is restored, so Undo and Redo treat it as any other.
 */
export class RowOverlay {
  /** One flag per record, 1 when deleted; null while none is. */
  private flags: Uint8Array | null = null;
  private deleted = 0;
  private absentFlags: Uint8Array | null = null;
  private absentTotal = 0;
  private restored = 0;
  /** Visible row to record while any record is deleted (rebuilt when needed). */
  private shownCache: Uint32Array | null = null;

  constructor(readonly recordCount: number) {}

  /** This overlay as it is now, which later changes to this one leave alone. */
  copy(): RowOverlay {
    const copy = new RowOverlay(this.recordCount);
    copy.flags = this.flags && this.flags.slice();
    copy.deleted = this.deleted;
    copy.absentFlags = this.absentFlags; // replaced as a whole, never changed
    copy.absentTotal = this.absentTotal;
    copy.restored = this.restored;
    return copy;
  }

  /** This overlay for a table that has `count` records more, which do not show yet: the first of them as `record`. */
  withAdded(record: number, count: number): RowOverlay {
    const next = new RowOverlay(this.recordCount + count);
    const grown = (flags: Uint8Array | null): Uint8Array => {
      const out = new Uint8Array(next.recordCount);
      if (flags) {
        out.set(flags.subarray(0, record), 0);
        out.set(flags.subarray(record), record + count);
      }
      return out.fill(1, record, record + count);
    };
    next.flags = grown(this.flags);
    next.deleted = this.deleted + count;
    next.absentFlags = grown(this.absentFlags);
    next.absentTotal = this.absentTotal + count;
    next.restored = this.restored;
    return next;
  }

  get rowCount(): number {
    return this.recordCount - this.deleted;
  }

  /** Whether any record is deleted, in this session or by an earlier save. */
  get hidesAny(): boolean {
    return this.deleted > 0;
  }

  get absentCount(): number {
    return this.absentTotal;
  }

  /** Rows shown that the file does not have. */
  get restoredCount(): number {
    return this.restored;
  }

  /** Rows the file has that are deleted now. */
  get deletedCount(): number {
    return this.deleted - (this.absentTotal - this.restored);
  }

  isDeleted(record: number): boolean {
    return this.flags !== null && this.flags[record] !== 0;
  }

  isAbsent(record: number): boolean {
    return this.absentFlags !== null && this.absentFlags[record] !== 0;
  }

  /** One flag per record, for the byte ranges; null while none is deleted. */
  get deletedFlags(): Uint8Array | null {
    return this.flags;
  }

  /**
   * The record shown at visible `row`. While no record is deleted this is
   * `row` itself, unchecked (callers bound it); otherwise -1 outside the rows.
   */
  recordOf(row: number): number {
    if (this.deleted === 0) {
      return row;
    }
    return row >= 0 && row < this.rowCount ? this.shown()[row] : -1;
  }

  /** The visible row showing `record`, or -1 when it is deleted or out of range. */
  rowOf(record: number): number {
    if (record < 0 || record >= this.recordCount || this.isDeleted(record)) {
      return -1;
    }
    if (this.deleted === 0) {
      return record;
    }
    const shown = this.shown();
    let lo = 0;
    let hi = shown.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (shown[mid] < record) lo = mid + 1;
      else if (shown[mid] > record) hi = mid - 1;
      else return mid;
    }
    return -1;
  }

  /** The records that show, in order. */
  shown(): Uint32Array {
    this.shownCache ??= this.recordsWhere((record) => !this.isDeleted(record), this.rowCount);
    return this.shownCache;
  }

  /** The records a save leaves out, ascending: the ones an earlier save left out included. */
  leftOut(): Uint32Array {
    return this.recordsWhere((record) => this.isDeleted(record), this.deleted);
  }

  /** The records of the file that are deleted now, ascending. */
  deletedRecords(): Uint32Array {
    return this.recordsWhere((record) => this.isDeleted(record) && !this.isAbsent(record), this.deletedCount);
  }

  /** The records shown that the file does not have, ascending. */
  restoredRecords(): Uint32Array {
    return this.recordsWhere((record) => this.isAbsent(record) && !this.isDeleted(record), this.restored);
  }

  /** The row number in the file (from 0) of each of `records`, which are ascending and in the file. */
  fileRowsOf(records: Uint32Array): number[] {
    let absentBefore = 0;
    let at = 0;
    return Array.from(records, (record) => {
      for (; at < record; at++) {
        if (this.isAbsent(at)) absentBefore += 1;
      }
      return record - absentBefore;
    });
  }

  /** The record at row `row` (from 0) of the file, or the number of records when it has no such row. */
  recordOfFileRow(row: number): number {
    let record = 0;
    for (let left = row; record < this.recordCount; record++) {
      if (!this.isAbsent(record) && left-- === 0) break;
    }
    return record;
  }

  /**
   * Delete `records`. Throws when one is out of range or already deleted:
   * history replays these in order, so a mismatch is a bug, never something
   * to guess at.
   */
  delete(records: Uint32Array): void {
    const flags = (this.flags ??= new Uint8Array(this.recordCount));
    for (const record of records) {
      if (record >= flags.length || flags[record] !== 0) {
        throw new Error(`record ${record} cannot be deleted`);
      }
    }
    for (const record of records) {
      flags[record] = 1;
      if (this.isAbsent(record)) this.restored -= 1;
    }
    this.deleted += records.length;
    this.changed();
  }

  /** Show deleted `records` again; the inverse of {@link delete}. */
  restore(records: Uint32Array): void {
    const flags = this.flags;
    for (const record of records) {
      if (!flags || record >= flags.length || flags[record] === 0) {
        throw new Error(`record ${record} is not deleted`);
      }
    }
    if (!flags) {
      return;
    }
    for (const record of records) {
      flags[record] = 0;
      if (this.isAbsent(record)) this.restored += 1;
    }
    this.deleted -= records.length;
    this.changed();
  }

  /** The file was written without the records deleted now: it has not got them from here on. */
  markAbsent(): void {
    this.absentFlags = this.flags && this.flags.slice();
    this.absentTotal = this.deleted;
    this.restored = 0;
  }

  private changed(): void {
    if (this.deleted === 0) {
      this.flags = null;
    }
    this.shownCache = null;
  }

  private recordsWhere(matches: (record: number) => boolean, count: number): Uint32Array {
    const out = new Uint32Array(count);
    for (let record = 0, n = 0; n < count; record++) {
      if (matches(record)) out[n++] = record;
    }
    return out;
  }
}
