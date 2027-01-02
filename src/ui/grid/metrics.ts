// SPDX-License-Identifier: MIT
import { isCsv, isWorkbook } from '../../core/editor-document';
import { isPhoneWidth } from '../../app/phone-layout';
import type { AppState, Tab } from '../../app/state';
import { headingOf, shownHeading } from '../../app/state/heading-row';
import { hiddenSpansOf, unseenCols, unseenRows } from '../../app/state/hidden-lines';
import { mergesOf } from '../../app/state/merged-cells';
import { xlsxViewOf } from '../../app/state/xlsx-view';
import { getRowSpacing, ROW_SPACINGS } from '../../app/table-view';
import type { CellRange } from '../../core/clipboard';
import { ColOffsetIndex } from '../../core/col-offset-index';
import { RowHeightIndex } from '../../core/row-height-index';
import { type CellEdges, edgesPast } from '../../core/workbook/hidden-lines';
import { type RowHeights, withRowHeights } from '../../core/workbook/row-heights';
import type { SheetSort } from '../../core/workbook/sort';
import type { Worksheet } from '../../core/workbook/worksheet';
import type { Around } from './range-outline';
import { drawnGroups } from './group-marks';
import {
  CELL_TEXT_SIZE,
  COL_WIDTH,
  GROUP_LANE,
  GROUP_LANE_TOUCH,
  MIN_ROW_HEAD_WIDTH,
  PHONE_CELL_TEXT_SIZE,
  ROW_HEAD_WIDTH,
  ROW_HEIGHT,
  WRAP_LINE_HEIGHT,
  WRAP_VERTICAL_PAD,
} from './geometry';

/** A digit's width against the size of the text, in the widest of the fonts a sheet can have. */
const DIGIT_EM = 0.66;
/** A cell's padding on both sides and its line, at 100% zoom. */
const HEAD_PADDING = 13;
/** The most rows of notes above a heading that follow the scroll with it: more would leave little room for the table. */
const MAX_NOTES_ABOVE_HEADING = 3;
/** The button on a row number next to hidden rows (`.head-hidden` in grid.css), and a gap. */
const HIDDEN_MARK_ROOM = 20;

/** Cached column-offset index plus the state it was built from, for invalidation. */
interface ColOffsetCache {
  index: ColOffsetIndex;
  zoom: number;
  columnCount: number;
  /** Reference to the `colWidths` array the index was built from — a resize
   *  mutates that array in place, so an explicit invalidation call is also
   *  required (see `invalidateColOffsets`); this reference check catches the
   *  cases where a new array is assigned instead (e.g. restoring a tab). */
  widths: number[];
  /** The grid-paper square the index was built for (undefined: not paper). */
  paper: number | undefined;
  /** The hidden columns the index was built without. */
  hidden: ReadonlySet<number> | null;
}

/**
 * The grid's pixel metrics and pinned-pane layout, with the per-document
 * caches behind them (row-height index, column-offset index).
 *
 * All pixel metrics are zoom-aware: the tab's zoom percent scales the default
 * row height, header width, wrap line height, and column widths. Column
 * widths are *stored* at 100% zoom (per-tab session state; persisted by RSF
 * documents) and only *rendered* scaled, so a saved width means the same
 * thing at every zoom level.
 *
 * Owned by `Grid`; `element` is the grid's scrolling container, read only for
 * its client size (how many pinned rows/columns fit).
 */
export class GridMetrics {
  /**
   * Variable row heights keyed by the *document* object (empty/uniform unless
   * wrapping grows rows). Keying by the document means a replaced document
   * (convert/save/reopen) automatically starts from a fresh, correct index.
   */
  private readonly rowHeights = new WeakMap<object, RowHeightIndex>();
  /** Bumped whenever any row height changes, so the render window rebuilds. */
  heightsVersion = 0;
  /**
   * Cached column-offset prefix sum, keyed by document. Built lazily and
   * reused across every scroll/render until a resize, autofit, zoom, or
   * column-count change invalidates it — rebuilding from scratch on every
   * scroll would make horizontal scroll cost scale with total column count
   * instead of the visible window.
   */
  private readonly colOffsets = new WeakMap<object, ColOffsetCache>();
  /** Default row height the row-height index was built with (a grid-paper sheet's differs), per document. */
  private readonly indexBase = new WeakMap<object, number>();
  /** Zoom the row-height index was built for, per document. */
  private readonly indexZoom = new WeakMap<object, number>();
  /** Hidden-row snapshot the row-height index was seeded with, per document. */
  private readonly indexHidden = new WeakMap<object, ReadonlySet<number> | null>();
  /** Active sort the row-height index was built against, per document. */
  private readonly indexSort = new WeakMap<object, SheetSort | null>();
  /** Set row heights the row-height index was built with, per document. */
  private readonly indexSized = new WeakMap<object, RowHeights | null>();
  /** The size of the view while a render holds it (see {@link holdingView}), else null. */
  private view: { width: number; height: number } | null = null;
  /** A row whose edge is dragged: its height now, and with it those of the sheet, which has none of it yet. */
  private rowDrag: { tab: Tab; sheet: Worksheet; row: number; height: number; heights: RowHeights } | null =
    null;

