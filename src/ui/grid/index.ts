// SPDX-License-Identifier: MIT
import type { AppState, Tab } from '../../app/state';
import type { Commands } from '../../app/commands';
import type { CellRange } from '../../core/clipboard';
import type { FormulaRefRange } from '../../core/formula';
import type { WrapMeasure } from '../../core/text-wrap';
import type { SheetObject } from '../../core/workbook/sheet/objects';
import type { FormulaLivePreview } from '../formula-bar';
import type { FindHighlight } from '../find/marks';
import {
  autoFitWidth,
  planAutoFit,
  planAutoFitColumns,
  AUTOFIT_SAMPLE_BUDGET,
  type AutoFitInput,
} from './autofit';
import {
  clampFormulaRefs,
  matchFormulaRefCell,
  formulaRefsExceedViewport,
  type ClampedFormulaRef,
} from './formula-ref-overlay';
import {
  COL_WIDTH,
  MAX_COL_WIDTH,
  MAX_WRAP_LINES,
  MIN_COL_WIDTH,
  MIN_ROW_HEAD_WIDTH,
  OVERSCAN_ROWS,
  ROW_HEIGHT,
  WRAP_LINE_HEIGHT,
  WRAP_VERTICAL_PAD,
} from './geometry';
import { GridCore } from './core';

// The grid's pure helpers live in src/ui/grid/; re-exported for existing importers.
export {
  autoFitWidth,
  AUTOFIT_SAMPLE_BUDGET,
  clampFormulaRefs,
  COL_WIDTH,
  formulaRefsExceedViewport,
  matchFormulaRefCell,
  MAX_COL_WIDTH,
  MAX_WRAP_LINES,
  MIN_COL_WIDTH,
  MIN_ROW_HEAD_WIDTH,
  OVERSCAN_ROWS,
  planAutoFit,
  planAutoFitColumns,
  ROW_HEIGHT,
  WRAP_LINE_HEIGHT,
  WRAP_VERTICAL_PAD,
};
export type { AutoFitInput, ClampedFormulaRef };

/**
 * Virtualized CSV/RSF grid. Only the visible rows and columns (plus a small
 * overscan region) exist in the DOM, so files with hundreds of thousands of
 * rows never materialize millions of cells. The column header row is always
 * sticky; the first record row can optionally be pinned below it (visually
 * distinct from the header). All cell content is rendered via textContent,
 * never as HTML.
 */
export class Grid {
  readonly element: HTMLElement;
  /** Shared state and the collaborators that implement the grid — see `./core.ts`. */
  private readonly core: GridCore;

  constructor(state: AppState, commands: Commands) {
    this.core = new GridCore(state, commands);
    this.element = this.core.element;
  }

  /**
   * Focus the grid's keyboard target (the hidden IME-capturing sink). A plain
   * touch/pen tap only selects a cell — it must not pop the on-screen
   * keyboard (#469) — so DOM focus still moves (scroll-into-view, IME
   * readiness, and any attached physical keyboard keep working exactly as
   * before), but the sink is marked `inputmode="none"` until editing
   * actually starts (double-tap, F2, the Type button, …), so the
   * keyboard appears exactly then (see `EditSession.focusSinkSilently`).
   */
  focusGrid(): void {
    return this.core.editing.focusGrid();
  }

  /** Focus the grid without ever popping an on-screen keyboard (see `focusGrid`). */
  focusGridSilently(): void {
    this.core.editing.focusSinkSilently();
  }

  /**
   * Test seam: install a deterministic text measurer so wrapping can be
   * exercised without a real 2D canvas (jsdom returns none).
   */
  setTextMeasurer(measure: WrapMeasure | null): void {
    return this.core.wrap.setTextMeasurer(measure);
  }

  // ----- Rendering -----

  refresh(): void {
    return this.core.renderer.refresh();
  }

