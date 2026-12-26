// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * File > Print…: the print-only layer built for the browser's print — the
 * displayed values and formatting, the active sheet as shown (sort and
 * filter), every sheet of a file, page runs, and refusals.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { DEFAULT_PRINT_SETTINGS, type PrintScope, type PrintSettings } from '../../../src/core/print-layout';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { PageSetup } from '../../../src/core/workbook/page-setup';
import { openPrintPanel } from '../../../src/ui/dialogs/print';
import { printTab } from '../../../src/ui/print/view';
import { doc as csvDoc } from '../../support/helpers';
import { png } from '../../support/xlsx-drawings';

/** A window whose print() records the layer as it stands, then fires afterprint. */
function fakeWindow(): { win: Window; printed: string[][][]; titles: string[][] } {
  const printed: string[][][] = [];
  const titles: string[][] = [];
  const win = {
    document,
    onafterprint: null,
    addEventListener: (type: string, fn: () => void) => window.addEventListener(type, fn),
    removeEventListener: (type: string, fn: () => void) => window.removeEventListener(type, fn),
    print: () => {
      const root = document.querySelector('.print-root');
      titles.push(
        Array.from(root?.querySelectorAll('.print-sheet-title') ?? []).map((h) => h.textContent ?? ''),
      );
      for (const table of root?.querySelectorAll('.print-table') ?? []) {
        printed.push(
          Array.from(table.querySelectorAll('tr')).map((tr) =>
            Array.from(tr.children).map((cell) => cell.textContent ?? ''),
          ),
        );
      }
      window.dispatchEvent(new Event('afterprint'));
    },
  } as unknown as Window;
  return { win, printed, titles };
}

const settings = (patch: Partial<PrintSettings> = {}): PrintSettings => ({
  ...DEFAULT_PRINT_SETTINGS,
  ...patch,
});
const withPage = (patch: PageSetup, scope: PrintScope = 'sheet'): PrintSettings =>
  settings({ scope, page: { ...DEFAULT_PRINT_SETTINGS.page, ...patch } });

afterEach(() => {
  document.body.textContent = '';
});

function book(values: string[][]) {
  const state = new AppState();
  const doc = RsfDocument.empty('b.rsf', 6, 4, 'Sheet1');
  values.forEach((row, r) => row.forEach((v, c) => doc.setCell(r, c, v)));
  const tab = state.addTab('b.rsf', doc, null);
  return { state, doc, tab };
}