  /**
   * @param onIndexReset called whenever a row-height index is rebuilt from
   *   scratch (zoom, filter, or sort change), so the grid re-measures wrapped
   *   heights.
   */
  constructor(
    private readonly state: AppState,
    private readonly element: HTMLElement,
    private readonly onIndexReset: () => void,
  ) {}

  /**
   * Run `draw` with the size of the view as it is now. How many rows and
   * columns stay pinned depends on that size, and every row drawn asks for it:
   * read anew between two writes, it has the browser lay out the page each time.
   */
  holdingView(draw: () => void): void {
    const outer = this.view;
    this.view ??= this.viewSize();
    try {
      draw();
    } finally {
      this.view = outer;
    }
  }

  /** The size of the scrolling container without its scrollbars, px. */
  private viewSize(): { width: number; height: number } {
    return this.view ?? { width: this.element.clientWidth, height: this.element.clientHeight };
  }

  /** Drop every measured row height (the text measurer changed). */
  clearRowHeights(tabs: readonly Tab[]): void {
    for (const tab of tabs) {
      this.rowHeights.get(tab.doc)?.clear();
    }
    this.heightsVersion += 1;
  }

  // All pixel metrics are zoom-aware: the tab's zoom percent scales the
  // default row height, header width, wrap line height, and column widths.
  // Column widths are *stored* at 100% zoom (per-tab session state; persisted
  // by RSF documents) and only *rendered* scaled, so a saved width means the
  // same thing at every zoom level.

  /** The active tab's zoom factor (1 = 100%). */
  zoomOf(tab: Tab): number {
    return (tab.zoom || 100) / 100;
  }

  /** The rows not shown, by the active filter or by hand (null for none). */
  hiddenOf(tab: Tab): ReadonlySet<number> | null {
    return unseenRows(this.state, tab);
  }

  /** The columns `from` up to `to` (not included) that are shown, in order. */
  shownCols(tab: Tab, from: number, to: number): number[] {
    const hidden = unseenCols(tab);
    const cols: number[] = [];
    for (let col = from; col < to; col++) {
      if (!hidden?.has(col)) {
        cols.push(col);
      }
    }
    return cols;
  }

  /** Whether any of the cell at `row`, `col`, or of the merged cells it is in, is shown. */
  isShown(tab: Tab, row: number, col: number): boolean {
    const block = mergesOf(tab).at(row, col) ?? { top: row, left: col, bottom: row, right: col };
    return this.shownWithin(tab, block) !== null;
  }

  /** `range` from its first shown row and column to its last ones, or null when none of it is shown. */
  shownWithin(tab: Tab, range: CellRange): CellRange | null {
    const rows = this.hiddenOf(tab);
    const cols = unseenCols(tab);
    if (!rows && !cols) {
      return range;
    }
    let { top, left, bottom, right } = range;
    while (top <= bottom && rows?.has(top)) top += 1;
    while (top <= bottom && rows?.has(bottom)) bottom -= 1;
    while (left <= right && cols?.has(left)) left += 1;
    while (left <= right && cols?.has(right)) right -= 1;
    return top <= bottom && left <= right ? { top, left, bottom, right } : null;
  }

  /** The first shown row or column from `line` on, or back from it (`step` -1): the count, or -1, when there is none. */
  nextShown(tab: Tab, axis: 'row' | 'col', line: number, step: 1 | -1): number {
    const hidden = axis === 'row' ? this.hiddenOf(tab) : unseenCols(tab);
    let next = line;
    while (hidden?.has(next)) next += step;
    return next;
  }