  /** Update selection highlighting only (cheap; used for selection events). */
  /** Whether the keyboard is on an object over the grid (so Copy, Cut and Paste act on objects). */
  hasObjectFocus(): boolean {
    return this.core.objects.element.contains(document.activeElement);
  }

  /** Put the keyboard on an object over the grid, or on the grid when that object is not shown. */
  focusObject(id: string): void {
    const node = [...this.core.objects.element.querySelectorAll<HTMLElement>('.sheet-object')].find(
      (n) => n.dataset.objectId === id,
    );
    if (node) {
      node.focus({ preventScroll: true });
    } else {
      this.focusGrid();
    }
  }

  /** An object's top-left corner from the sheet's, in pixels at 100% zoom (the object list's X and Y). */
  objectPosition(tab: Tab, object: SheetObject): { x: number; y: number } {
    return this.core.objects.positionOf(tab, object);
  }

  /** The object moved so its top-left corner is at (`x`, `y`) from the sheet's, in pixels at 100%. */
  objectMovedTo(tab: Tab, object: SheetObject, x: number, y: number): SheetObject {
    return this.core.objects.movedTo(tab, object, x, y);
  }

  refreshSelection(): void {
    this.core.selectionView.refreshSelection();
    this.core.objects.render(this.core.state.activeTab);
  }

  /**
   * Set (or clear, with `null`) the range to outline as a copy source — an
   * animated "marching ants" border so the origin of an in-progress copy stays
   * visible while the user picks where to paste it.
   */
  setCopySource(range: CellRange | null): void {
    return this.core.selectionView.setCopySource(range);
  }

  /**
   * Mark cells of the active worksheet (the version-history preview's
   * changes) and repaint; null removes every mark.
   */
  setCellMarker(marker: ((row: number, col: number) => 'value' | 'format' | null) | null): void {
    this.core.cellMarker = marker;
    this.refresh();
  }

  /**
   * Paint the find panel's matches inside the active grid sheet's cells, the
   * current match's cell emphasized; null removes them. Only the rendered cells
   * are painted, from the same search the find panel shows.
   */
  setFindHighlight(highlight: FindHighlight | null): void {
    if (highlight === null && this.core.findHighlight === null) {
      return;
    }
    this.core.findHighlight = highlight;
    this.refresh();
  }

  // ----- Formula-reference highlighting -----

  /** Highlight the given referenced ranges while a formula is being edited (formula bar or inline editor). */
  setFormulaRefs(refs: FormulaRefRange[]): void {
    return this.core.cells.setFormulaRefs(refs);
  }

  /**
   * Render the formula bar's in-progress raw text on the active cell, ahead of
   * the actual commit — mirrors how the grid's own inline editor already shows
   * uncommitted text live.
   */
  setFormulaLivePreview(preview: FormulaLivePreview | null): void {
    return this.core.cells.setFormulaLivePreview(preview);
  }

  /**
   * The other direction: receive the text of the in-cell editor on every
   * change, so the formula bar can show what is being typed in the cell.
   * The listener gets `null` once the editor has closed (committed or
   * cancelled).
   */
  onEditorTextChange(listener: ((text: string | null) => void) | null): void {
    this.core.editing.setTextListener(listener);
  }

  /**
   * `commit` writes the text being typed in a field outside the grid (the
   * formula bar) to its cell. The grid calls it before it selects another
   * cell: that field only loses the focus afterwards, when it already shows
   * the newly selected cell.
   */
  onCommitOutside(commit: () => void): void {
    this.core.editing.setOutsideCommit(commit);
  }

  /**
   * Auto-fit a column to the *measured* pixel width of its displayed values
   * (header included) under the active sheet font.
   */
  /**
   * Insert > Rows & Columns > Auto-Fit Column Width: fit every column
   * intersecting the current selection (whole-column selections, Select All, or
   * any cell range).
   */
  autoFitSelectedColumns(): Promise<void> {
    return this.core.autofit.autoFitSelectedColumns();
  }

