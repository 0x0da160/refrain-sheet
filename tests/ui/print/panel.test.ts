// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * File > Print… on an open file: the fields for the page settings, what is
 * wrong with them, and where they are kept.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import { getPrintSettings } from '../../../src/app/settings';
import { AppState } from '../../../src/app/state';
import { setPageSetup } from '../../../src/app/state/page-setup';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { PageSetup } from '../../../src/core/workbook/page-setup';
import { openPrint } from '../../../src/ui/print/view';
import { doc as csvDoc } from '../../support/helpers';

const print = vi.fn(() => window.dispatchEvent(new Event('afterprint')));

beforeEach(() => {
  setLocale('en');
  localStorage.clear();
  print.mockClear();
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('print', print);
});
afterEach(() => {
  document.querySelector<HTMLElement>('.side-panel .close-button')?.click();
  document.body.textContent = '';
  vi.unstubAllGlobals();
});

function open(own: PageSetup | null, { csv = false } = {}) {
  const state = new AppState();
  const doc = RsfDocument.empty('b.rsf', 60, 5, 'Sheet1');
  doc.setCell(0, 0, 'x');
  doc.setPageSetupOn(undefined, own);
  const tab = csv ? state.addTab('a.csv', csvDoc('a,b\n1,2\n'), null) : state.addTab('b.rsf', doc, null);
  tab.readOnly = false;
  const notify = vi.fn();
  openPrint(state, notify);
  const panel = document.querySelector<HTMLElement>('.side-panel')!;
  /** The control named `label`. */
  const field = (label: string): HTMLInputElement => {
    const row = [...panel.querySelectorAll('label')].find((own) => own.textContent?.trim() === label);
    if (!row) throw new Error(`no field ${label}`);
    // A select with many options has the button that opens its list before it.
    const control = row.closest('.form-field')?.querySelector('input, select') ?? row.control;
    return control as HTMLInputElement;
  };
  const button = (key: string): HTMLButtonElement =>
    [...panel.querySelectorAll('button')].find(({ textContent }) => textContent === t(key))!;
  const set = (key: string, value: string | boolean): void => {
    const control = field(t(key));
    if (typeof value === 'boolean') {
      control.checked = value;
    } else {
      control.value = value;
    }
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const problem = (): string => panel.querySelector('.dialog-error')!.textContent!;
  return { state, doc, tab, notify, panel, field, button, set, problem };
}

const every: PageSetup = {
  ...{ paper: 'B5', landscape: true, fit: { across: 2 } },
  margins: { top: 10, header: 0 },
  ...{ gridlines: true, headings: true, centerAcross: true, centerDown: true, acrossFirst: true },
  titleRows: { from: 0, to: 1 },
  titleCols: { from: 0, to: 0 },
  rowBreaks: [5, 12],
  colBreaks: [2],
  rowsPerPage: 30,
  header: '&Rright&Lleft', // the order it was written in stays
  footer: '&P / &N',
  first: { header: '', footer: 'cover' },
  even: { header: 'even', footer: '&G' },
  pictures: [{ text: 'evenFooter', part: 'center', image: 'logo', width: 30, height: 10 }],
  ...{ textsKeepSize: true, textsKeepPlace: true, firstPage: 3, rowHeight: 20 },
};

describe('the print panel of a sheet with its own page settings', () => {
  it('shows all of them, and keeps them as they are', () => {
    const { button, doc, field, notify, panel, tab } = open(every);
    expect(field(t('dialog.print.rowBreaks')).value).toBe('6, 13');
    expect(field(t('dialog.print.colBreaks')).value).toBe('C');
    expect(field(t('dialog.print.titleRows')).value).toBe('1:2');
    expect(field(t('dialog.print.titleCols')).value).toBe('A:A');
    expect(field(t('dialog.print.pagesAcross')).value).toBe('2');
    expect(field(t('dialog.print.pagesDown')).value).toBe('');
    expect(panel.textContent).toContain(t('dialog.print.sheet.keeps'));
    button('dialog.print.keep').click();
    expect(doc.activeSheet.pageSetup).toEqual(every);
    expect(tab.history.entries).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('keeps what is changed, as one change to undo', () => {
    const { button, doc, notify, set, state, tab } = open(every);
    set('dialog.print.scaling', 'percent');
    set('dialog.print.scale', '85');
    set('dialog.print.titleRows', ' $3 ');
    set('dialog.print.titleCols', 'c:b');
    set('dialog.print.rowBreaks', '21、 11');
    set('dialog.print.colBreaks', '');
    set('dialog.print.header.center', 'mid');
    set('dialog.print.evenTexts', false);
    set('dialog.print.firstPage', '');
    button('dialog.print.keep').click();
    expect(doc.activeSheet.pageSetup).toEqual({
      ...every,
      ...{ fit: undefined, colBreaks: undefined, firstPage: undefined },
      ...{ even: undefined, pictures: undefined }, // the picture was in the texts of even pages
      scale: 85,
      titleRows: { from: 2, to: 2 },
      titleCols: { from: 1, to: 2 },
      rowBreaks: [10, 20],
      header: '&Lleft&Cmid&Rright',
    });
    expect(notify).toHaveBeenCalledWith(t('notify.pageSetupKept'));
    state.undo(tab);
    expect(doc.activeSheet.pageSetup).toEqual(every);
  });

  it('prints with them and keeps them, but not those of the browser', () => {
    const { button, doc, set } = open(every);
    const usual = getPrintSettings().page;
    set('dialog.print.orientation', 'portrait');
    button('dialog.print.print').click();
    expect(print).toHaveBeenCalledTimes(1);
    expect(doc.activeSheet.pageSetup?.landscape).toBeUndefined();
    expect(getPrintSettings().page).toEqual(usual);
  });

  it('does not say a paper the sheet has none of, until another is chosen', () => {
    const { button, doc, field, set } = open({ landscape: true });
    expect(field(t('dialog.print.paper')).value).toBe('A4');
    set('dialog.print.gridlines', true);
    button('dialog.print.keep').click();
    expect(doc.activeSheet.pageSetup).toEqual({ landscape: true, gridlines: true });
    set('dialog.print.paper', 'A3');
    button('dialog.print.keep').click();
    expect(doc.activeSheet.pageSetup?.paper).toBe('A3');
  });

  it('follows the sheet when its settings change elsewhere', () => {
    const { field, state, tab } = open(every);
    setPageSetup(state, tab, { rowBreaks: [40] });
    expect(field(t('dialog.print.rowBreaks')).value).toBe('41');
  });

  it('only prints with others when the file is protected', () => {
    const { button, doc, panel, set, tab } = open(every);
    tab.readOnly = true;
    set('dialog.print.orientation', 'portrait');
    button('dialog.print.print').click();
    expect(print).toHaveBeenCalledTimes(1);
    expect(doc.activeSheet.pageSetup).toEqual(every);
    expect(panel.isConnected).toBe(true);
  });
});

describe('the print panel of a sheet without', () => {
  it('starts from the settings of the browser, which printing changes and keeping does not', () => {
    const { button, doc, panel, set } = open(null);
    expect(panel.textContent).toContain(t('dialog.print.sheet.canKeep'));
    set('dialog.print.paper', 'A5');
    set('dialog.print.rowBreaks', '9');
    button('dialog.print.print').click();
    expect(doc.activeSheet.pageSetup).toBeNull();
    expect(getPrintSettings().page).toMatchObject({ paper: 'A5' });
    expect(getPrintSettings().page.rowBreaks).toBeUndefined();
    button('dialog.print.keep').click();
    expect(doc.activeSheet.pageSetup).toMatchObject({ paper: 'A5', rowBreaks: [8] });
  });

  it('cannot keep them with a CSV table', () => {
    const { button, set } = open(null, { csv: true });
    expect(button('dialog.print.keep').hidden).toBe(true);
    set('dialog.print.orientation', 'landscape');
    button('dialog.print.print').click();
    expect(getPrintSettings().page.landscape).toBe(true);
  });
});

describe('what a print panel cannot read', () => {
  it.each([
    ['dialog.print.titleRows', 'A:B'],
    ['dialog.print.titleRows', '0'],
    ['dialog.print.titleRows', '1:2:3'],
    ['dialog.print.titleCols', '1'],
    ['dialog.print.rowBreaks', '1'],
    ['dialog.print.rowBreaks', '4;5'],
    ['dialog.print.colBreaks', 'A'],
    ['dialog.print.margin.top', '-1'],
    ['dialog.print.margin.left', '200'],
    ['dialog.print.rowsPerPage', ''],
    ['dialog.print.firstPage', '1.5'],
    ['dialog.print.header.left', 'x'.repeat(260)],
  ])('%s as %j is said, and nothing prints or is kept', (key, text) => {
    const { button, problem, set } = open(null);
    expect(problem()).toBe('');
    set(key, text);
    expect(problem()).not.toBe('');
    expect(button('dialog.print.print').disabled).toBe(true);
    expect(button('dialog.print.keep').disabled).toBe(true);
    set(key, key.includes('rowsPerPage') ? '0' : key.includes('margin') ? '5' : '');
    expect(problem()).toBe('');
  });
});
