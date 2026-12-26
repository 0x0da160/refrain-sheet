// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The pages of a printed grid: their size and order, what each of them has,
 * and the texts above and below its cells. (jsdom lays nothing out, so rows
 * have no height here and pages end down the sheet only where they are told.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { PageSetup } from '../../../src/core/workbook/page-setup';
import { buildPrintLayer, type PrintLayer } from '../../../src/ui/print/view';
import { png } from '../../support/xlsx-drawings';

beforeEach(() => setLocale('en'));
afterEach(() => {
  document.body.textContent = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const MM = 96 / 25.4;

/** A sheet of 8 rows and 12 columns of 100 px, whose cells hold their names. */
function grid(names = true) {
  const doc = RsfDocument.empty('book.rsf', 8, 12, 'Data');
  doc.activeSheet.displayColWidths = Array<number>(12).fill(100);
  for (let col = 0; col < 12; col++) {
    for (let row = 0; names && row < 8; row++) {
      doc.setCell(row, col, `${String.fromCharCode(65 + col)}${row + 1}`);
    }
  }
  return doc;
}

function layer(doc: RsfDocument, setup: PageSetup, scope: 'sheet' | 'file' = 'sheet'): PrintLayer {
  doc.setPageSetupOn(undefined, setup);
  const state = new AppState();
  const tab = state.addTab('book.rsf', doc, null);
  const made = buildPrintLayer(state, tab, { scope, page: { paper: 'A4', ...setup } }, null);
  if (typeof made === 'string') throw new Error(made);
  return made;
}

/** The first and last cell of each page. */
const corners = ({ laid }: PrintLayer): string[] =>
  laid.map(({ element }) => {
    const cells = [...element.querySelectorAll('.print-table td')].map((td) => td.textContent);
    return `${cells[0]}:${cells[cells.length - 1]}`;
  });
/** What stands above and below the cells of each page, from the left to the right. */
const texts = ({ laid }: PrintLayer): string[] =>
  laid.map(({ element }) =>
    [...element.querySelectorAll('.print-page-text > div')]
      .flatMap(({ textContent }) => textContent || [])
      .join('|'),
  );

describe('the pages of a grid', () => {
  it('have the size of the paper, and as many columns as go between the margins', () => {
    // 210 mm less 2 × 17.78 mm are 659 px.
    const upright = layer(grid(), { paper: 'A4' });
    expect(corners(upright)).toEqual(['A1:F8', 'G1:L8']);
    const [{ element }] = upright.laid;
    expect(parseFloat(element.style.width)).toBeCloseTo(210 * MM, 0);
    expect(parseFloat(element.style.height)).toBeCloseTo(297 * MM - 1, 0);
    expect([...upright.papers.values()]).toEqual(['size: 210mm 297mm; margin: 0;']);
    const lying = layer(grid(), { paper: 'A4', landscape: true });
    expect(corners(lying)).toEqual(['A1:I8', 'J1:L8']);
    expect([...lying.papers.values()]).toEqual(['size: 297mm 210mm; margin: 0;']);
  });

  it('end where they are told to, and go down before they go across, or the other way round', () => {
    const setup = { rowBreaks: [3], colBreaks: [2, 8] };
    expect(corners(layer(grid(), { ...setup, landscape: true }))).toEqual([
      ...['A1:B3', 'A4:B8', 'C1:H3', 'C4:H8', 'I1:L3', 'I4:L8'],
    ]);
    expect(corners(layer(grid(), { ...setup, landscape: true, acrossFirst: true }))).toEqual([
      ...['A1:B3', 'C1:H3', 'I1:L3', 'A4:B8', 'C4:H8', 'I4:L8'],
    ]);
  });

  it('repeat rows and columns after the ones they are on', () => {
    const made = layer(grid(), {
      ...{ titleRows: { from: 1, to: 1 }, titleCols: { from: 0, to: 0 } },
      ...{ rowBreaks: [4], colBreaks: [6] },
    });
    expect(corners(made)).toEqual(['A1:F4', 'A2:F8', 'A1:K4', 'A2:K8', 'A1:L4', 'A2:L8']);
    const last = made.laid[5].element;
    expect([...last.querySelectorAll('thead td')].map(({ textContent }) => textContent)).toEqual([
      'A2',
      'L2',
    ]);
  });

  it('are fewer when the cells are smaller, by a scale or a number of pages', () => {
    expect(corners(layer(grid(), { scale: 50 }))).toEqual(['A1:L8']);
    expect(corners(layer(grid(), { scale: 200, landscape: true }))).toEqual(['A1:D8', 'E1:H8', 'I1:L8']);
    const fitted = layer(grid(), { fit: { across: 1 } });
    expect(corners(fitted)).toEqual(['A1:L8']);
    const drawn = fitted.laid[0].element.querySelector<HTMLElement>('.print-scaled')!;
    expect(drawn.style.transform).toMatch(/^scale\(0\.5\d*\)/);
  });

  it('are left out when nothing is on them, unless gridlines or headings are', () => {
    const sparse = (): RsfDocument => {
      const doc = grid(false);
      doc.setCell(0, 0, 'A1');
      doc.setCell(7, 11, 'L8');
      return doc;
    };
    const setup = { rowBreaks: [4], colBreaks: [6], scale: 80 };
    expect(layer(sparse(), setup).pages).toBe(2);
    expect(layer(sparse(), { ...setup, gridlines: true }).pages).toBe(4);
    expect(layer(sparse(), { ...setup, headings: true }).pages).toBe(4);
  });

  it('go on with a text that is wider than its cell, which is drawn on both', () => {
    const measureText = (text: string): object => ({ width: text.length * 7 });
    vi.stubGlobal('CanvasRenderingContext2D', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText } as never);
    const doc = grid(false);
    doc.setCell(0, 5, 'a text far wider than its cell '.repeat(3));
    const made = layer(doc, {});
    expect(made.pages).toBe(2);
    const carried = made.laid[1].element.querySelector<HTMLElement>('.print-carried')!;
    expect(carried.textContent).toContain('a text far wider');
    expect(carried.style.left).toBe('-100px');
    // With a cell beside it in the way it is cut there.
    doc.setCell(0, 6, 'next');
    expect(layer(doc, {}).laid[1].element.querySelector('.print-carried')).toBeNull();
  });
});

describe('the parts of a form over the cells', () => {
  it('are printed, but for those that are for the screen only', () => {
    const doc = grid();
    const own = { kind: 'rect', row: 0, col: 0, dx: 0, dy: 0, width: 80, height: 20 } as const;
    doc.setObjectsOn(undefined, [
      { ...own, id: 'a', name: 'Run', text: 'Run', control: { type: 'button', unprinted: true } },
      { ...own, id: 'b', name: 'Yes', text: 'Yes', control: { type: 'checkbox', state: 'on' } },
    ]);
    const shown = [...layer(doc, {}).laid[0].element.querySelectorAll('.sheet-object')];
    expect(shown.map((node) => node.textContent)).toEqual(['Yes']);
  });
});

describe('the texts above and below the cells', () => {
  const setup: PageSetup = { rowBreaks: [2, 4, 6], fit: { across: 1 } };

  it('stand on every page, with its number and what is known only now', () => {
    const made = layer(grid(), { ...setup, header: '&L&F&C&A&Rpage &P of &N', footer: 'R&&D' });
    expect(texts(made)).toEqual([1, 2, 3, 4].map((page) => `book.rsf|Data|page ${page} of 4|R&D`));
  });

  it('are others on the first page and on even ones, and count from another number', () => {
    const own = {
      header: 'odd &P',
      first: { header: 'first', footer: '' },
      even: { header: 'even &P', footer: '' },
    };
    expect(texts(layer(grid(), { ...setup, ...own }))).toEqual(['first', 'even 2', 'odd 3', 'even 4']);
    // The first page stays the first one, whatever its number is.
    expect(texts(layer(grid(), { ...setup, ...own, firstPage: 8 }))).toEqual([
      ...['first', 'odd 9', 'even 10', 'odd 11'],
    ]);
  });

  it('have the pictures of the file in them, behind the cells', () => {
    const doc = grid();
    const image = doc.images.add({ type: 'image/png', bytes: png(1) });
    const picture = { text: 'header', part: 'left', image, width: 72, height: 36 } as const;
    const setup: PageSetup = {
      header: '&L&G logo&R&G',
      footer: '&G',
      scale: 50,
      pictures: [
        { ...picture, crop: { top: 0, right: 50, bottom: 0, left: 0 } },
        { ...picture, part: 'right', image: 'gone' },
        { ...picture, text: 'footer', part: 'center', opacity: 0.3 },
      ],
    };
    const [{ element }] = layer(doc, setup).laid;
    const [left, foot, ...others] = element.querySelectorAll<HTMLElement>('.print-page-picture');
    expect(others).toEqual([]);
    expect([left.style.width, left.style.height, left.style.opacity]).toEqual(['48px', '24px', '']);
    expect(left.querySelector('img')?.style.width).toBe('96px');
    expect(left.parentElement?.textContent).toBe(' logo');
    expect(foot.style.opacity).toBe('0.3');
    expect(foot.querySelector('img')?.src).toMatch(/^data:image\/png;base64,/);
    expect(element.firstElementChild?.className).toContain('print-page-header');
    const large = layer(doc, { ...setup, textsKeepSize: true }).laid[0].element;
    expect(large.querySelector<HTMLElement>('.print-page-picture')?.style.width).toBe('96px');
  });

  it('count on over the sheets of a file', () => {
    const doc = RsfDocument.fromSheetValues('book.rsf', [
      { name: 'Data', rows: [['1'], ['2'], ['3'], ['4'], ['5'], ['6'], ['7']], columnCount: 1 },
      { name: 'More', rows: [['x']], columnCount: 1 },
    ]);
    doc.setPageSetupOn(doc.sheets[1].id, { header: '&A &P/&N' });
    const made = layer(doc, { ...setup, header: '&A &P/&N' }, 'file');
    expect(texts(made)).toEqual(['Data 1/5', 'Data 2/5', 'Data 3/5', 'Data 4/5', 'More 5/5']);
    // A sheet with page settings of its own is not named in the app's way.
    expect(made.laid.some(({ element }) => element.querySelector('.print-sheet-title'))).toBe(false);
  });
});
