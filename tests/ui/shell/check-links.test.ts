// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Where the rows of File > Check Before Sending… and the signs in the status bar lead (design system D-111). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import type { EditorDocument } from '../../../src/core/editor-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Worksheet } from '../../../src/core/workbook/worksheet';
import type { Dialogs } from '../../../src/ui/dialogs';
import { Grid } from '../../../src/ui/grid';
import { createCheckLinks } from '../../../src/ui/shell/check-links';
import type { Toasts } from '../../../src/ui/toasts';
import { shimDialogElement } from '../../support/dialog-shim';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  shimDialogElement();
  setLocale('en');
});
afterEach(() => setLocale(locale));

function setup(file: EditorDocument | null, more: Partial<Tab> = {}) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  document.body.append(grid.element);
  const tab = (file && state.addTab('list.csv', file, null, false, more)) as Tab;
  const told = { lossReport: vi.fn(async () => undefined), notify: vi.fn() };
  const panels = { comments: vi.fn(), cells: vi.fn(), status: vi.fn(() => null) };
  const links = createCheckLinks({
    ...{ state, commands, grid },
    dialogs: { showLossReport: told.lossReport } as unknown as Dialogs,
    toasts: { notify: told.notify } as unknown as Toasts,
    commentsPanel: { open: panels.comments } as never,
    validationCheckPanel: { open: panels.cells } as never,
    importCheckPanel: { statusFor: panels.status } as never,
  });
  return { state, tab, links, told, panels };
}

/** A CSV file with a byte no UTF-8 text has at each `x`. */
function unreadable(text: string): EditorDocument {
  const bytes = Uint8Array.from(text, (letter) => (letter === 'x' ? 0xff : letter.charCodeAt(0)));
  return doc(bytes, { encoding: 'utf-8', delimiter: ',' });
}

describe('check links', () => {
  it('go from one unreadable character to the next, and around again', () => {
    const { tab, links, told } = setup(unreadable('a,x\n1,2\nx,3\n'));
    tab.selection = { row: 0, col: 0 };
    const seen = Array.from({ length: 3 }, () => {
      links.nextUnreadable();
      return [tab.selection?.row, tab.selection?.col];
    });
    expect(seen).toEqual([
      [0, 1],
      [2, 0],
      [0, 1],
    ]);
    expect(told.notify).not.toHaveBeenCalled();
  });

  it('say so when there is none left', () => {
    const { links, told } = setup(doc('a,b\n'));
    links.nextUnreadable();
    expect(told.notify).toHaveBeenCalledWith(t('status.undecodable.none'), 'info');
  });

  it('list what is wrong with the rows, and go to the one that is chosen', async () => {
    const { tab, links } = setup(doc('a,b\n1,2\n3\n', { encoding: 'utf-8', delimiter: ',' }));
    links.showProblems();
    const dialog = document.querySelector('dialog')!;
    expect(dialog.textContent).toContain(t('diag.inconsistent-field-count'));
    dialog.querySelector<HTMLButtonElement>('tbody button')!.click();
    await vi.waitFor(() => expect(tab.selection).toMatchObject({ row: 2, col: 0 }));
  });

  it('open nothing for a file in order, or without one', () => {
    for (const file of [doc('a,b\n1,2\n'), RsfDocument.empty('b.rsf', 2, 2), null]) {
      const { links, told } = setup(file);
      links.showProblems();
      links.showNotCarried();
      expect(document.querySelector('dialog')).toBeNull();
      expect(told.lossReport).not.toHaveBeenCalled();
    }
  });

  it('list what of an XLSX file is not shown', () => {
    const xlsx = { notCarried: [] } as unknown as Tab['xlsx'];
    const { links, told } = setup(RsfDocument.empty('b.rsf', 2, 2), { xlsx });
    links.showNotCarried();
    expect(told.lossReport).toHaveBeenCalledTimes(1);
  });

  it('go beside the first hidden rows or columns of a sheet', () => {
    const file = RsfDocument.empty('b.rsf', 6, 6);
    const other = Worksheet.fromValues('two', 'Two', [['1', '2', '3']], 3);
    file.insertSheetAt(1, other);
    file.sheets[0].hiddenRows = [{ from: 2, to: 3 }];
    other.hiddenCols = [{ from: 1, to: 1 }];
    const { tab, links } = setup(file);
    links.goToHidden(file.sheets[0]);
    expect(tab.selection).toMatchObject({ row: 4, col: 0 });
    links.goToHidden(other);
    expect(file.activeSheet).toBe(other);
    expect(tab.selection).toMatchObject({ row: 0, col: 2 });
  });

  it('open the lists of the whole workbook', () => {
    const { links, panels } = setup(RsfDocument.empty('b.rsf', 2, 2));
    links.showComments();
    links.showBrokenCells();
    expect(panels.comments).toHaveBeenCalledWith('workbook');
    expect(panels.cells).toHaveBeenCalledWith('workbook');
  });

  it('ask the check of the import only while a file is open', () => {
    const { links, panels } = setup(null);
    expect(links.importStatus()).toBeNull();
    expect(panels.status).not.toHaveBeenCalled();
  });
});
