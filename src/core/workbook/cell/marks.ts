// SPDX-License-Identifier: MIT
/**
 * A set of cells of one worksheet, a bit each.
 *
 * A page of {@link PAGE_ROWS} rows is allocated per column when a cell in it
 * is first marked, so a whole column costs little more than its bits, and a
 * whole row one small page per column.
 */
const PAGE_BITS = 10;
const PAGE_ROWS = 1 << PAGE_BITS;
const WORD_BITS = 5;

export class CellMarks {
  /** `columns[col][row >> PAGE_BITS]`, a bit per row. */
  private readonly columns: Array<Array<Uint32Array | undefined> | undefined> = [];

  add(row: number, col: number): void {
    const pages = (this.columns[col] ??= []);
    const page = (pages[row >> PAGE_BITS] ??= new Uint32Array(PAGE_ROWS >> WORD_BITS));
    const at = row & (PAGE_ROWS - 1);
    page[at >> WORD_BITS] |= 1 << (at & 31);
  }

  /** Take the marks within a rectangle away, and say where they were: one rectangle per column with any. */
  takeIn(rect: { top: number; bottom: number; left: number; right: number }): Array<typeof rect> {
    const found: Array<typeof rect> = [];
    for (let col = rect.left; col <= rect.right; col++) {
      const pages = this.columns[col];
      let top = -1;
      let bottom = -1;
      for (let row = pages ? rect.top : rect.bottom + 1; row <= rect.bottom; row++) {
        const page = pages?.[row >> PAGE_BITS];
        if (!page) {
          row |= PAGE_ROWS - 1;
          continue;
        }
        const at = row & (PAGE_ROWS - 1);
        const bit = 1 << (at & 31);
        if (page[at >> WORD_BITS] & bit) {
          page[at >> WORD_BITS] &= ~bit;
          top = top < 0 ? row : top;
          bottom = row;
        }
      }
      if (top >= 0) {
        found.push({ top, bottom, left: col, right: col });
      }
    }
    return found;
  }
}