  /** The first shown row and column on each side of `range` (see {@link Around}). */
  shownAround(tab: Tab, { top, left, bottom, right }: CellRange): Around {
    return {
      before: { row: this.nextShown(tab, 'row', top - 1, -1), col: this.nextShown(tab, 'col', left - 1, -1) },
      after: {
        row: this.nextShown(tab, 'row', bottom + 1, 1),
        col: this.nextShown(tab, 'col', right + 1, 1),
      },
    };
  }

  /** What a cell, or the block of merged cells `span`, borders on once the hidden rows and columns are left out. */
  edgesOf(tab: Tab, span: CellRange): CellEdges {
    return edgesPast(span, hiddenSpansOf(tab, 'row'), hiddenSpansOf(tab, 'col'));
  }

  /**
   * The document row whose content belongs at display slot `row`. Identity
   * when nothing is sorted — see `AppState.docRow`/`core/workbook/sort.ts`.
   */
  docRowOf(tab: Tab, row: number): number {
    return this.state.docRow(tab, row);
  }

  /** The active sheet's square side when it is grid paper (px at 100%), else undefined. */
  paperOf(tab: Tab): number | undefined {
    return isWorkbook(tab.doc) ? tab.doc.activeSheet.paper : undefined;
  }

  /**
   * Put the heights no measuring changes into `index`: the rows the person
   * sized, and 0 for the rows that are hidden.
   */
  seedFixedHeights(tab: Tab, index: RowHeightIndex): void {
    for (const [row, px] of this.sizedOf(tab) ?? []) {
      if (row < tab.doc.rowCount) {
        index.set(this.state.sortSlot(tab, row), Math.round(px * this.zoomOf(tab)));
      }
    }
    for (const row of this.hiddenOf(tab) ?? []) {
      index.set(this.state.sortSlot(tab, row), 0);
    }
  }

  /** The row heights a person set on the active sheet (doc row → px at 100%), or null for none. */
  sizedOf(tab: Tab): RowHeights | null {
    const sheet = isWorkbook(tab.doc) ? tab.doc.activeSheet : null;
    if (!sheet || sheet.paper !== undefined) {
      return null;
    }
    const heights = this.rowDrag?.sheet === sheet ? this.rowDrag.heights : sheet.rowHeights;
    return heights.size > 0 ? heights : null;
  }

  /**
   * Show document row `row` at `px` (at 100% zoom) while its edge is dragged,
   * without telling the sheet. The other rows keep the height they were
   * measured at. False when it is that high already.
   */
  dragRowHeight(tab: Tab, row: number, px: number): boolean {
    if (!isWorkbook(tab.doc)) {
      return false;
    }
    const sheet = tab.doc.activeSheet;
    const index = this.heightIndex(tab);
    const heights = withRowHeights(sheet.rowHeights, [row], px);
    const height = heights.get(row)!;
    if ((this.sizedOf(tab)?.get(row) ?? null) === height) {
      return false;
    }
    this.rowDrag = { tab, sheet, row, height, heights };
    index.set(this.state.sortSlot(tab, row), Math.round(height * this.zoomOf(tab)));
    this.indexSized.set(tab.doc, heights);
    this.heightsVersion += 1;
    return true;
  }

  /**
   * The edge of a row was let go: have `commit` give the sheet the height it
   * is shown at, or with null forget that height.
   */
  endRowDrag(commit: ((tab: Tab, row: number, height: number) => void) | null): void {
    const drag = this.rowDrag;
    if (drag && commit && isWorkbook(drag.tab.doc) && drag.tab.doc.activeSheet === drag.sheet) {
      commit(drag.tab, drag.row, drag.height);
      // The same heights as those shown, in a map of the sheet's own: no row has to be measured again.
      if (this.indexSized.get(drag.tab.doc) === drag.heights) {
        this.indexSized.set(drag.tab.doc, drag.sheet.rowHeights);
      }
    }
    this.rowDrag = null;
  }

  /** A document row's set height in on-screen px, or null when it has none. */
  sizedRowH(tab: Tab, row: number): number | null {
    const px = this.sizedOf(tab)?.get(row);
    return px === undefined ? null : Math.round(px * this.zoomOf(tab));
  }

