// SPDX-License-Identifier: MIT
/**
 * Conditional row-height wrapping: measuring wrapped text, and the
 * off-screen, time-sliced pass that computes row heights for the whole
 * document without blocking the grid.
 *
 * A collaborator of the grid (see `./core.ts`): it owns no state of its own
 * beyond what is declared here, and reaches shared grid state through
 * `this.core`.
 */
import type { Tab } from '../../app/state';
import { mergesOf } from '../../app/state/merged-cells';
import { shownValue } from '../../app/state/shown-look';
import { isWorkbook } from '../../core/editor-document';
import type { CellStyle } from '../../core/workbook/cell/style';
import { mayNeedHeight } from '../../core/workbook/cell/tall-text';
import { heightForText, INDENT_WIDTH, lineHeightOf } from '../../core/workbook/cell/text-fit';
import { t } from '../../app/i18n';
import type { RowHeightIndex } from '../../core/row-height-index';
import { forEachIndexSliced } from '../../core/scheduler';
import { countVisualLines, rowHeightForLines, type WrapMeasure } from '../../core/text-wrap';
import { MAX_WRAP_LINES, WRAP_PASS_BUSY_ROWS } from './geometry';
import { pointsToPx } from '../../app/cell-fonts';
import { CellMeasurer, sheetFontOf } from '../../app/cell-measure';
import type { GridCore, RenderWindow } from './core';

/** What measures the text of cells, in the font each has and at the zoom they are drawn at. */
export interface GridMeasurer {
  /** In the font of the sheet. */
  measure: WrapMeasure;
  /** In the font of a cell. */
  for(style: CellStyle | null | undefined): WrapMeasure;
  /** The size of the font of a cell, px. */
  size(style: CellStyle | null | undefined): number;
  /** The width of a cell that is not for its text, px. */
  chrome: number;
}

export class WrapLayout {
  constructor(private readonly core: GridCore) {}

  /**
   * Test seam: install a deterministic text measurer so wrapping can be
   * exercised without a real 2D canvas (jsdom returns none). Pass null to
   * restore canvas-based measurement. Also clears cached heights so the next
   * render re-measures with the new measurer.
   */
  setTextMeasurer(measure: WrapMeasure | null): void {
    this.core.measurerOverride = measure;
    this.core.cachedMeasurer = null;
    this.core.wrapPassSig = null;
    this.core.metrics.clearRowHeights(this.core.state.tabs);
  }

  // ----- Conditional row-height wrapping -----

  /**
   * Build a text measurer + horizontal cell chrome for wrap measurement, or
   * null when no measurement is possible (no 2D canvas, e.g. jsdom, and no test
   * override). The measurer reports rendered pixel widths under the active
   * sheet font — wrapping is never decided from character or byte counts.
   */
  buildWrapMeasurer(): GridMeasurer | null {
    const fixed = this.core.measurerOverride;
    if (fixed) {
      const size = (style: CellStyle | null | undefined): number => pointsToPx(style?.fontSize ?? 9);
      return { measure: fixed, for: () => fixed, size, chrome: this.horizontalChrome() };
    }
    const sig = this.core.renderer.fontSignature();
    if (this.core.cachedMeasurer && this.core.cachedMeasurer.sig === sig) {
      return this.core.cachedMeasurer;
    }
    const cs = getComputedStyle(this.core.measureCell);
    const cells = CellMeasurer.of(sheetFontOf(cs), Number(cs.getPropertyValue('--sheet-zoom')) || 1);
    this.core.cachedMeasurer = cells && {
      sig,
      measure: cells.measure,
      for: (style) => cells.for(style),
      size: (style) => cells.size(style),
      chrome: this.horizontalChrome(),
    };
    return this.core.cachedMeasurer;
  }