describe('printTab', () => {
  it('prints the used cells with their displayed values, then removes the layer', () => {
    const { state, tab } = book([
      ['Item', 'Qty'],
      ['a', '=1+2'],
    ]);
    const { win, printed } = fakeWindow();
    expect(printTab(state, tab, settings(), win)).toBeNull();
    expect(printed).toEqual([
      [
        ['Item', 'Qty'],
        ['a', '3'],
      ],
    ]);
    expect(document.querySelector('.print-root')).toBeNull();
  });

  it('prints the finer looks of a cell as the sheet shows them', () => {
    const { state, tab, doc } = book([['turned', 'x²', 'c', 'd', 'wrapped text']]);
    doc.setCellStyleOn(undefined, 0, 0, {
      rotation: 90,
      fillPattern: 'gray125',
      patternColor: '#112233',
      backgroundColor: '#ffffff',
    });
    doc.setCellStyleOn(undefined, 0, 1, { strike: true, borderDiagonal: '#445566', diagonal: 'both' });
    doc.setCellStyleOn(undefined, 0, 2, { indent: 2, horizontalAlign: 'left' });
    doc.setCellStyleOn(undefined, 0, 3, { rotation: 'stacked' });
    const { win } = fakeWindow();
    const cells: HTMLElement[] = [];
    win.print = () => {
      cells.push(...document.querySelectorAll<HTMLElement>('.print-table td'));
      window.dispatchEvent(new Event('afterprint'));
    };
    expect(printTab(state, tab, settings(), win)).toBeNull();
    const [turned, struck, indented, stacked] = cells;
    expect(turned.querySelector<HTMLElement>('.cell-turned-text')!.style.rotate).toBe('-90deg');
    expect(turned.style.backgroundImage).toContain('rgb(17, 34, 51)');
    // A fill covers the gridlines around it.
    expect(turned.style.borderRightColor).toBe('transparent');
    expect(struck.style.borderLeftColor).toBe('rgb(255, 255, 255)');
    expect(struck.classList.contains('cell-strike')).toBe(true);
    expect(struck.querySelectorAll('.cell-diagonal line')).toHaveLength(2);
    expect(indented.classList.contains('indent-start')).toBe(true);
    expect(stacked.querySelectorAll('.cell-stack > span')).toHaveLength(1);
  });

  it('adds headings, repeats the first row in each page run, and breaks every n rows', () => {
    const { state, tab } = book([['h'], ['1'], ['2'], ['3'], ['4']]);
    const { win, printed } = fakeWindow();
    printTab(state, tab, withPage({ headings: true, titleRows: { from: 0, to: 0 }, rowsPerPage: 3 }), win);
    expect(printed).toEqual([
      [
        ['', 'A'],
        ['1', 'h'],
        ['2', '1'],
        ['3', '2'],
      ],
      [
        ['', 'A'],
        ['1', 'h'],
        ['4', '3'],
        ['5', '4'],
      ],
    ]);
  });

  it('prints the active sheet as shown: without rows its filter hides', () => {
    const { state, tab } = book([['k'], ['x'], ['y'], ['x']]);
    state.setFilter(tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 0,
      headerRow: true,
      columns: [{ col: 0, join: 'and', conditions: [], values: ['x'] }],
    } as never);
    const { win, printed } = fakeWindow();
    printTab(state, tab, settings(), win);
    expect(printed[0].map((r) => r[0])).toEqual(['k', 'x', 'x']);
  });

  it('prints only the selected cells for Selected cells', () => {
    const { state, tab } = book([
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
    ]);
    state.setSelection(tab, { row: 0, col: 1 }, { row: 1, col: 2 });
    const { win, printed } = fakeWindow();
    printTab(state, tab, settings({ scope: 'selection' }), win);
    expect(printed).toEqual([
      [
        ['b', 'c'],
        ['e', 'f'],
      ],
    ]);
  });

  it('prints the print area for Print area, and each sheet its own within Entire file', () => {
    const { state, doc, tab } = book([
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
      ['g', 'h', 'i'],
    ]);
    const other = state.addSheet(tab, 'Two')!;
    other.setCell(0, 0, 'x');
    other.setCell(1, 1, 'y');
    other.printArea = { top: 1, left: 1, bottom: 1, right: 1 };
    state.setActiveSheet(tab, doc.sheets[0].id);
    doc.setPrintAreaOn(undefined, { top: 1, left: 0, bottom: 2, right: 1 });
    const { win, printed } = fakeWindow();
    printTab(state, tab, settings({ scope: 'area' }), win);
    printTab(state, tab, settings({ scope: 'file' }), win);
    printTab(state, tab, settings({ scope: 'sheet' }), win);
    expect(printed).toEqual([
      [
        ['d', 'e'],
        ['g', 'h'],
      ],
      [
        ['d', 'e'],
        ['g', 'h'],
      ],
      [['y']],
      [
        ['a', 'b', 'c'],
        ['d', 'e', 'f'],
        ['g', 'h', 'i'],
      ],
    ]);
    doc.setPrintAreaOn(undefined, null);
    expect(printTab(state, tab, settings({ scope: 'area' }), win)).toBe('empty');
  });

  it('prints every sheet of the file with its name, and a Markdown sheet as text', () => {
    const { state, doc, tab } = book([['one']]);
    const second = state.addMarkdownSheet(tab, 'Notes');
    second?.setCell(0, 0, '# Title\n\nBody');
    state.setActiveSheet(tab, doc.sheets[0].id);
    const { win, printed, titles } = fakeWindow();
    printTab(state, tab, settings({ scope: 'file' }), win);
    expect(titles[0]).toEqual(['Sheet1', 'Notes']);
    expect(printed).toEqual([[['one']]]);
  });

  it('keeps cell formatting', () => {
    const { state, doc, tab } = book([['bold']]);
    doc.setCellStyleOn(undefined, 0, 0, { bold: true, backgroundColor: '#ffee00' });
    let cell: HTMLElement | null = null;
    const { win } = fakeWindow();
    const print = win.print;
    win.print = () => {
      cell = document.querySelector('.print-table td');
      print();
    };
    printTab(state, tab, settings(), win);
    expect(cell!.classList.contains('cell-bold')).toBe(true);
    expect(cell!.style.backgroundColor).toBe('rgb(255, 238, 0)');
  });

  it('puts numbers and dates on the right when the cell sets no alignment, in a workbook and a CSV', () => {
    const aligned = (state: AppState, tab: ReturnType<AppState['addTab']>): string[] => {
      let sides: string[] = [];
      const { win } = fakeWindow();
      const print = win.print;
      win.print = () => {
        sides = Array.from(document.querySelectorAll<HTMLElement>('.print-table td')).map(
          (td) => td.style.textAlign,
        );
        print();
      };
      printTab(state, tab, settings(), win);
      return sides;
    };
    const { state, doc, tab } = book([['Item', '12', '=2*3', '2026-12-08']]);
    expect(aligned(state, tab)).toEqual(['', 'right', 'right', 'right']);
    doc.setCellStyleOn(undefined, 0, 1, { horizontalAlign: 'center' });
    expect(aligned(state, tab)).toEqual(['', 'center', 'right', 'right']);
    const csvState = new AppState();
    const csvTab = csvState.addTab('a.csv', csvDoc('x,1\n'), null);
    expect(aligned(csvState, csvTab)).toEqual(['', 'right']);
  });

  describe('as the sheet shows it', () => {
    /** The print tables as they stand when print() is called. */
    function tablesOf(run: (win: Window) => void): HTMLTableElement[] {
      const { win } = fakeWindow();
      const print = win.print;
      let tables: HTMLTableElement[] = [];
      win.print = () => {
        tables = Array.from(document.querySelectorAll<HTMLTableElement>('.print-table')).map(
          (table) => table.cloneNode(true) as HTMLTableElement,
        );
        print();
      };
      run(win);
      return tables;
    }

    it('keeps each row to one line, cut at the edge, unless the sheet wraps text', () => {
      const { state, tab } = book([['one\ntwo', '']]);
      tab.wrapCells = false;
      let [table] = tablesOf((win) => printTab(state, tab, settings(), win));
      expect(table.classList.contains('print-nowrap')).toBe(true);
      expect(table.querySelector('td .print-line')?.textContent).toBe('one\ntwo');
      tab.wrapCells = true;
      [table] = tablesOf((win) => printTab(state, tab, settings(), win));
      expect(table.classList.contains('print-nowrap')).toBe(false);
      expect(table.querySelector('.print-line')).toBeNull();
      expect(table.querySelector('td')?.textContent).toBe('one\ntwo');
    });

    it('bands every other shown row in the band strength, carrying on across pages', () => {
      const { state, doc, tab } = book([['h'], ['1'], ['2'], ['3'], ['4']]);
      let [table] = tablesOf((win) => printTab(state, tab, settings(), win));
      expect(table.classList.contains('print-banded')).toBe(false);
      doc.activeSheet.displayLook.bands = true;
      doc.activeSheet.displayLook.bandLevel = 3;
      const tables = tablesOf((win) => printTab(state, tab, withPage({ rowsPerPage: 3 }), win));
      [table] = tables;
      expect(table.classList.contains('print-banded')).toBe(true);
      expect(table.dataset.bandLevel).toBe('3');
      const alt = tables.flatMap((t) =>
        Array.from(t.querySelectorAll('tbody tr')).map((tr) => tr.classList.contains('alt')),
      );
      expect(alt).toEqual([false, true, false, true, false]);
    });

    it('takes each sheet of the file at its own settings', () => {
      const { state, doc, tab } = book([['one']]);
      const second = state.addSheet(tab, 'Two');
      second?.setCell(0, 0, 'two');
      // Leaving a sheet writes its live settings back, so set the second sheet's afterwards.
      state.setActiveSheet(tab, doc.sheets[0].id);
      second!.displayLook.bands = true;
      second!.displayWrap = true;
      tab.wrapCells = false;
      const [first, other] = tablesOf((win) => printTab(state, tab, settings({ scope: 'file' }), win));
      expect(doc.activeSheet).toBe(doc.sheets[0]);
      expect(first.classList.contains('print-banded')).toBe(false);
      expect(first.classList.contains('print-nowrap')).toBe(true);
      expect(other.classList.contains('print-banded')).toBe(true);
      expect(other.classList.contains('print-nowrap')).toBe(false);
    });
  });

  it('prints a CSV document', () => {
    const state = new AppState();
    const tab = state.addTab('a.csv', csvDoc('x,y\n1,2\n'), null);
    const { win, printed } = fakeWindow();
    printTab(state, tab, settings(), win);
    expect(printed[0]).toEqual([
      ['x', 'y'],
      ['1', '2'],
    ]);
  });

  it('waits for the pictures that are still to be read', async () => {
    const { state, tab, doc } = book([['x']]);
    const image = doc.images.add({ type: 'image/png', bytes: png(1) });
    const picture = { text: 'header', part: 'center', image, width: 30, height: 10 } as const;
    const { win, printed } = fakeWindow();
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
    expect(printTab(state, tab, withPage({ header: '&G', pictures: [picture] }), win)).toBeNull();
    expect(printed).toEqual([]);
    await vi.waitFor(() => expect(printed).toEqual([[['x']]]));
    complete.mockRestore();
    expect(document.querySelector('.print-root')).toBeNull();
  });

  it('refuses an empty sheet and a print that is too large', () => {
    const { state, tab } = book([]);
    const { win } = fakeWindow();
    const print = vi.spyOn(win, 'print');
    expect(printTab(state, tab, settings(), win)).toBe('empty');
    const big = new AppState();
    const doc = RsfDocument.empty('big.rsf', 1000, 300, 'Sheet1');
    doc.setCell(999, 299, 'x');
    const bigTab = big.addTab('big.rsf', doc, null);
    expect(printTab(big, bigTab, settings(), win)).toBe('tooLarge');
    expect(print).not.toHaveBeenCalled();
  });
});

