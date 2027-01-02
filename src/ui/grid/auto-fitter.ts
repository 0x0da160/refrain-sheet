// SPDX-License-Identifier: MIT
/**
 * Auto-fit column width from measured display values (see `autofit.ts` and
 * `autofit-measure.ts` for the planning and measurement).
 *
 * A collaborator of the grid (see `./core.ts`): it owns no state of its own
 * beyond what is declared here, and reaches shared grid state through
 * `this.core`.
 */
import { widthOfText } from '../../app/cell-measure';
import type { Tab } from '../../app/state';
import { headingLook, headingWithButtons } from '../../app/state/heading-row';
import { shownLook, shownValue } from '../../app/state/shown-look';
import { isWorkbook } from '../../core/editor-document';
import { t } from '../../app/i18n';
import { columnLabel } from '../../core/formula';
import { COL_WIDTH, MAX_COL_WIDTH, MIN_COL_WIDTH } from './geometry';
import { filterHeadingChrome, measureAutoFitColumns } from './autofit-measure';
import type { GridCore } from './core';

export class AutoFitter {
  /** The widths the last fit gave the columns of a tab: one a person changed since is no longer among them. */
  private readonly fitted = new WeakMap<Tab, Map<number, number>>();

  constructor(private readonly core: GridCore) {}

  /**
   * Auto-fit a column to the *measured* pixel width of its displayed values
   * (header included), each in the font, with the indent and turned as its
   * cell has it (`WrapLayout.buildWrapMeasurer`). Formula cells contribute their calculated display
   * values, never their hidden formula source. The result can be narrower or
   * wider than the current width — auto-fit both grows and shrinks, and no
   * measurement is cached across invocations (so edits, recalculation, font,
   * or locale changes are always reflected).
   *
   * Large sheets: all materialized (visible + overscan) rows are measured
   * plus an evenly spaced sample of off-screen rows (values are read from the
   * document — nothing extra is rendered). When the fit is based on a sample
   * the user is told so.
   */
  /**
   * Insert > Rows & Columns > Auto-Fit Column Width: fit every column
   * intersecting the current selection (whole-column selections, Select All,
   * or any cell range). Each column is measured independently, so columns
   * can shrink and grow on their own.
   */
  async autoFitSelectedColumns(): Promise<void> {
    const tab = this.core.state.activeTab;
    if (!tab) {
      return;
    }
    const range = this.core.state.selectedRange(tab);
    if (!range) {
      return;
    }
    const last = Math.max(0, tab.doc.columnCount - 1);
    const cols: number[] = [];
    for (let c = Math.max(0, range.left); c <= Math.min(range.right, last); c++) {
      cols.push(c);
    }
    await this.autoFitColumns(tab, cols);
  }

  /**
   * Auto-fit every column of `tab`, regardless of selection — used by the
   * "auto-fit on open" preference (see `getAutoFitOnOpen`) right after a file
   * finishes loading.
   */
  async autoFitAllColumns(tab: Tab): Promise<void> {
    const count = tab.doc.columnCount;
    if (count <= 0) {
      return;
    }
    const cols: number[] = [];
    for (let c = 0; c < count; c++) {
      cols.push(c);
    }
    await this.autoFitColumns(tab, cols);
  }