  /** Horizontal chrome (padding + left/right borders) of a cell box, in px. */
  private horizontalChrome(): number {
    if (typeof getComputedStyle !== 'function') {
      return 0;
    }
    const cs = getComputedStyle(this.core.measureCell);
    const px = (v: string): number => {
      const n = Number.parseFloat(v);
      return Number.isFinite(n) ? n : 0;
    };
    return px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth);
  }

  /**
   * Measured pixel height of a data row: the tallest of its cells' wrapped
   * heights, each measured against that cell's own column width (a formula
   * cell contributes its displayed result). Only rows whose content genuinely
   * needs more than one visual line exceed the single-line height. Pinned
   * rows wrap like any other row, so the first row looks the same whether or
   * not it currently follows the scroll. Merged cells are measured against all
   * their columns; over several rows they have the room of those, and make no
   * row taller.
   */
  private computeRowHeight(tab: Tab, row: number, m: GridMeasurer): number {
    if (this.core.metrics.hiddenOf(tab)?.has(row)) {
      return 0; // hidden: the row's band collapses entirely
    }
    const sized = this.core.metrics.sizedRowH(tab, row);
    if (sized !== null) {
      return sized; // a height the person set wins over the wrapped one
    }
    const growing = this.editGrowthHeight(tab, row);
    if (growing !== null) {
      return growing; // the row being typed into is as tall as its text now is
    }
    const doc = tab.doc;
    const merges = mergesOf(tab);
    const isPart = (c: number): boolean => {
      const block = merges.at(row, c);
      return block !== null && (block.left !== c || block.bottom > block.top);
    };
    const styles = isWorkbook(doc) ? doc.activeSheet.rowStyles(row) : undefined;
    let tallest = 0;
    for (const [c, style] of styles ?? []) {
      if ((this.core.state.wrapCells || mayNeedHeight(style)) && !isPart(c)) {
        tallest = Math.max(tallest, this.heightOfCell(tab, row, c, style, m));
      }
    }
    const fields = this.core.state.wrapCells ? doc.fieldCount(row) : 0;
    let maxLines = 1;
    for (let c = 0; c < fields; c++) {
      if (styles?.has(c) || isPart(c)) {
        continue;
      }
      const contentWidth = this.core.metrics.cellWidth(tab, row, c) - m.chrome;
      const lines = countVisualLines(shownValue(doc, row, c), m.measure, contentWidth, MAX_WRAP_LINES);
      if (lines > maxLines && !this.isNumber(tab, row, c)) {
        maxLines = lines;
      }
      if (maxLines >= MAX_WRAP_LINES) {
        break;
      }
    }
    const height = rowHeightForLines(
      maxLines,
      this.core.metrics.rowH(tab),
      this.core.metrics.wrapLineH(tab),
      this.core.metrics.wrapPad(tab),
    );
    return Math.max(height, tallest);
  }

  /** Whether a cell of a worksheet holds a number, which never goes on in the next line. */
  private isNumber({ doc }: Tab, row: number, col: number): boolean {
    return isWorkbook(doc) && doc.evaluateCell(row, col).type === 'number';
  }

  /** The height a cell with a look of its own needs, or 0 when one row of the usual height is enough. */
  private heightOfCell(tab: Tab, row: number, col: number, style: CellStyle, m: GridMeasurer): number {
    const { metrics, state } = this.core;
    const zoom = metrics.zoomOf(tab);
    const indent = (style.indent ?? 0) * INDENT_WIDTH * zoom;
    return heightForText(shownValue(tab.doc, row, col), style, {
      width: metrics.cellWidth(tab, row, col) - m.chrome - indent,
      line: this.lineHeight(tab, style, m),
      usualLine: metrics.wrapLineH(tab),
      pad: metrics.wrapPad(tab),
      wraps: state.wrapCells,
      maxLines: MAX_WRAP_LINES,
      measure: m.for(style),
      size: m.size(style),
      zoom,
      isNumber: () => this.isNumber(tab, row, col),
    });
  }

  /** The height of a line of text in a cell with this look, px. */
  lineHeight(tab: Tab, style: CellStyle, m: GridMeasurer): number {
    return lineHeightOf(style, this.core.metrics.wrapLineH(tab), (format) => m.size(format));
  }

  /** Whether the rows of the active sheet are as tall as their text: it wraps, or a cell of it may need more. */
  measuresRows(tab: Tab): boolean {
    const sheet = isWorkbook(tab.doc) ? tab.doc.activeSheet : null;
    return this.core.state.wrapCells || (sheet !== null && sheet.hasTallText && sheet.paper === undefined);
  }

  /**
   * The pixel height of the row being edited while its text takes several
   * visual lines (see `EditSession.updateEditGrowth`), or null when this row
   * is not growing. It is taken whether or not wrapping is on: the growth is
   * the text being typed, not a measurement of the committed value.
   */
  editGrowthHeight(tab: Tab, row: number): number | null {
    const grow = this.core.editGrowth;
    if (grow === null || grow.doc !== tab.doc || grow.row !== row) {
      return null;
    }
    return rowHeightForLines(
      grow.lines,
      this.core.metrics.rowH(tab),
      this.core.metrics.wrapLineH(tab),
      this.core.metrics.wrapPad(tab),
    );
  }

  /**
   * Put the growing row's height into the index. The no-measurement path clears
   * the index before `render` lays out, so the growth is seeded after that, the
   * same way the rows a person sized are. A height the person set still wins.
   */
  seedEditGrowth(tab: Tab, idx: RowHeightIndex): void {
    const grow = this.core.editGrowth;
    if (grow === null || grow.doc !== tab.doc || this.core.metrics.sizedRowH(tab, grow.row) !== null) {
      return;
    }
    const px = this.editGrowthHeight(tab, grow.row);
    if (px !== null) {
      idx.set(this.core.state.sortSlot(tab, grow.row), px);
    }
  }

  /** Measure every row of the current window into the index (bumps the version on any change). */
  measureWindowRows(tab: Tab, win: RenderWindow, m: GridMeasurer, idx: RowHeightIndex): void {
    let changed = false;
    // The pinned rows are on screen too, above the scrolled window.
    const slots = [...this.core.metrics.pinnedSlots(tab)];
    for (let slot = win.rowStart; slot < win.rowEnd; slot++) {
      slots.push(slot);
    }
    for (const slot of slots) {
      const row = this.core.metrics.docRowOf(tab, slot);
      if (idx.set(slot, this.computeRowHeight(tab, row, m))) {
        changed = true;
      }
    }
    if (changed) {
      this.core.metrics.heightsVersion += 1;
    }
  }

  /** Stable identifier for a document object (so a pass restarts on a new doc). */
  private docToken(doc: unknown): number {
    let id = this.core.docIds.get(doc as object);
    if (id === undefined) {
      id = this.core.nextDocId++;
      this.core.docIds.set(doc as object, id);
    }
    return id;
  }

  /** Signature the off-screen wrap pass is keyed to (font/locale/dims/doc). */
  private layoutToken(tab: Tab): string {
    const s = this.core.renderer.layoutSignature(tab);
    const hiddenToken = s.hidden ? this.docToken(s.hidden) : 0;
    return `${this.docToken(tab.doc)}|${s.rows}x${s.cols}|${s.wrap}|${s.font}|${s.sticky}|${s.locale}|${s.zoom}|${hiddenToken}|${this.docToken(s.merges)}`;
  }

  /**
   * Start (once) an incremental pass that measures every off-screen row's
   * height in cooperative time slices, so the scroll extent and off-screen
   * offsets become exact without a synchronous full-document loop. Idempotent
   * per layout: it no-ops while a pass for the same signature is already
   * running or finished, and restarts when the document, dimensions, font,
   * locale, or wrap mode change (which invalidate cached heights).
   */
  scheduleWrapPass(tab: Tab, m: GridMeasurer): void {
    const sig = this.layoutToken(tab);
    if (this.core.wrapPassSig === sig) {
      return;
    }
    this.core.wrapPassSig = sig;
    void this.runWrapPass(tab, m, sig);
  }

  private async runWrapPass(tab: Tab, m: GridMeasurer, sig: string): Promise<void> {
    const doc = tab.doc;
    const idx = this.core.metrics.heightIndex(tab);
    const startRow = this.core.metrics.scrollRowBase(tab);
    const total = doc.rowCount;
    const scrollRows = total - startRow;
    const large = scrollRows > WRAP_PASS_BUSY_ROWS;
    const current = () =>
      this.core.state.activeTab === tab &&
      tab.doc === doc &&
      this.measuresRows(tab) &&
      this.core.wrapPassSig === sig;
    let dirty = false;
    if (large) {
      this.core.commands.setBusy(t('loading.wrapMeasure', { done: 0, total, pct: 0 }), 0);
    }
    try {
      const ok = await forEachIndexSliced(
        total,
        (slot) => {
          const row = this.core.metrics.docRowOf(tab, slot);
          if (idx.set(slot, this.computeRowHeight(tab, row, m))) {
            dirty = true;
          }
        },
        {
          onProgress: (done) => {
            if (dirty) {
              this.core.metrics.heightsVersion += 1;
              this.core.renderer.updateScrollExtent(tab);
              dirty = false;
            }
            if (large) {
              const pct = Math.floor((done / total) * 100);
              this.core.commands.setBusy(t('loading.wrapMeasure', { done, total, pct }), pct);
            }
          },
          shouldStop: () => !current(),
        },
      );
      if (!ok || !current()) {
        return;
      }
    } finally {
      if (large) {
        this.core.commands.setBusy(null);
      }
    }
    // Re-lay-out once so every rendered row sits at its final measured height.
    if (dirty) {
      this.core.metrics.heightsVersion += 1;
    }
    if (!this.core.element.ownerDocument.defaultView) {
      // The element's document was detached from its view: skip the pointless
      // re-layout. NOTE this does NOT catch a torn-down test environment —
      // `ownerDocument.defaultView` stays truthy there while the *global*
      // `document` disappears. `render` itself carries that guard.
      return;
    }
    this.core.window = null;
    this.core.renderer.render(tab);
  }
}