  /** Zoomed default (single-line) row height in px; on grid paper, one square. */
  rowH(tab: Tab): number {
    // A worksheet keeps the heights of its rows, and its shapes and pictures stand on them.
    const usual = isWorkbook(tab.doc) ? ROW_HEIGHT : ROW_SPACINGS[getRowSpacing()];
    return Math.round((this.paperOf(tab) ?? usual) * this.zoomOf(tab));
  }

  /** Zoomed wrapped-line box height in px. */
  wrapLineH(tab: Tab): number {
    return Math.round(WRAP_LINE_HEIGHT * this.zoomOf(tab));
  }

  /** Zoomed vertical padding around wrapped lines in px. */
  wrapPad(tab: Tab): number {
    return Math.round(WRAP_VERTICAL_PAD * this.zoomOf(tab));
  }

  /** Zoomed width of a level of groups in px. */
  groupLane(tab: Tab): number {
    const isTouch = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;
    return Math.round((isTouch ? GROUP_LANE_TOUCH : GROUP_LANE) * this.zoomOf(tab));
  }

  /** The room beside the row numbers, or over the column letters, for groups. */
  groupRoom(tab: Tab, axis: 'row' | 'col'): number {
    const levels = drawnGroups(tab, axis)?.levels.length ?? 0;
    return levels === 0 ? 0 : levels * this.groupLane(tab);
  }

  /**
   * Zoomed row-header width in px: what the last row's number needs (design
   * system D-101), with room beside it for the button of the rows hidden by
   * hand, and the groups.
   */
  headW(tab: Tab): number {
    const zoom = this.zoomOf(tab);
    const text = Math.max(CELL_TEXT_SIZE * zoom, isPhoneWidth() ? PHONE_CELL_TEXT_SIZE : 0);
    const digits = String(tab.doc.rowCount).length;
    const numbers = Math.max(MIN_ROW_HEAD_WIDTH * zoom, HEAD_PADDING * zoom + digits * DIGIT_EM * text);
    const widest = ROW_HEAD_WIDTH * (text / CELL_TEXT_SIZE);
    const hiddenMark = hiddenSpansOf(tab, 'row').length > 0 ? HIDDEN_MARK_ROOM : 0;
    return Math.round(Math.min(numbers, widest)) + hiddenMark + this.groupRoom(tab, 'row');
  }

  /** Height of the column header in px: a single line, and the groups over it. */
  headH(tab: Tab): number {
    return this.rowH(tab) + this.groupRoom(tab, 'col');
  }

  /**
   * The per-tab row-height index (created lazily; uniform until wrapping
   * grows a row or a filter hides one). It is keyed by **display slot**, not
   * document row: with an active sort, slot `i`'s height is the wrapped
   * height of whatever document row `docRowOf(tab, i)` currently shows there
   * (see `measureWindowRows`/`runWrapPass`), so scroll offsets are always
   * computed in the order rows are actually stacked on screen. Rows hidden
   * by the active filter or by hand are seeded with height 0, so the
   * virtualization offsets, scroll extent, and hit testing collapse them
   * without any per-frame filtering work, and without ever materializing DOM
   * for them.
   */
  heightIndex(tab: Tab): RowHeightIndex {
    let index = this.rowHeights.get(tab.doc);
    const hidden = this.hiddenOf(tab);
    const sort = tab.doc.sort;
    if (
      !index ||
      this.indexZoom.get(tab.doc) !== tab.zoom ||
      this.indexBase.get(tab.doc) !== this.rowH(tab) ||
      this.indexHidden.get(tab.doc) !== hidden ||
      this.indexSort.get(tab.doc) !== sort ||
      this.indexSized.get(tab.doc) !== this.sizedOf(tab)
    ) {
      // A zoom, filter, or sort change invalidates every cached height (the
      // uniform default and any wrapped measurements — a sort change moves
      // which document row's content each slot's height came from), so the
      // index starts fresh.
      index = new RowHeightIndex(this.rowH(tab));
      this.seedFixedHeights(tab, index);
      this.rowHeights.set(tab.doc, index);
      this.indexZoom.set(tab.doc, tab.zoom);
      this.indexBase.set(tab.doc, this.rowH(tab));
      this.indexHidden.set(tab.doc, hidden ?? null);
      this.indexSort.set(tab.doc, sort);
      this.indexSized.set(tab.doc, this.sizedOf(tab));
      this.onIndexReset(); // re-measure wrapped heights for the new state
      this.heightsVersion += 1;
    }
    return index;
  }

