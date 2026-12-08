// SPDX-License-Identifier: MIT
/** File > Print…: page settings from storage, page size, scale, print area, page breaks and the preview's pages. */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRINT_SETTINGS,
  MAX_PRINT_SCALE,
  normalizePrintSettings,
  pageBoxPx,
  pageBreakRows,
  pageSizeCss,
  paginate,
  printArea,
  printableWidthPx,
  printScale,
} from '../../src/core/print-layout';

describe('normalizePrintSettings', () => {
  it('keeps valid values and replaces anything else with the default', () => {
    expect(normalizePrintSettings(null)).toEqual(DEFAULT_PRINT_SETTINGS);
    expect(normalizePrintSettings('A4')).toEqual(DEFAULT_PRINT_SETTINGS);
    const valid = {
      scope: 'file',
      paper: 'B5',
      orientation: 'landscape',
      scale: 80,
      gridlines: false,
      headings: true,
      repeatFirstRow: true,
      rowsPerPage: 40,
    };
    expect(normalizePrintSettings(valid)).toEqual(valid);
    expect(
      normalizePrintSettings({
        scope: 'all',
        paper: 'A0',
        orientation: 'up',
        scale: 2.5,
        gridlines: 1,
        rowsPerPage: -3,
      }),
    ).toEqual(DEFAULT_PRINT_SETTINGS);
  });

  it('clamps the scale and rows per page into range', () => {
    expect(normalizePrintSettings({ scale: 9999 }).scale).toBe(MAX_PRINT_SCALE);
    expect(normalizePrintSettings({ scale: 1 }).scale).toBe(10);
    expect(normalizePrintSettings({ rowsPerPage: 1e9 }).rowsPerPage).toBe(10_000);
  });
});

describe('page size and scale', () => {
  it('writes the page size in millimetres, swapped for landscape', () => {
    expect(pageSizeCss({ paper: 'A4', orientation: 'portrait' })).toBe('210mm 297mm');
    expect(pageSizeCss({ paper: 'B5', orientation: 'landscape' })).toBe('257mm 182mm');
  });

  it('fits wide content to the printable width but never enlarges it', () => {
    const settings = { ...DEFAULT_PRINT_SETTINGS, paper: 'A4' as const };
    const width = printableWidthPx(settings);
    expect(width).toBe(702); // (210 - 24) mm at 96 dpi, rounded down
    expect(printScale(settings, width * 2)).toBeCloseTo(0.5);
    expect(printScale(settings, 100)).toBe(1);
    expect(printScale(settings, width * 100)).toBe(0.1);
    expect(printScale({ ...settings, scale: 150 }, 100)).toBe(1.5);
  });
});

describe('printArea', () => {
  it('prints the used cells, or the selection', () => {
    expect(printArea({ rows: 3, cols: 2 }, null)).toEqual({ top: 0, left: 0, bottom: 2, right: 1 });
    expect(printArea({ rows: 0, cols: 0 }, null)).toBeNull();
    const selection = { top: 4, left: 1, bottom: 9, right: 1 };
    expect(printArea({ rows: 0, cols: 0 }, selection)).toBe(selection);
  });
});

describe('pageBreakRows', () => {
  it('breaks every n rows, counting a repeated first row only on the first page', () => {
    expect(pageBreakRows(10, 0, false)).toEqual([]);
    expect(pageBreakRows(10, 4, false)).toEqual([4, 8]);
    expect(pageBreakRows(10, 4, true)).toEqual([4, 7]);
    expect(pageBreakRows(4, 4, false)).toEqual([]);
  });
});

describe('pageBoxPx', () => {
  it('gives the page and the height inside the margins in CSS pixels', () => {
    const a4 = pageBoxPx({ paper: 'A4', orientation: 'portrait' });
    expect(Math.round(a4.width)).toBe(794);
    expect(Math.round(a4.height)).toBe(1123);
    expect(Math.round(a4.margin)).toBe(45);
    expect(a4.innerHeight).toBe(1031);
    const landscape = pageBoxPx({ paper: 'A4', orientation: 'landscape' });
    expect(Math.round(landscape.width)).toBe(1123);
  });
});

describe('paginate', () => {
  it('fills a page with rows, then repeats the header rows on the next', () => {
    const pages = paginate([{ title: 0, tables: [{ head: 20, rows: [30, 30, 30, 30] }] }], 100);
    expect(pages).toEqual([
      { section: 0, table: 0, from: 0, to: 2, title: true },
      { section: 0, table: 0, from: 2, to: 4, title: false },
    ]);
  });

  it('starts a page for each sheet and each run of rows, with the title on the first', () => {
    const pages = paginate(
      [
        {
          title: 10,
          tables: [
            { head: 0, rows: [10, 10] },
            { head: 0, rows: [10] },
          ],
        },
        { title: 10, text: 250 },
      ],
      100,
    );
    expect(pages).toEqual([
      { section: 0, table: 0, from: 0, to: 2, title: true },
      { section: 0, table: 1, from: 0, to: 1, title: false },
      { section: 1, table: -1, from: 0, to: 1, title: true },
      { section: 1, table: -1, from: 1, to: 2, title: false },
      { section: 1, table: -1, from: 2, to: 3, title: false },
    ]);
  });

  it('gives a row taller than a page a page of its own, never splitting it', () => {
    const pages = paginate([{ title: 0, tables: [{ head: 0, rows: [40, 150, 40] }] }], 100);
    expect(pages.map((p) => [p.from, p.to])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  it('counts a table with only header rows, and a page of nothing, as one page', () => {
    expect(paginate([{ title: 0, tables: [{ head: 20, rows: [] }] }], 100)).toHaveLength(1);
    expect(paginate([{ title: 0, text: 0 }], 100)).toHaveLength(1);
  });
});
