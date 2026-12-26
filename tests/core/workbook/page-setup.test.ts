// SPDX-License-Identifier: MIT
/**
 * How a worksheet's pages are made when it is printed: the settings as they
 * are kept, what inserted, deleted and moved rows and columns do to them, the
 * codes of the texts above and below the cells, and how far a print of the
 * whole worksheet reaches.
 */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import {
  marginOf,
  movePageSetup,
  type PageSetup,
  pageSetupsEqual,
  shiftPageSetupForDelete,
  shiftPageSetupForInsert,
  tidyPageSetup,
} from '../../../src/core/workbook/page-setup';
import type { PagePicture } from '../../../src/core/workbook/page-pictures';
import {
  type PagePart,
  pageTextOf,
  type PageTextRun,
  partsOfPageText,
  readPageText,
} from '../../../src/core/workbook/page-text';
import { printExtent } from '../../../src/core/workbook/print-extent';

describe('a page setup', () => {
  it('says nothing that goes without saying', () => {
    const usual: PageSetup = {
      scale: 100,
      margins: { top: 19.05, bottom: 19.05, left: 17.78, right: 17.78, header: 7.62, footer: 7.62 },
      rowBreaks: [],
      header: '',
      footer: '',
      rowsPerPage: 0,
    };
    expect(tidyPageSetup(usual)).toEqual({});
    expect(pageSetupsEqual(usual, {})).toBe(true);
    expect(pageSetupsEqual({}, null)).toBe(false);
    expect(marginOf({}, 'left')).toBe(17.78);
    expect(marginOf({ margins: { left: 0 } }, 'left')).toBe(0);
  });

  it('brings its numbers into their ranges and its places onto the worksheet', () => {
    const wild: PageSetup = {
      scale: 5000,
      margins: { top: -3, left: 900, right: 12.3456 },
      titleRows: { from: 2, to: 99 },
      titleCols: { from: 7, to: 9 },
      rowBreaks: [9, 3, 3, 0, 10, 44],
      colBreaks: [1.5e9],
      rowsPerPage: 1e9,
      firstPage: -4,
      rowHeight: 0.2,
      header: 'x'.repeat(300),
    };
    const tidy = tidyPageSetup(wild, 10, 4);
    expect(tidy).toMatchObject({
      scale: 400,
      margins: { top: 0, left: 500, right: 12.35 },
      titleRows: { from: 2, to: 9 },
      rowBreaks: [3, 9],
      rowsPerPage: 10_000,
      firstPage: 0,
    });
    expect(tidy.header).toHaveLength(255);
    expect(tidy.rowHeight).toBeGreaterThan(0.2);
    expect(Object.keys(tidy)).not.toContain('titleCols');
    expect(Object.keys(tidy)).not.toContain('colBreaks');
  });

  it('has either a scale or a number of pages, of which either direction may be free', () => {
    expect(tidyPageSetup({ scale: 80, fit: { across: 1 } })).toEqual({ fit: { across: 1 } });
    expect(tidyPageSetup({ fit: { across: 0, down: 1e6 } })).toEqual({ fit: { down: 32_767 } });
    expect(tidyPageSetup({ fit: {} })).toEqual({ fit: {} });
  });

  const setup: PageSetup = {
    landscape: true,
    titleRows: { from: 1, to: 2 },
    titleCols: { from: 0, to: 0 },
    rowBreaks: [5, 10],
    colBreaks: [3],
  };

  it('goes along with inserted rows and columns', () => {
    expect(shiftPageSetupForInsert(setup, 'row', 2, 3)).toEqual({
      ...setup,
      titleRows: { from: 1, to: 5 },
      rowBreaks: [8, 13],
    });
    expect(shiftPageSetupForInsert(setup, 'row', 5, 1)?.rowBreaks).toEqual([6, 11]);
    expect(shiftPageSetupForInsert(setup, 'col', 0, 1)).toEqual({
      ...setup,
      titleCols: { from: 1, to: 1 },
      colBreaks: [4],
    });
    expect(shiftPageSetupForInsert(setup, 'row', 40, 1)).toBe(setup);
    expect(shiftPageSetupForInsert(null, 'row', 0, 1)).toBeNull();
  });

  it('goes along with deleted ones, and loses what was on them', () => {
    expect(shiftPageSetupForDelete(setup, 'row', 4, 3)).toEqual({ ...setup, rowBreaks: [4, 7] });
    expect(shiftPageSetupForDelete(setup, 'row', 0, 12)).toEqual({
      landscape: true,
      titleCols: { from: 0, to: 0 },
      colBreaks: [3],
    });
    expect(shiftPageSetupForDelete(setup, 'col', 0, 3)).toEqual({
      landscape: true,
      titleRows: { from: 1, to: 2 },
      rowBreaks: [5, 10],
    });
  });

  it('goes along with moved ones', () => {
    // The rows at 5 to 6 go to the top: a page still starts with the first of them.
    expect(movePageSetup({ rowBreaks: [5, 8] }, 'row', 5, 2, 0)).toEqual({ rowBreaks: [8] });
    expect(movePageSetup({ rowBreaks: [5, 8] }, 'row', 8, 1, 3)).toEqual({ rowBreaks: [3, 6] });
    expect(movePageSetup({ titleRows: { from: 0, to: 0 } }, 'row', 0, 1, 4)).toEqual({
      titleRows: { from: 3, to: 3 },
    });
  });
});