  /**
   * Display slots `[0, n)` that stay pinned below the column header (the
   * sticky first row, or every row above a freeze-at-selection point). With
   * nothing frozen, the first row still follows the scroll on its own (see
   * `autoPinnedRow`), but for one of a CSV file that names no columns, and for
   * a `.xlsx` file, which says itself what is frozen. A frozen area whose rows are all hidden by the active
   * filter pins nothing (pinning them would show rows the filter hides).
   */
  frozenRowCount(tab: Tab): number {
    const frozen = this.state.frozenPanes(tab).rows;
    const usual = this.rowsToHeading(tab);
    if (frozen === 0 && (xlsxViewOf(tab.doc) || (isCsv(tab.doc) && !headingOf(tab.doc)))) {
      return 0;
    }
    if (frozen === 0 && usual === 1 && (!this.firstRowHasValues(tab) || this.firstRowIsJoined(tab))) {
      return 0; // an empty first row has nothing worth following the scroll
    }
    let n = frozen > 0 ? frozen : usual;
    // Keep at least one scrollable row on screen: a freeze point far down the
    // sheet pins only as many rows as fit (never measured without a layout).
    const viewH = this.viewSize().height;
    if (viewH > 0) {
      n = Math.min(n, Math.max(1, Math.floor(viewH / this.rowH(tab)) - 2));
    }
    return n > 0 && this.pinnedSlots(tab, n).length > 0 ? n : 0;
  }

  /** How many rows follow the scroll while none is frozen: the first, or all down to a heading close below it. */
  private rowsToHeading(tab: Tab): number {
    const row = shownHeading(tab.doc)?.row ?? 0;
    return row <= MAX_NOTES_ABOVE_HEADING && this.docRowOf(tab, row) === row ? row + 1 : 1;
  }

  /** Whether the first displayed row has any non-empty cell (the automatic pin's condition). */
  private firstRowHasValues(tab: Tab): boolean {
    const doc = tab.doc;
    if (doc.rowCount === 0) {
      return false;
    }
    const row = this.docRowOf(tab, 0);
    const fields = doc.fieldCount(row);
    for (let c = 0; c < fields; c++) {
      if (doc.getValue(row, c) !== '') {
        return true;
      }
    }
    return false;
  }

  /** Whether merged cells join the first displayed row to the next: on its own it would show only their top. */
  private firstRowIsJoined(tab: Tab): boolean {
    const row = this.docRowOf(tab, 0);
    return mergesOf(tab).ranges.some(({ top, bottom }) => top <= row && bottom > row);
  }

  /**
   * Whether the pinned first row is only the automatic one (no row frozen by
   * the user): it looks like an ordinary row, with no boundary rule.
   */
  autoPinnedRow(tab: Tab): boolean {
    return this.state.frozenPanes(tab).rows === 0;
  }

  /** Pinned-row count, negated for the automatic first row (a layout-signature input). */
  rowPinSignature(tab: Tab): number {
    const n = this.frozenRowCount(tab);
    return this.autoPinnedRow(tab) ? -n : n;
  }

  /** The shown display slots among the first `n`. */
  pinnedSlots(tab: Tab, n = this.frozenRowCount(tab)): number[] {
    const hidden = this.hiddenOf(tab);
    const slots: number[] = [];
    for (let slot = 0; slot < n; slot++) {
      if (!hidden?.has(this.docRowOf(tab, slot))) {
        slots.push(slot);
      }
    }
    return slots;
  }

  /** First display slot of the scrolling region. */
  scrollRowBase(tab: Tab): number {
    return this.frozenRowCount(tab);
  }

  /** The uppermost row that is wholly in the scrolling region now. */
  firstRowInView(tab: Tab): number {
    const index = this.heightIndex(tab);
    const base = index.offsetOf(this.scrollRowBase(tab));
    const rows = tab.doc.rowCount;
    const at = index.rowAtOffset(base + this.element.scrollTop, rows);
    const isCut = index.offsetOf(at) < base + this.element.scrollTop;
    return this.docRowOf(tab, Math.min(isCut ? at + 1 : at, rows - 1));
  }

  /** Height of the sticky overlays: the column header plus the pinned rows. */
  overlayHeight(tab: Tab): number {
    return this.headH(tab) + this.pinnedHeight(tab);
  }

