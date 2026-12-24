// SPDX-License-Identifier: MIT
/** Limits every import that makes a workbook from another file shares. */

/** Most cells an imported file's worksheets may cover together, blank ones included (what an RSF file may hold). */
export const MAX_IMPORTED_CELLS = 20_000_000;
