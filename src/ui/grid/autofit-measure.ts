// SPDX-License-Identifier: MIT
/**
 * The measuring half of column auto-fit: read the rendered cells' font and box
 * metrics and plan each column's width ({@link planAutoFitColumns}). Applying
 * the widths stays with the `Grid` class (`./index.ts`).
 */
import { t } from '../../app/i18n';
import { LARGE_OP_CELLS } from '../../app/commands';
import { columnLabel } from '../../core/formula';
import type { Tab } from '../../app/state';
import { mergesOf } from '../../app/state/merged-cells';
import {
  autoFitWidth,
  planAutoFitColumns,
  AUTOFIT_SAMPLE_BUDGET,
  type AutoFitInput,
  type AutoFitResult,
  type MultiAutoFitResult,
} from './autofit';
import { createTextMeasurer } from './dom-support';

/**
 * A rendered cell whose font and box stand for every cell's: not a filter
 * header cell, whose right padding keeps room for its button.
 */
const SAMPLE_CELL = '.vcell[data-row][data-col]:not(.has-filter-button)';

export interface AutoFitMeasureOptions {
  /** The grid's rendered cell layer (cells carry `data-row` / `data-col`). */
  canvas: HTMLElement;
  /** The column header row (`data-colhead` cells). */
  header: HTMLElement;
  doc: Tab['doc'];
  cols: number[];
  /** Shows (or, with `null`, clears) the busy label for a large job. */
  setBusy: (label: string | null, pct?: number) => void;
  /** True once the result would no longer apply (the tab or document changed). */
  shouldStop: () => boolean;
}

/**
 * Plan fitted widths for `cols`. Large jobs (many columns × many sampled rows)
 * run column-by-column with yields to the browser and a "N of M columns" +
 * percentage busy label. Without a 2D canvas context (e.g. jsdom) the
 * rendered cells' DOM `scrollWidth` is measured instead (visible rows only),
 * and that result is returned synchronously — not as a promise — so the
 * caller applies it in the same task, exactly as before this was split out.
 */
export function measureAutoFitColumns({
  canvas,
  header,
  doc,
  cols,
  setBusy,
  shouldStop,
}: AutoFitMeasureOptions): MultiAutoFitResult | Promise<MultiAutoFitResult> {
  const sampleCell = canvas.querySelector<HTMLElement>(SAMPLE_CELL);
  const measure = sampleCell ? createTextMeasurer(sampleCell) : null;

  if (measure && sampleCell) {
    const cs = getComputedStyle(sampleCell);
    const px = (v: string): number => {
      const n = Number.parseFloat(v);
      return Number.isFinite(n) ? n : 0;
    };
    // +2px keeps content clear of the ellipsis threshold.
    const cellChrome =
      px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth) + 2;
    const filter = doc.filter?.headerRow ? doc.filter : null;
    const headingChrome = filter ? cellChrome - px(cs.paddingRight) + filterButtonRoom(canvas, cs) : 0;
    // Text in cells merged over several columns says nothing about the width of one.
    const merges = mergesOf({ doc });
    const isWide = (row: number, col: number): boolean => {
      const block = merges.at(row, col);
      return block !== null && block.right > block.left;
    };
    const makeInput = (col: number): AutoFitInput => {
      const visibleRows: number[] = [];
      for (const cell of canvas.querySelectorAll<HTMLElement>(`.vcell[data-row][data-col="${col}"]`)) {
        visibleRows.push(Number(cell.dataset.row));
      }
      return {
        rowCount: doc.rowCount,
        header: columnLabel(col),
        getDisplayValue: (r) => (isWide(r, col) ? '' : doc.getDisplayValue(r, col)),
        visibleRows,
        measure,
        cellChrome,
        headerChrome: cellChrome + 10, // the header also holds the resize handle
        sampleBudget: AUTOFIT_SAMPLE_BUDGET,
        // A heading of the filter's header row keeps room for its button, so a fit never hides it.
        ...(filter && col >= filter.left && col <= filter.right
          ? { roomyRow: { row: filter.top, chrome: headingChrome } }
          : {}),
      };
    };
    // Progress + yielding only for genuinely large jobs (measured cells
    // across all columns beyond the large-operation threshold).
    const heavy =
      cols.length > 1 && cols.length * Math.min(doc.rowCount, AUTOFIT_SAMPLE_BUDGET) > LARGE_OP_CELLS;
    if (heavy) {
      setBusy(t('loading.autoFitCols', { done: 0, total: cols.length, pct: 0 }), 0);
    }
    const planned = planAutoFitColumns(cols, makeInput, {
      yieldBetween: heavy,
      onProgress: (done, total) => {
        const pct = Math.floor((done / total) * 100);
        setBusy(t('loading.autoFitCols', { done, total, pct }), pct);
      },
      shouldStop,
    });
    return heavy ? planned.finally(() => setBusy(null)) : planned;
  } else {
    // Fallback without a 2D canvas context (e.g. jsdom): measure the
    // rendered cells' DOM scrollWidth per column (visible rows only).
    const plans = new Map<number, AutoFitResult>();
    for (const col of cols) {
      const widths: number[] = [];
      let measuredRows = 0;
      for (const cell of canvas.querySelectorAll<HTMLElement>(`.vcell[data-col="${col}"]:not(.merged)`)) {
        widths.push(cell.scrollWidth + 2);
        measuredRows += 1;
      }
      const head = header.querySelector<HTMLElement>(`[data-colhead="${col}"]`);
      if (head) {
        widths.push(head.scrollWidth + 10);
      }
      plans.set(col, {
        width: autoFitWidth(widths),
        measuredRows,
        sampled: measuredRows < doc.rowCount,
      });
    }
    return { plans, completed: true };
  }
}

/**
 * The room a header-row cell of an active filter keeps on its right for the
 * filter button (`.vcell.has-filter-button` in `column-menu.css`), read
 * from such a cell when one is rendered and otherwise from the same rule's
 * 26px at the cell's zoom.
 */
function filterButtonRoom(canvas: HTMLElement, cellStyle: CSSStyleDeclaration): number {
  const rendered = canvas.querySelector<HTMLElement>('.vcell.has-filter-button');
  const room = Number.parseFloat(rendered ? getComputedStyle(rendered).paddingRight : '');
  if (Number.isFinite(room)) {
    return room;
  }
  const zoom = Number.parseFloat(cellStyle.getPropertyValue('--sheet-zoom'));
  return 26 * (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
}

/**
 * How the headings of `doc`'s filter header row are measured: the cell font,
 * and the chrome of a cell that keeps room for a filter button. Null without
 * a rendered cell or a 2D canvas (jsdom), when nothing can be measured.
 */
export function filterHeadingMeasure(
  canvas: HTMLElement,
): { measure: (text: string) => number; chrome: number } | null {
  const sampleCell = canvas.querySelector<HTMLElement>(SAMPLE_CELL);
  const measure = sampleCell ? createTextMeasurer(sampleCell) : null;
  if (!sampleCell || !measure) {
    return null;
  }
  const cs = getComputedStyle(sampleCell);
  const px = (v: string): number => {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const chrome =
    px(cs.paddingLeft) + filterButtonRoom(canvas, cs) + px(cs.borderLeftWidth) + px(cs.borderRightWidth) + 2;
  return { measure, chrome };
}
