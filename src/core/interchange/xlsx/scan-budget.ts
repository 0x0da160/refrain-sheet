// SPDX-License-Identifier: MIT
/**
 * How many cells the rules and filters of one file may look at while it is
 * read. A few bytes can name a million blank cells, and a file can say it
 * thousands of times over.
 */
const MAX_SCANNED_CELLS = 20_000_000;

export class ScanBudget {
  private left = MAX_SCANNED_CELLS;

  /** Whether `cells` more may be looked at; they count as looked at when so. */
  take(cells: number): boolean {
    if (cells > this.left) {
      return false;
    }
    this.left -= cells;
    return true;
  }
}
