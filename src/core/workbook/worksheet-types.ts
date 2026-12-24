// SPDX-License-Identifier: MIT
/** What a worksheet can hold, and the view of it a session remembers (see `worksheet.ts`). */

/**
 * What a worksheet's content *is*. `grid` is every worksheet before this
 * field existed and remains the default. `markdown` holds one Markdown
 * document as its sole content (its raw source lives in cell A1 — see
 * `Worksheet.markdown`) and is rendered by a docked source/preview
 * surface in the spreadsheet area instead of the grid (see
 * `src/ui/markdown/sheet.ts`); `json` is the same shape (raw source in cell
 * A1, docked source/preview surface — see `src/ui/json-sheet.ts`) holding one
 * JSON document instead, with a syntax-highlighted preview and an explicit
 * "Format" (pretty-print) action; `yaml` is the same shape again (see
 * `src/ui/yaml-sheet.ts`), reusing the same syntax-highlighted-preview +
 * Format pattern; `text` is the same shape holding unstructured plain text,
 * with no preview panel at all (see `src/ui/text-sheet.ts`) since there is
 * nothing to render beyond the source itself. None of `markdown`/`json`/
 * `yaml`/`text` ever carries formulas, styles, a filter, or a sort, and all
 * four are excluded from CSV export (CSV has no analog for a whole-sheet
 * document).
 */
export type WorksheetKind = 'grid' | 'markdown' | 'json' | 'yaml' | 'text';

/** Where the selection sits and how it was made (see AppState.SelectionKind). */
interface WorksheetPoint {
  row: number;
  col: number;
}

/**
 * Rows above / columns left of a split point that stay on screen while the
 * rest of the grid scrolls ("freeze at the selected cell"). `rows` counts
 * display rows from the top, `cols` columns from the left; 0 means none.
 */
export interface FreezePanes {
  rows: number;
  cols: number;
}

/**
 * Session-only view state remembered per worksheet so switching sheets and
 * coming back restores where you were. It is deliberately *not* part of the
 * saved container: only the presentational settings that RSF documents
 * persist (column widths here; zoom and wrap live on the worksheet itself)
 * are written to the file.
 */
export interface WorksheetView {
  selection: WorksheetPoint | null;
  anchor: WorksheetPoint | null;
  selectionKind: 'cell' | 'row' | 'col';
  /** Live per-column widths (px at 100% zoom) while this worksheet is active. */
  colWidths: number[];
  /** Rows/columns frozen at a selected cell while this worksheet is active (null: none). */
  freeze: FreezePanes | null;
}