describe('the texts above and below the cells', () => {
  /** A part of a text, its looks as `text{look}` and its fields as `<name>`. */
  const shown = (text: string, part: PagePart = 'center'): string =>
    readPageText(partsOfPageText(text)[part])
      .map(({ text: own, ...look }: PageTextRun) => {
        const plus = typeof own === 'string' || own.plus === 0 ? '' : own.plus;
        const said = Object.entries(look).filter(([, value]) => value);
        const looks = said.map(([key, value]) => (value === true ? key : `${key}=${value}`)).join(' ');
        return `${typeof own === 'string' ? own : `<${own.field}${plus}>`}${looks && `{${looks}}`}`;
      })
      .join('|');

  it('have a left, a center and a right part, in any order, more than once and in small letters', () => {
    expect(partsOfPageText('mid&Lone&Rtwo&lthree')).toEqual({
      left: 'onethree',
      center: 'mid',
      right: 'two',
    });
    expect(partsOfPageText('R&&D &C&&Labs')).toEqual({ left: '', center: 'R&&D &&Labs', right: '' });
    expect(pageTextOf({ left: 'a', center: '', right: '&P' })).toBe('&La&R&P');
    expect(partsOfPageText('')).toEqual({ left: '', center: '', right: '' });
  });

  it('hold what is known only when the page prints', () => {
    expect(shown('&P / &N')).toBe('<page>| / |<pages>');
    expect(shown('&D&T&F&A&&')).toBe('<date>|<time>|<file>|<sheet>|&');
    expect(shown('&P+2 of &N-1')).toBe('<page2>| of |<pages>|-1');
    expect(shown('&P-1')).toBe('<page-1>');
  });

  it('have the looks their codes give', () => {
    expect(shown('&Bbold&B not&I&Uboth')).toBe('bold{bold}| not|both{italic underline=single}');
    expect(shown('&14big&"Arial,Bold Italic"face&"-,Regular"on')).toBe(
      'big{size=14}|face{size=14 font=Arial bold italic}|on{size=14 font=Arial}',
    );
    expect(shown('&KFF0000red&K01+000own')).toBe('red{color=#ff0000}|own');
    expect(shown('&Xup&X&Ydown&Y&S&Eend')).toBe(
      'up{script=super}|down{script=sub}|end{strike underline=double}',
    );
  });

  it('leave out codes that are none and an ampersand at the end', () => {
    expect(shown('a&Zb&')).toBe('a|b|&');
  });
});

