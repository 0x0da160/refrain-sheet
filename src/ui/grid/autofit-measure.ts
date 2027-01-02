// SPDX-License-Identifier: MIT
/**
 * The measuring half of column auto-fit: measure what the cells show, in the
 * font and with the layout each has, and plan each column's width ({@link planAutoFitColumns}). Applying
 * the widths stays with the `Grid` class (`./index.ts`).
 */
import { t } from '../../app/i18n';
import { LARGE_OP_CELLS } from '../../app/commands';
import { columnLabel } from '../../core/formula';
import type { Tab } from '../../app/state';
import { headingWithButtons } from '../../app/state/heading-row';
import { mergesOf } from '../../app/state/merged-cells';
import { shownValue } from '../../app/state/shown-look';
import {
  autoFitWidth,
  planAutoFitColumns,
  AUTOFIT_SAMPLE_BUDGET,
  type AutoFitInput,
  type AutoFitResult,
  type MultiAutoFitResult,
} from './autofit';
import { widthOfText } from '../../app/cell-measure';
import { besideText, lineHeightOf, widthForText } from '../../core/workbook/cell/text-fit';
import type { ShownLook } from '../../core/workbook/conditional/shown';
import type { GridMetrics } from './metrics';
import type { GridMeasurer } from './wrap-layout';

export interface AutoFitMeasureOptions {
  /** The grid's rendered cell layer (cells carry `data-row` / `data-col`). */
  canvas: HTMLElement;
  /** The column header row (`data-colhead` cells). */
  header: HTMLElement;
  tab: Tab;
  cols: number[];
  /** What measures text in the font of a cell; null where nothing can (jsdom). */
  measurer: GridMeasurer | null;
  /** How the cells of a worksheet look, its tables drawn; null for a CSV document. */
  look: ShownLook | null;
  metrics: Pick<GridMetrics, 'cellWidth' | 'wrapLineH' | 'zoomOf'>;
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
  tab,
  cols,
  measurer,
  look,
  metrics,
  setBusy,
  shouldStop,
}: AutoFitMeasureOptions): MultiAutoFitResult | Promise<MultiAutoFitResult> {
  const { doc } = tab;
  if (measurer) {
    // +2px keeps content clear of the ellipsis threshold.
    const cellChrome = measurer.chrome + 2;
    const zoom = metrics.zoomOf(tab);
    const line = metrics.wrapLineH(tab);
    const widthOf = (text: string, row: number, col: number): number => {
      const style = look?.(row, col) ?? {};
      const size = measurer.size(style);
      const beside = besideText(style, size, zoom);
      const width = metrics.cellWidth(tab, row, col) - measurer.chrome - beside;
      const measure = (part: string): number => widthOfText(measurer, part, style);
      return (
        widthForText(text, style, {
          width,
          line: lineHeightOf(style, line, (format) => measurer.size(format)),
          measure,
          size,
        }) + beside
      );
    };
    const surelyFits = (text: string, row: number, col: number, width: number): boolean => {
      const style = look?.(row, col) ?? null;
      if (style?.rotation !== undefined || style?.runs) {
        return false;
      }
      const beside = besideText(style, measurer.size(style), zoom);
      return measurer.for(style).surelyFits?.(text, width - beside) ?? false;
    };
    // The row whose cells have a button to the menu of their column, of an active filter or without one.
    const { filter } = doc;
    const headings = filter ? (filter.headerRow ? filter.top : null) : (headingWithButtons(doc)?.row ?? null);
    const headingChrome = filterHeadingChrome(canvas, measurer, zoom);
    // Text in cells merged over several columns says nothing about the width of one.
    const merges = mergesOf(tab);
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
        getDisplayValue: (r) => (isWide(r, col) ? '' : shownValue(doc, r, col)),
        visibleRows,
        measure: (text, row) => (row === undefined ? measurer.measure(text) : widthOf(text, row, col)),
        surelyFits: (text, row, width) => surelyFits(text, row, col, width),
        cellChrome,
        headerChrome: cellChrome + 10, // the header also holds the resize handle
        sampleBudget: AUTOFIT_SAMPLE_BUDGET,
        // A heading keeps room for its button, so a fit never hides it.
        ...(headings !== null && (!filter || (col >= filter.left && col <= filter.right))
          ? { roomyRow: { row: headings, chrome: headingChrome } }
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

/** The padding of a cell at its right, and what it is beside the button of a filter (`column-menu.css`), px. */
const PADDING = 6;
const PADDING_BY_BUTTON = 26;

/** How much more room than another a header-row cell of an active filter keeps on its right, for the button. */
function filterButtonRoom(canvas: HTMLElement, zoom: number): number {
  const rendered = canvas.querySelector<HTMLElement>('.vcell.has-filter-button:not(.button-at-start)');
  const room = Number.parseFloat(rendered ? getComputedStyle(rendered).paddingRight : '');
  return (Number.isFinite(room) ? room : PADDING_BY_BUTTON * zoom) - PADDING * zoom;
}

/** The width of a cell of an active filter's header row that is not for its text, px. */
export const filterHeadingChrome = (canvas: HTMLElement, measurer: GridMeasurer, zoom: number): number =>
  measurer.chrome + 2 + filterButtonRoom(canvas, zoom);