describe('the print panel', () => {
  it('prints with the chosen settings and stays open; a bad scale disables Print', () => {
    setLocale('en');
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
    const onPrint = vi.fn();
    void openPrintPanel({
      current: () => ({
        settings: DEFAULT_PRINT_SETTINGS,
        canPrintFile: false,
        canPrintArea: false,
        area: '',
        keepsArea: true,
        sheet: 'none',
      }),
      print: onPrint,
    });
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    const options = Array.from(panel.querySelectorAll('option')).map((o) => o.value);
    expect(options).not.toContain('file');
    expect(options).not.toContain('area');
    const way = Array.from(panel.querySelectorAll('select')).find((s) => s.value === 'fit')!;
    way.value = 'percent';
    way.dispatchEvent(new Event('change', { bubbles: true }));
    const scale = panel.querySelector<HTMLInputElement>('input[type="number"][max="400"]')!;
    const print = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent === t('dialog.print.print'),
    )!;
    scale.value = '5';
    scale.dispatchEvent(new Event('input', { bubbles: true }));
    expect(print.disabled).toBe(true);
    scale.value = '150';
    scale.dispatchEvent(new Event('input', { bubbles: true }));
    print.click();
    expect(onPrint).toHaveBeenCalledWith(withPage({ fit: undefined, scale: 150 }), '');
    expect(document.querySelector('.side-panel')).not.toBeNull();
    vi.unstubAllGlobals();
  });

  it('offers a print area typed as a range, and disables Print until it reads as one', () => {
    setLocale('en');
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
    const onPrint = vi.fn();
    void openPrintPanel({
      current: () => ({
        settings: { ...DEFAULT_PRINT_SETTINGS, scope: 'area' },
        canPrintFile: false,
        canPrintArea: true,
        area: 'A1:B2',
        keepsArea: true,
        sheet: 'none',
      }),
      print: onPrint,
    });
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    const scope = panel.querySelector<HTMLSelectElement>('select')!;
    expect(scope.value).toBe('area');
    const field = panel.querySelector<HTMLInputElement>('input[placeholder="A1:F40"]')!;
    expect(field.value).toBe('A1:B2');
    const print = Array.from(panel.querySelectorAll('button')).find(
      (b) => b.textContent === t('dialog.print.print'),
    )!;
    field.value = 'B2:';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(print.disabled).toBe(true);
    expect(panel.textContent).toContain(t('dialog.print.areaInvalid'));
    field.value = 'c3:a1';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    print.click();
    expect(onPrint).toHaveBeenCalledWith({ ...DEFAULT_PRINT_SETTINGS, scope: 'area' }, 'c3:a1');
    scope.value = 'sheet';
    scope.dispatchEvent(new Event('change', { bubbles: true }));
    expect(field.closest<HTMLElement>('.form-field')!.hidden).toBe(true);
    vi.unstubAllGlobals();
  });
});