  /**
   * Auto-fit every column of `tab`, regardless of selection — used by the
   * "auto-fit on open" preference (see `getAutoFitOnOpen`) right after a file
   * finishes loading.
   */
  autoFitAllColumns(tab: Tab): Promise<void> {
    return this.core.autofit.autoFitAllColumns(tab);
  }

  /** Widen the columns whose filter heading no longer fits beside its button. */
  /** See `AutoFitter.refitColumns`. */
  refitColumns(tab: Tab): Promise<void> {
    return this.core.autofit.refitColumns(tab);
  }

  fitFilterHeadings(tab: Tab): void {
    this.core.autofit.fitFilterHeadings(tab);
  }

  // ----- Selection movement -----

  select(tab: Tab, row: number, col: number, scroll = false): void {
    return this.core.navigation.select(tab, row, col, scroll);
  }

  /** Select a cell and scroll it into view (used by find). */
  reveal(row: number, col: number): void {
    return this.core.navigation.reveal(row, col);
  }

  /** Select a whole column and bring it into view, the rows staying where they are (used by the column list). */
  revealColumn(col: number): void {
    return this.core.navigation.revealColumn(col);
  }

  /** Scroll so an object of `height` sheet pixels placed on this cell is in view (see the navigation). */
  scrollObjectIntoView(tab: Tab, row: number, col: number, height: number): void {
    return this.core.navigation.scrollObjectIntoView(tab, row, col, height);
  }

  /** Rows pinned at the top, drawn over the sheet's objects (see `GridMetrics.frozenRowCount`). */
  pinnedRowCount(tab: Tab): number {
    return this.core.metrics.frozenRowCount(tab);
  }

  /** The on-screen keyboard opened or closed — see `KeyboardViewport.openChanged`. */
  keyboardOpenChanged(open: boolean): void {
    return this.core.navigation.keyboardOpenChanged(open);
  }

  /** The visible area changed height while the keyboard is open (`onKeyboardResize`). */
  keyboardResized(): void {
    return this.core.navigation.keyboardResized();
  }

  /**
   * Register a field outside the grid that edits the selected cell (the
   * formula bar): when the on-screen keyboard opens for it, the selected cell
   * is centered in the shrunken grid just as for the in-cell editor.
   */
  addKeyboardEditField(field: Element): void {
    return this.core.navigation.addKeyboardEditField(field);
  }

  // ----- Editing -----

  /** Open the inline cell editor by promoting the permanent sink textarea in place. */
  openEditor(tab: Tab, row: number, col: number, initial: string | null, caretOffset?: number): void {
    return this.core.editing.openEditor(tab, row, col, initial, caretOffset);
  }

  /** Commit the inline editor if open. */
  commitEditor(): void {
    this.core.editing.commitEditor();
  }

  /** Whether the cell editor holds something else than its cell. */
  hasTyped(): boolean {
    return this.core.editing.hasTyped();
  }

  /** The phone input bar's Apply or Cancel: see `EditSession.finishEditing`. */
  finishEditing(keep: boolean): boolean {
    return this.core.editing.finishEditing(keep);
  }

  /** Close the on-screen keyboard, leaving the grid focused (see `EditSession.dismissKeyboard`). */
  dismissKeyboard(): void {
    this.core.editing.dismissKeyboard();
  }

  /**
   * Discard any in-progress inline edit without committing it, tearing down the
   * autocomplete popup, the IME sink promotion, the formula-reference capture,
   * and the reference highlights.
   */
  cancelEditing(): void {
    return this.core.editing.cancelEditing();
  }

  /** True when the grid (not an editor input) should own copy/paste events. */
  isNavigating(): boolean {
    return this.core.editing.isNavigating();
  }

  /**
   * Tear down this instance's own external resources: the resize observer and
   * the `refIndicator` live region, which is appended directly to
   * `document.body` rather than into `this.element`.
   */
  dispose(): void {
    return this.core.dispose();
  }
}
