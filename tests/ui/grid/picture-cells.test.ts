// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Pictures in cells: on the grid, on paper, in a saved file and pasted into another one. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asVisualDisplaySource, renderStyledRangeToPng } from '../../../src/app/screenshot-export';
import { shownLook } from '../../../src/app/state/shown-look';
import { DEFAULT_PRINT_SETTINGS } from '../../../src/core/print-layout';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import { Grid } from '../../../src/ui/grid';
import { printTab } from '../../../src/ui/print/view';
import { setLocale } from '../../../src/app/i18n';
import { openRsfSheet } from '../../support/command-sheet';
import { rsfTree } from '../../support/rsf-single-sheet';
import { png } from '../../support/xlsx-drawings';

const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 3, 0, 2, 0, 0, 0, 0]);

beforeEach(() => {
  setLocale('en');
  document.body.textContent = '';
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A sheet whose first cell holds a picture described as `alt`; the second refers to it. */
function open(alt = 'Logo', style?: CellStyle) {
  const sheet = openRsfSheet([
    ['', '=A1', 'x'],
    ['', '=PICTURE("img-missing", "Gone")', '=LEN(A1)'],
  ]);
  const id = sheet.doc.images.add({ type: 'image/png', bytes: png(30) });
  sheet.doc.setCell(0, 0, `=PICTURE("${id}", "${alt}")`);
  if (style) sheet.doc.setCellStyleOn(undefined, 0, 0, style);
  const grid = new Grid(sheet.state, sheet.commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  grid.refresh();
  const cell = (row: number, col: number): HTMLElement =>
    grid.element.querySelector<HTMLElement>(`.vcell[data-row="${row}"][data-col="${col}"]`)!;
  return { ...sheet, id, cell };
}

const pictureIn = (cell: Element | null | undefined): HTMLImageElement | null =>
  cell?.querySelector<HTMLImageElement>('img.cell-picture') ?? null;

describe('a picture in a cell', () => {
  it('stands in place of the value, also where a formula hands it on', () => {
    const { cell } = open();
    for (const col of [0, 1]) {
      const img = pictureIn(cell(0, col))!;
      expect(img.src).toMatch(/^data:image\/png;base64,/);
      expect(img.alt).toBe('Logo');
      expect(img.style.objectPosition).toBe('center center');
      expect(cell(0, col).textContent).toBe('');
    }
    expect(pictureIn(cell(0, 2))).toBeNull();
    expect(cell(1, 2).textContent).toBe('4');
  });

  it('shows its text where the workbook does not have it', () => {
    const { cell } = open();
    expect(pictureIn(cell(1, 1))).toBeNull();
    expect(cell(1, 1).textContent).toBe('Gone');
  });

  it('sits where the cell has its text, and is called a picture when nothing describes it', () => {
    const { cell } = open('', { horizontalAlign: 'right', verticalAlign: 'top' });
    const img = pictureIn(cell(0, 0))!;
    expect(img.style.objectPosition).toBe('right top');
    expect(img.alt).toBe('Image');
  });

  it('is printed', async () => {
    const { state, tab } = open();
    let printed: HTMLImageElement[] = [];
    window.print = () => {
      printed = [...document.querySelectorAll<HTMLImageElement>('.print-root .print-table img.cell-picture')];
    };
    printTab(state, tab, DEFAULT_PRINT_SETTINGS);
    // Not before the pictures are ready.
    await vi.waitFor(() => expect(printed.map(({ alt }) => alt)).toEqual(['Logo', 'Logo']));
  });

  it('is in the copied image, as large as fits', async () => {
    const { state, tab } = open();
    const drawn: number[][] = [];
    const own = { measureText: (text: string) => ({ width: text.length * 10 }), drawImage: drawImage };
    function drawImage(_image: unknown, ...box: number[]): void {
      drawn.push(box);
    }
    const ctx = new Proxy(own as Record<string, unknown>, {
      get: (target, name: string) => target[name] ?? (() => {}),
      set: () => true,
    });
    vi.stubGlobal('CanvasRenderingContext2D', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'])));
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(30);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(20);
    HTMLImageElement.prototype.decode = () => Promise.resolve();
    const source = asVisualDisplaySource(tab.doc, shownLook(state, tab));
    const range = { top: 0, left: 0, bottom: 0, right: 2 };
    expect(
      await renderStyledRangeToPng(document, source, range, null, [90, 90, 90], 24, false),
    ).not.toBeNull();
    expect(drawn).toEqual([
      [27, 0, 36, 24],
      [117, 0, 36, 24],
    ]);
  });
});

describe('the pictures of cells in a file', () => {
  it('are saved while a formula names them, and no longer', () => {
    const { doc, id } = open();
    const back = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(back.ok && back.doc.images.get(id)?.bytes).toEqual(png(30));
    doc.setCell(0, 0, 'text');
    expect(rsfTree(doc.toBytes()).images).toBeUndefined();
  });

  it('ask for a newer version only when they are of a newer type', () => {
    const { doc } = open();
    expect(rsfTree(doc.toBytes()).version).toBe(2);
    doc.setCell(1, 0, `=PICTURE("${doc.images.add({ type: 'image/gif', bytes: GIF })}")`);
    expect(rsfTree(doc.toBytes()).version).toBe(3);
  });

  it('come along when the cells are pasted into another file', async () => {
    const { state, commands, doc, id } = open();
    const other = RsfDocument.empty('other.rsf', 3, 3);
    const tab = state.addTab('other.rsf', other, null);
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 0 });
    await commands.applyPaste(tab, [[doc.getValue(0, 0), '=PICTURE("img-nowhere")']], null);
    expect(other.images.get(id)?.bytes).toEqual(png(30));
    expect(other.images.size).toBe(1);
  });
});
