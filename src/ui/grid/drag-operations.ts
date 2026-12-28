// SPDX-License-Identifier: MIT
/**
 * The drag operations that commit on release: column and row resize, the fill
 * handle, range move, and pointer reference entry into a formula, and the
 * press on a handle that starts one (or a touch screen's selection grip).
 * Escape aborts any of them without committing.
 *
 * A collaborator of the grid (see `./core.ts`): it owns no state of its own
 * beyond what is declared here, and reaches shared grid state through
 * `this.core`.
 */
import { isWorkbook } from '../../core/editor-document';
import type { Tab } from '../../app/state';
import { normalizeRange, type CellRange } from '../../core/clipboard';
import { cellLabel } from '../../core/formula';
import { spanOf, spansMeet } from './cell-span';
import { MOVE_EDGE_PX, onRangeEdge } from './range-edge';
import { MAX_COL_WIDTH, MIN_COL_WIDTH } from './geometry';
import { frameCoalesced } from './dom-support';
import type { GridCore } from './core';

export class DragOperations {
  constructor(private readonly core: GridCore) {}

  // ----- Starting a drag on a handle -----

  /**
   * A press on a column-resize, row-resize, move or fill handle, or a touch
   * screen's selection grip, begins that drag (tracked via document
   * mousemove/up, or the pointer events of a touch). True when `target` is
   * a handle.
   */
  startHandleDrag(tab: Tab, target: HTMLElement | null, event: MouseEvent): boolean {
    const resizeHandle = target?.closest<HTMLElement>('[data-colresize]');
    if (resizeHandle) {
      const col = Number(resizeHandle.dataset.colresize);
      this.core.editing.commitEditor();
      this.core.resizing = { col, startX: event.clientX, startWidth: this.core.metrics.colWidth(tab, col) };
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    const rowHandle = target?.closest<HTMLElement>('[data-rowresize]');
    if (rowHandle && isWorkbook(tab.doc)) {
      const row = Number(rowHandle.dataset.rowresize);
      const head = rowHandle.parentElement;
      this.core.editing.commitEditor();
      this.core.rowResizing = {
        row,
        startY: event.clientY,
        startHeight: head?.parentElement?.getBoundingClientRect().height || this.core.metrics.rowH(tab),
      };
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    if (target?.closest<HTMLElement>('[data-movehandle]')) {
      // Begin a range-move drag from the current selection (RSF only).
      const range = this.core.state.selectedRange(tab);
      const drawn = range && this.core.metrics.shownWithin(tab, range);
      if (drawn && isWorkbook(tab.doc)) {
        this.beginMove(tab, range, { row: drawn.top, col: drawn.left }, event);
      }
      return true;
    }
    if (target?.closest<HTMLElement>('[data-selgrip]')) {
      // A touch screen's selection grip: its corner follows the finger, the opposite one stays.
      const range = this.core.state.selectedRange(tab);
      if (range) {
        this.core.editing.commitEditor();
        const corner = { row: range.bottom, col: range.right };
        this.core.dragging = true;
        this.core.state.setSelection(tab, corner, { row: range.top, col: range.left });
        event.preventDefault();
        event.stopPropagation();
      }
      return true;
    }
    if (target?.closest<HTMLElement>('[data-fillhandle]')) {
      // Begin a fill-handle drag from the current selection.
      const range = this.core.state.selectedRange(tab);
      if (range) {
        this.core.editing.commitEditor();
        this.core.filling = { source: range, target: { row: range.bottom, col: range.right } };
        event.preventDefault();
        event.stopPropagation();
      }
      return true;
    }
    return false;
  }

  // ----- Column resizing -----

  /**
   * Set a column's width from an on-screen pixel width and re-lay-out. The
   * stored width is normalized to 100% zoom (clamped), so resizing means the
   * same thing at every zoom level and persists zoom-independently. Never
   * marks the document dirty.
   */
  private setColWidth(tab: Tab, col: number, screenWidth: number): void {
    const zoom = this.core.metrics.zoomOf(tab);
    // A narrower column, which a file may have, does not grow the moment it is touched.
    const least = Math.min(MIN_COL_WIDTH, (this.core.resizing?.startWidth ?? MIN_COL_WIDTH * zoom) / zoom);
    const w = Math.round(Math.max(least, Math.min(MAX_COL_WIDTH, screenWidth / zoom)));
    if (tab.colWidths[col] === w) {
      return;
    }
    tab.colWidths[col] = w;
    // A width change alters which cells wrap, so cached wrap heights are stale.
    this.core.renderer.invalidateRowHeights(tab);
    this.core.metrics.invalidateColOffsets(tab);
    this.core.renderer.render(tab, true);
  }

  /** Frame-coalesced column-width application. */
  readonly applyResize = frameCoalesced<{ tab: Tab; col: number; width: number }>(({ tab, col, width }) => {
    if (!this.core.resizing || this.core.state.activeTab !== tab) {
      return;
    }
    this.setColWidth(tab, col, width);
  });

  /**
   * Frame-coalesced drawing of a dragged row at an on-screen height. The sheet
   * gets the height when the drag ends: every change of it has the whole
   * window look at the sheet again.
   */
  readonly applyRowResize = frameCoalesced<{ tab: Tab; row: number; height: number }>(
    ({ tab, row, height }) => {
      if (!this.core.rowResizing || this.core.state.activeTab !== tab) {
        return;
      }
      if (this.core.metrics.dragRowHeight(tab, row, height / this.core.metrics.zoomOf(tab))) {
        this.core.renderer.render(tab, true);
      }
    },
  );

  onResizeMove(event: MouseEvent): void {
    const tab = this.core.state.activeTab;
    if (!tab) {
      return;
    }
    const rowDrag = this.core.rowResizing;
    if (rowDrag) {
      this.applyRowResize({
        tab,
        row: rowDrag.row,
        height: rowDrag.startHeight + (event.clientY - rowDrag.startY),
      });
      return;
    }
    const drag = this.core.resizing;
    if (!drag) {
      return;
    }
    this.applyResize({ tab, col: drag.col, width: drag.startWidth + (event.clientX - drag.startX) });
  }

  endResize(): void {
    const drag = this.core.resizing;
    this.core.resizing = null;
    this.core.rowResizing = null;
    if (drag) {
      this.measureOutOfSight();
    }
    this.core.metrics.endRowDrag((tab, row, height) => this.core.commands.setRowHeight(tab, [row], height));
  }

  /** Measure the rows out of sight for a column's new width, which waited for the drag to end. */
  private measureOutOfSight(): void {
    const tab = this.core.state.activeTab;
    if (tab && this.core.wrapPassSig === null && this.core.wrap.measuresRows(tab)) {
      this.core.renderer.render(tab);
    }
  }

  /** Abort a column-width or row-height drag, restoring the size it started at. */
  cancelResize(): void {
    const drag = this.core.resizing;
    const rowDrag = this.core.rowResizing;
    this.core.resizing = null;
    this.core.rowResizing = null;
    const tab = this.core.state.activeTab;
    if (tab && drag) {
      this.setColWidth(tab, drag.col, drag.startWidth);
      this.measureOutOfSight();
    }
    if (rowDrag) {
      this.core.metrics.endRowDrag(null);
      if (tab) {
        this.core.renderer.render(tab);
      }
    }
  }

  // ----- Fill handle -----

  /**
   * The destination rectangle for the current fill drag: the source extended
   * along the dominant axis (downward or rightward) toward the drag target.
   */
  private fillDest(): CellRange | null {
    if (!this.core.filling) {
      return null;
    }
    const { source, target } = this.core.filling;
    const downExt = Math.max(0, target.row - source.bottom);
    const rightExt = Math.max(0, target.col - source.right);
    if (downExt === 0 && rightExt === 0) {
      return null;
    }
    if (downExt >= rightExt) {
      return { top: source.top, left: source.left, right: source.right, bottom: target.row };
    }
    return { top: source.top, left: source.left, bottom: source.bottom, right: target.col };
  }

  updateFillPreview(): void {
    for (const cell of this.core.canvas.querySelectorAll('.fill-target')) {
      cell.classList.remove('fill-target');
    }
    const dest = this.fillDest();
    if (!dest || !this.core.filling) {
      return;
    }
    const { source } = this.core.filling;
    for (const cell of this.core.canvas.querySelectorAll<HTMLElement>('[data-row][data-col]')) {
      const span = spanOf(cell);
      if (spansMeet(span, dest) && !spansMeet(span, source)) {
        cell.classList.add('fill-target');
      }
    }
  }

  // ----- Range move (drag the selection to move it) -----

  /**
   * Start a range-move drag of `source`. `origin` is the cell the drag was
   * grabbed at, so the destination follows the pointer from there.
   */
  beginMove(tab: Tab, source: CellRange, origin: { row: number; col: number }, event: Event): void {
    this.core.editing.commitEditor();
    this.core.element.classList.remove('move-edge');
    this.core.movingRange = { source, origin, delta: { row: 0, col: 0 }, valid: false };
    this.updateMovePreview(tab);
    event.preventDefault();
    event.stopPropagation();
  }

  /**
   * The selected cell under a mouse event when the pointer sits on the
   * selection's outer border (see `onRangeEdge`), or null. Only RSF
   * worksheets can move ranges, and never while a cell is being edited.
   */
  moveEdgeHit(tab: Tab, event: MouseEvent): { row: number; col: number } | null {
    if (!isWorkbook(tab.doc) || this.core.editor !== null || tab.doc !== this.core.lastDoc) {
      return null;
    }
    const selected = this.core.state.selectedRange(tab);
    const range = selected && this.core.metrics.shownWithin(tab, selected);
    const cellEl = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-row][data-col]');
    if (!range || !cellEl) {
      return null;
    }
    const rect = cellEl.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) {
      return null; // not laid out (no geometry to measure the border against)
    }
    const span = spanOf(cellEl);
    const { top: row, left: col } = span;
    const point = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
    };
    return onRangeEdge(range, row, col, point, MOVE_EDGE_PX * this.core.metrics.zoomOf(tab), span)
      ? { row, col }
      : null;
  }

  /** The current move destination rectangle, or null when nothing is dragging. */
  private moveDest(): CellRange | null {
    if (!this.core.movingRange) {
      return null;
    }
    const { source, delta } = this.core.movingRange;
    return normalizeRange(
      { row: source.top + delta.row, col: source.left + delta.col },
      { row: source.bottom + delta.row, col: source.right + delta.col },
    );
  }

  /**
   * Repaint the drag preview: the moved rectangle at its proposed destination,
   * marked valid or invalid. The invalid state is conveyed by a distinct class
   * (and a `not-allowed` cursor), never by color alone. Validity is whether the
   * destination fits inside the worksheet and actually moves the cells.
   */
  updateMovePreview(tab: Tab): void {
    for (const cell of this.core.canvas.querySelectorAll(
      '.move-target, .move-target-invalid, .move-source',
    )) {
      cell.classList.remove('move-target', 'move-target-invalid', 'move-source');
    }
    const moving = this.core.movingRange;
    const dest = this.moveDest();
    if (!moving || !dest) {
      return;
    }
    const rows = tab.doc.rowCount;
    const cols = tab.doc.columnCount;
    const inBounds = dest.top >= 0 && dest.left >= 0 && dest.bottom < rows && dest.right < cols;
    const moved = moving.delta.row !== 0 || moving.delta.col !== 0;
    moving.valid = inBounds && moved;
    this.core.element.classList.toggle('moving-range', true);
    this.core.element.classList.toggle('move-invalid', !moving.valid);
    const source = moving.source;
    for (const cell of this.core.canvas.querySelectorAll<HTMLElement>('[data-row][data-col]')) {
      const span = spanOf(cell);
      if (spansMeet(span, source)) {
        cell.classList.add('move-source');
      }
      if (moved && spansMeet(span, dest)) {
        cell.classList.add(moving.valid ? 'move-target' : 'move-target-invalid');
      }
    }
  }

  /** Clear all move-preview styling and drag state. */
  private clearMoveState(): void {
    for (const cell of this.core.canvas.querySelectorAll(
      '.move-target, .move-target-invalid, .move-source',
    )) {
      cell.classList.remove('move-target', 'move-target-invalid', 'move-source');
    }
    this.core.element.classList.remove('moving-range', 'move-invalid');
    this.core.movingRange = null;
  }

  /** Abort a range-move drag without committing anything. */
  cancelMove(): void {
    if (this.core.movingRange) {
      this.clearMoveState();
    }
  }

  /** Commit a range-move drag on mouseup (runs the shared, confirmed command). */
  endMove(): void {
    const moving = this.core.movingRange;
    if (!moving) {
      return;
    }
    const tab = this.core.state.activeTab;
    const valid = moving.valid;
    const { source, delta } = moving;
    this.clearMoveState();
    if (valid && tab && tab.doc === this.core.lastDoc && (delta.row !== 0 || delta.col !== 0)) {
      void this.core.commands.moveRange(tab, source, delta.row, delta.col);
    }
  }

  // ----- Row/column move (a header's grip) -----

  /**
   * Point the row/column move at the boundary `to` (or null when the pointer
   * is off the grid) and repaint its preview: the moving rows/columns dashed,
   * and a bar on the edge where they would land. A drop back onto the moved
   * span itself is no move, so it shows no bar.
   */
  updateAxisMove(tab: Tab, to: number | null): void {
    const move = this.core.axisMove;
    if (!move) {
      return;
    }
    const valid = to !== null && (to < move.from || to > move.from + move.count);
    move.to = valid ? to : null;
    this.clearAxisMovePreview();
    const cols = move.axis === 'col';
    this.core.element.classList.add(cols ? 'moving-cols' : 'moving-rows');
    const length = cols ? tab.doc.columnCount : tab.doc.rowCount;
    // A boundary next to hidden rows or columns shows at the first one past them.
    const before = move.to === null ? null : this.core.metrics.nextShown(tab, move.axis, move.to, 1);
    const last = this.core.metrics.nextShown(tab, move.axis, length - 1, -1);
    const cells = this.core.element.querySelectorAll<HTMLElement>(
      cols ? '[data-col], [data-colhead]' : '[data-row][data-col], [data-rowhead]',
    );
    for (const cell of cells) {
      const index = Number(
        cols ? (cell.dataset.col ?? cell.dataset.colhead) : (cell.dataset.row ?? cell.dataset.rowhead),
      );
      if (index >= move.from && index < move.from + move.count) {
        cell.classList.add('axis-move-source');
      }
      if (before !== null) {
        if (index === before) {
          cell.classList.add('axis-drop-before');
        } else if (before === length && index === last) {
          cell.classList.add('axis-drop-after');
        }
      }
    }
  }

  private clearAxisMovePreview(): void {
    for (const cell of this.core.element.querySelectorAll(
      '.axis-move-source, .axis-drop-before, .axis-drop-after',
    )) {
      cell.classList.remove('axis-move-source', 'axis-drop-before', 'axis-drop-after');
    }
    this.core.element.classList.remove('moving-cols', 'moving-rows');
  }

  /** Abort a row/column move without changing anything. */
  cancelAxisMove(): void {
    if (this.core.axisMove) {
      this.clearAxisMovePreview();
      this.core.axisMove = null;
    }
  }

  /** Drop the moving rows/columns at the previewed boundary (mouseup). */
  endAxisMove(): void {
    const move = this.core.axisMove;
    if (!move) {
      return;
    }
    this.cancelAxisMove();
    const tab = this.core.state.activeTab;
    if (move.to !== null && tab && tab.doc === this.core.lastDoc) {
      this.core.commands.moveAxis(tab, move.axis, move.from, move.count, move.to);
    }
  }

  // ----- Pointer reference entry -----

  /** Reference text for a single cell or a rectangle (`A1` or `A1:B3`). */
  refText(anchor: { row: number; col: number }, cell: { row: number; col: number }): string {
    if (anchor.row === cell.row && anchor.col === cell.col) {
      return cellLabel(cell.row, cell.col);
    }
    const range = normalizeRange(anchor, cell);
    return `${cellLabel(range.top, range.left)}:${cellLabel(range.bottom, range.right)}`;
  }

  endRefDrag(): void {
    if (!this.core.refDrag) {
      return;
    }
    this.core.refDrag = null;
    this.core.state.formulaRefTarget?.endRef();
  }

  endFill(): void {
    const filling = this.core.filling;
    if (!filling) {
      return;
    }
    const dest = this.fillDest();
    const source = filling.source;
    const tab = this.core.state.activeTab;
    this.core.filling = null;
    this.core.fillArmed = null;
    for (const cell of this.core.canvas.querySelectorAll('.fill-target')) {
      cell.classList.remove('fill-target');
    }
    if (dest && tab && tab.doc === this.core.lastDoc) {
      void this.core.commands.applyFill(tab, source, dest);
    }
  }

  /** Abort a fill-handle drag without committing anything. */
  cancelFill(): void {
    if (!this.core.filling) {
      return;
    }
    this.core.filling = null;
    for (const cell of this.core.canvas.querySelectorAll('.fill-target')) {
      cell.classList.remove('fill-target');
    }
  }
}