  /**
   * Auto-fit the given columns using the measured-displayed-width algorithm
   * (see `planAutoFit`) with each column's own header and values. Large
   * jobs (many columns × many sampled rows) run column-by-column with yields
   * to the browser, a "N of M columns" + percentage busy label, and abort
   * safety: if the tab or document changes mid-run, no width is applied at
   * all (widths change all-or-nothing, so a cancelled run leaves every column
   * untouched). Column widths are per-tab view state — never document
   * content — so auto-fit cannot modify CSV bytes and is not an undoable
   * document operation.
   */
  async autoFitColumns(tab: Tab, cols: number[], isQuiet = false): Promise<void> {
    if (cols.length === 0) {
      return;
    }
    const doc = tab.doc;
    const planned = measureAutoFitColumns({
      canvas: this.core.canvas,
      header: this.core.headerEl,
      tab,
      cols,
      measurer: this.core.wrap.buildWrapMeasurer(),
      look: isWorkbook(doc) ? shownLook(this.core.state, tab) : headingLook(doc),
      metrics: this.core.metrics,
      setBusy: (label, pct) => this.core.commands.setBusy(label, pct),
      shouldStop: () => this.core.state.activeTab !== tab || tab.doc !== doc,
    });
    // Only the canvas-measured plan is asynchronous; the DOM fallback is
    // applied in this same task (awaiting it would defer the new widths).
    const result = planned instanceof Promise ? await planned : planned;
    if (!result.completed || this.core.state.activeTab !== tab || tab.doc !== doc) {
      return; // aborted: apply nothing
    }
    // Apply every fitted width, then re-lay-out once. Measurements were taken
    // under the zoomed font, so normalize back to 100%-zoom storage units.
    let changed = false;
    const fitted = this.fitted.get(tab) ?? new Map<number, number>();
    this.fitted.set(tab, fitted);
    for (const [col, plan] of result.plans) {
      const w = Math.max(
        MIN_COL_WIDTH,
        Math.min(MAX_COL_WIDTH, Math.round(plan.width / this.core.metrics.zoomOf(tab))),
      );
      fitted.set(col, w);
      if (tab.colWidths[col] !== w) {
        tab.colWidths[col] = w;
        changed = true;
      }
    }
    if (changed) {
      this.relayout(tab);
    }
    const sampledPlans = isQuiet ? [] : [...result.plans.entries()].filter(([, plan]) => plan.sampled);
    if (sampledPlans.length === 1 && cols.length === 1) {
      const [col, plan] = sampledPlans[0];
      this.core.commands.notify(
        t('grid.autoFitSampled', { letter: columnLabel(col), n: plan.measuredRows }),
        'info',
      );
    } else if (sampledPlans.length > 0) {
      this.core.commands.notify(t('grid.autoFitSampledMulti', { n: sampledPlans.length }), 'info');
    }
  }

  /** Fit the columns again that are still as wide as the last fit made them, after their headings got other room. */
  async refitColumns(tab: Tab): Promise<void> {
    const widths = this.fitted.get(tab) ?? new Map<number, number>();
    const cols = [...widths].filter(([col, width]) => tab.colWidths[col] === width).map(([col]) => col);
    await this.autoFitColumns(tab, cols, true);
  }

  /**
   * Widen each column whose heading in the active filter's header row no
   * longer fits beside its filter button, so turning a filter on never cuts
   * a heading down to a letter or two; without a filter, the columns the rows
   * are ordered by, whose headings say so. Only widens, never narrows, and only
   * as far as the heading needs; like every column width this is per-tab
   * view state, never document content, and not an undo step.
   */
  fitFilterHeadings(tab: Tab): void {
    const { filter, sort } = tab.doc;
    const top = filter ? (filter.headerRow ? filter.top : null) : (headingWithButtons(tab.doc)?.row ?? null);
    if (top === null || this.core.state.activeTab !== tab) {
      return;
    }
    const cols = filter
      ? Array.from({ length: filter.right - filter.left + 1 }, (_, i) => filter.left + i)
      : (sort?.keys.slice(0, 1).map((key) => key.col) ?? []);
    const measurer = this.core.wrap.buildWrapMeasurer();
    if (!measurer) {
      return;
    }
    const zoom = this.core.metrics.zoomOf(tab);
    const chrome = filterHeadingChrome(this.core.canvas, measurer, zoom);
    const look = isWorkbook(tab.doc) ? shownLook(this.core.state, tab) : headingLook(tab.doc);
    let changed = false;
    for (const col of cols) {
      const text = shownValue(tab.doc, top, col);
      if (text === '') {
        continue;
      }
      const needed = Math.min(
        MAX_COL_WIDTH,
        Math.ceil((widthOfText(measurer, text, look?.(top, col) ?? null) + chrome) / zoom),
      );
      if (needed > (tab.colWidths[col] ?? COL_WIDTH)) {
        tab.colWidths[col] = needed;
        changed = true;
      }
    }
    if (changed) {
      this.relayout(tab);
    }
  }

  /** Lay the grid out again after column widths changed. */
  private relayout(tab: Tab): void {
    // New column widths change wrapping, so cached wrap heights are stale.
    this.core.renderer.invalidateRowHeights(tab);
    this.core.metrics.invalidateColOffsets(tab);
    this.core.window = null;
    this.core.renderer.render(tab);
  }
}
