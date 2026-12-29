// SPDX-License-Identifier: MIT
// Fixed metrics of the virtualized grid, shared by the grid and its pure
// layout helpers (src/ui/grid/*).

/** Fixed row/column metrics for virtualization (px), the logical values at
 * 100% zoom. A cell's outer box is exactly COL_WIDTH x ROW_HEIGHT including
 * its single shared 1px grid line (right and bottom border inside the
 * border-box), so the column/row pitch never grows past these values.
 * ROW_HEIGHT must stay in sync with the `--grid-row-height` CSS variable (see
 * styles.css), which the cell typography uses to vertically center
 * single-line text via line-height. */
export const ROW_HEIGHT = 24;
/** Line box of a wrapped cell (px). Kept in sync with `--grid-wrap-line`. */
export const WRAP_LINE_HEIGHT = 18;
/** Vertical chrome (top+bottom padding) added around a wrapped cell's lines. */
export const WRAP_VERTICAL_PAD = 8;
/**
 * Hard cap on the visual lines a single row may grow to: when wrapping, and
 * while the cell being edited grows with its typed or pasted lines (the same
 * cap, so a row never grows past what a wrapped row may). 12 lines is 224 px at
 * 100% zoom and 448 px at 200%. Changing it changes both, and the screenshot
 * export's copy in `src/app/screenshot-export.ts`.
 */
export const MAX_WRAP_LINES = 12;
/** Row count above which the off-screen wrap-measure pass shows a busy label. */
export const WRAP_PASS_BUSY_ROWS = 4000;
/** Default column width. Cell padding (6px left/right, 3px top/bottom at 100%
 * zoom, scaled with it) lives in `.vcell` in `src/styles/grid.css` and sits
 * inside the grid line, so a default cell's content box is 91 x 17 px. */
export const COL_WIDTH = 104;
export const MIN_COL_WIDTH = 40;
export const MAX_COL_WIDTH = 1200;
/** The row numbers' column on a printed page, and the most it takes on screen: a million rows. */
export const ROW_HEAD_WIDTH = 64;
/** Its width for numbers of up to three digits: still a target to press, with the grip beside the number. */
export const MIN_ROW_HEAD_WIDTH = 40;
/** The size of a cell's text (`.vgrid-canvas` in grid.css), and the least a phone shows it at (mobile-layout.css). */
export const CELL_TEXT_SIZE = 12;
export const PHONE_CELL_TEXT_SIZE = 16;
export const OVERSCAN_ROWS = 8;
export const OVERSCAN_COLS = 3;
/** The room beside the row numbers, or over the column letters, that a level of groups takes: more under a finger. */
export const GROUP_LANE = 16;
export const GROUP_LANE_TOUCH = 24;