  /** Total height of the pinned rows (each at its own, possibly wrapped, height). */
  pinnedHeight(tab: Tab): number {
    const idx = this.heightIndex(tab);
    let h = 0;
    for (const slot of this.pinnedSlots(tab)) {
      h += idx.heightOf(slot);
    }
    return h;
  }

  /** Columns `[0, n)` that stay pinned right of the row numbers. */
  frozenColCount(tab: Tab): number {
    const n = this.state.frozenPanes(tab).cols;
    if (n <= 1) {
      return n; // asked for every row drawn: do not make the browser lay the page out for it
    }
    // Like rows: pin only as many columns as leave one scrollable column.
    const viewW = this.viewSize().width - this.headW(tab);
    if (viewW <= 0) {
      return n;
    }
    let fit = 1;
    while (fit < n && this.colOffset(tab, fit + 1) + COL_WIDTH * this.zoomOf(tab) <= viewW) {
      fit += 1;
    }
    return fit;
  }

  /** First document column of the horizontally scrolling region. */
  scrollColBase(tab: Tab): number {
    return this.frozenColCount(tab);
  }

  /** Width of the pinned columns (not counting the row-number column). */
  frozenColsWidth(tab: Tab): number {
    return this.colOffset(tab, this.frozenColCount(tab));
  }

  /**
   * Width of the sticky horizontal overlay (row headers + pinned columns)
   * that the scrollable column region starts after.
   */
  overlayWidth(tab: Tab): number {
    return this.headW(tab) + this.frozenColsWidth(tab);
  }

  /** Rendered pixel width of a column (per-tab override or default, zoomed; on grid paper, one square; hidden, 0). */
  colWidth(tab: Tab, col: number): number {
    if (unseenCols(tab)?.has(col)) {
      return 0;
    }
    const paper = this.paperOf(tab);
    const w = paper ?? tab.colWidths[col];
    return Math.round((w && w > 0 ? w : COL_WIDTH) * this.zoomOf(tab));
  }

  /** Rendered pixel width of a cell: its column's, or all the columns of the merged cells it shows. */
  cellWidth(tab: Tab, row: number, col: number): number {
    const block = mergesOf(tab).at(row, col);
    return block
      ? this.colOffset(tab, block.right + 1) - this.colOffset(tab, block.left)
      : this.colWidth(tab, col);
  }

  /** The height of the cell at `row`, `col`, that of the merged block it starts in one. */
  cellHeight(tab: Tab, row: number, col: number): number {
    const block = mergesOf(tab).at(row, col);
    const slot = this.state.sortSlot(tab, row);
    const index = this.heightIndex(tab);
    return block ? index.rangeHeight(slot, slot + block.bottom - block.top + 1) : index.heightOf(slot);
  }

  /**
   * The column-offset index for `tab`, rebuilding it only when the widths
   * array, zoom, column count, or hidden columns it was built from have
   * changed since the last call.
   */
  colOffsetIndex(tab: Tab): ColOffsetIndex {
    const cached = this.colOffsets.get(tab.doc);
    const columnCount = tab.doc.columnCount;
    if (
      cached &&
      cached.zoom === tab.zoom &&
      cached.widths === tab.colWidths &&
      cached.columnCount === columnCount &&
      cached.paper === this.paperOf(tab) &&
      cached.hidden === unseenCols(tab)
    ) {
      return cached.index;
    }
    const index = new ColOffsetIndex(columnCount, (c) => this.colWidth(tab, c));
    this.colOffsets.set(tab.doc, {
      index,
      zoom: tab.zoom,
      columnCount,
      widths: tab.colWidths,
      paper: this.paperOf(tab),
      hidden: unseenCols(tab),
    });
    return index;
  }

  /**
   * Drop the cached column-offset index for `tab`'s document (used after a
   * resize or autofit mutates `colWidths` in place, which the cache's
   * reference check alone would not catch).
   */
  invalidateColOffsets(tab: Tab): void {
    this.colOffsets.delete(tab.doc);
  }

  /** X offset (from the first column) of column `col`, i.e. the summed widths before it. */
  colOffset(tab: Tab, col: number): number {
    return this.colOffsetIndex(tab).offsetOf(col);
  }

  totalColsWidth(tab: Tab): number {
    return this.colOffsetIndex(tab).totalWidth;
  }

  totalWidth(tab: Tab): number {
    return this.headW(tab) + this.totalColsWidth(tab);
  }
}