describe('the pictures in the texts', () => {
  const at = (text: PagePicture['text'], part: PagePart, more: Partial<PagePicture> = {}): PagePicture => ({
    ...{ text, part, image: 'logo', width: 30, height: 10 },
    ...more,
  });

  it('are those of the parts that ask for one, in the order of the texts', () => {
    const setup: PageSetup = {
      header: '&L&G&C&&G&RPage &g',
      first: { header: '', footer: '&G' },
      pictures: [
        ...[at('firstFooter', 'center'), at('header', 'right'), at('header', 'center'), at('header', 'left')],
        ...[at('evenHeader', 'center'), at('header', 'left', { image: 'second' })],
      ],
    };
    const { pictures } = tidyPageSetup(setup);
    expect(pictures?.map(({ text, part, image }) => `${text} ${part} ${image}`)).toEqual([
      'header left logo',
      'header right logo',
      'firstFooter center logo',
    ]);
    expect(tidyPageSetup({ ...setup, first: undefined, header: '' })).not.toHaveProperty('pictures');
    expect(pageSetupsEqual(setup, { ...setup, pictures: [] })).toBe(false);
  });

  it('say nothing that goes without saying, and have a size', () => {
    const one = (more: Partial<PagePicture>): readonly PagePicture[] | undefined =>
      tidyPageSetup({ header: '&G', pictures: [at('header', 'center', more)] }).pictures;
    expect(one({ opacity: 1, width: 30.004 })).toEqual([at('header', 'center')]);
    expect(one({ opacity: 0.30005 })).toEqual([at('header', 'center', { opacity: 0.3 })]);
    expect(one({ crop: { top: 50, right: 0, bottom: 50, left: 0 } })).toEqual([at('header', 'center')]);
    expect(one({ width: 0 })).toBeUndefined();
    expect(one({ height: 1e9 })?.[0].height).toBe(5000);
  });

  it('go along with the rest of the settings when rows are inserted', () => {
    const setup = { header: '&G', rowBreaks: [3], pictures: [at('header', 'center')] };
    expect(shiftPageSetupForInsert(setup, 'row', 0, 2)).toEqual({ ...setup, rowBreaks: [5] });
  });
});

describe('the cells a print of all of a worksheet has', () => {
  const fill: CellStyle = { backgroundColor: '#ffff00' };
  const sheetOf = (styles: Array<[row: number, col: number, style: CellStyle]>, rows = 400, cols = 60) => {
    const doc = RsfDocument.empty('b.rsf', rows, cols, 'Sheet1');
    doc.setCell(2, 1, 'x');
    for (const [row, col, style] of styles) doc.activeSheet.setStyle(row, col, style);
    return doc.activeSheet;
  };
  const whole = (count: number, at: (line: number) => [number, number]): Array<[number, number, CellStyle]> =>
    Array.from({ length: count }, (_, line) => [...at(line), fill]);

  it('go to the last value, or the last fill or line past it, but not to a look of text', () => {
    expect(printExtent(sheetOf([]))).toEqual({ rows: 3, cols: 2 });
    expect(printExtent(sheetOf([[9, 4, fill]]))).toEqual({ rows: 10, cols: 5 });
    expect(printExtent(sheetOf([[9, 4, { borderTop: '#000000' }]]))).toEqual({
      rows: 10,
      cols: 5,
    });
    expect(printExtent(sheetOf([[9, 4, { bold: true }]]))).toEqual({ rows: 3, cols: 2 });
  });

  it('go on for a sparkline, whether or not it has something to show', () => {
    const doc = RsfDocument.empty('b.rsf', 50, 20, 'Sheet1');
    const own = { source: '=A1:C1', kind: 'line', color: '#0000ff' } as const;
    doc.setSparklinesOn(undefined, [{ top: 0, left: 3, bottom: 6, right: 3, ...own }]);
    expect(printExtent(doc.activeSheet)).toEqual({ rows: 7, cols: 4 });
  });

  it('do not go on for the looks of whole columns and rows', () => {
    expect(printExtent(sheetOf(whole(400, (row) => [row, 1])))).toEqual({ rows: 3, cols: 2 });
    expect(printExtent(sheetOf(whole(60, (col) => [1, col])))).toEqual({ rows: 3, cols: 2 });
    expect(printExtent(sheetOf(whole(20, (row) => [row, 1])))).toEqual({ rows: 20, cols: 2 });
  });

  it('go on for merged cells that start among them', () => {
    const doc = RsfDocument.empty('b.rsf', 50, 20, 'Sheet1');
    doc.setCell(0, 0, 'x');
    doc.setMergesOn(undefined, [{ top: 0, left: 0, bottom: 5, right: 3 }]);
    expect(printExtent(doc.activeSheet)).toEqual({ rows: 6, cols: 4 });
    doc.setMergesOn(undefined, [{ top: 30, left: 0, bottom: 31, right: 3 }]);
    expect(printExtent(doc.activeSheet)).toEqual({ rows: 1, cols: 1 });
  });

  it('are none on an empty worksheet', () => {
    expect(printExtent(RsfDocument.empty('b.rsf', 5, 5, 'S').activeSheet)).toEqual({ rows: 0, cols: 0 });
  });
});
