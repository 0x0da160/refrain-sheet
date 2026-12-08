// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A phone has no menu bar (design system D-56): the bottom action bar offers
 * Undo, Type, Format, Insert and All Actions, and All Actions lists every
 * menu on one whole-screen page, with the action search at the top and each
 * submenu on a page of its own that slides in from the right. CSS decides
 * which of the two the screen shows, which jsdom does not evaluate, so these
 * tests cover what each one offers and does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { t } from '../../src/app/i18n';
import { MenuBar } from '../../src/ui/menu-bar';
import { ActionBar } from '../../src/ui/menu-bar/action-bar';
import type { MenuChecks } from '../../src/ui/menu-bar/menus';
import { doc } from '../helpers';

function stubUi(): UiPort {
  return {
    confirmValidation: vi.fn(async () => true),
    confirmUnsaved: vi.fn(async () => 'discard' as const),
    confirmChangedOnDisk: vi.fn(async () => 'overwrite' as const),
    chooseSaveOptions: vi.fn(async () => null),
    promptDriveName: async () => null,
    promptRsfPassword: async () => null,
    promptNewRsfPassword: async () => null,
    confirmUnrepresentable: vi.fn(async () => false),
    notifyNcr: vi.fn(async () => undefined),
    confirmUndecodableEdit: vi.fn(async () => true),
    chooseReopen: vi.fn(async () => null),
    chooseFileType: async () => null,
    confirmConvert: vi.fn(async () => true),
    explainRsfSave: vi.fn(async () => true),
    chooseExportCsv: vi.fn(async () => null),
    confirmExportXlsx: vi.fn(async () => true),
    confirmExportJson: vi.fn(async () => true),
    chooseInsertShift: vi.fn(async () => null),
    confirmFlashFill: vi.fn(async () => false),
    chooseFilter: vi.fn(async () => null),
    chooseColumnMenu: vi.fn(async () => null),
    chooseSort: vi.fn(async () => null),
    chooseDataValidation: vi.fn(async () => null),
    chooseConditionalFormat: vi.fn(async () => null),
    chooseCellComment: vi.fn(async () => null),
    promptSheetName: vi.fn(async () => null),
    chooseSheetTabColor: vi.fn(async () => null),
    promptFolderName: vi.fn(async () => null),
    chooseFolder: vi.fn(async () => null),
    confirmDeleteSheet: vi.fn(async () => true),
    chooseExportSheet: vi.fn(async () => null),
    confirmReplaceAllWorkbook: vi.fn(async () => true),
    confirmRangeMoveOverwrite: vi.fn(async () => true),
    promptMoveTarget: vi.fn(async () => null),
    promptGoToCell: vi.fn(async () => null),
    promptRowHeight: vi.fn(async () => null),
    confirm: vi.fn(async () => true),
    requestEditing: vi.fn(async () => true),
    showMessage: vi.fn(async () => undefined),
    notify: vi.fn(),
    openFindBar: vi.fn(),
    findNext: vi.fn(),
    showAbout: vi.fn(),
    showFormulaHelp: vi.fn(),
    showSqlQuery: vi.fn(async () => undefined),
    showAiAssistant: vi.fn(),
    showDiff: vi.fn(async () => undefined),
    showPivot: vi.fn(async () => undefined),
    chooseSettings: vi.fn(async () => null),
    chooseTimezone: vi.fn(async () => null),
    chooseDisplayLanguage: vi.fn(async () => null),
    chooseVersionHistory: vi.fn(async () => null),
    confirmHistoryCapExceeded: vi.fn(async () => true),
    chooseTextColor: vi.fn(async () => null),
    chooseBackgroundColor: vi.fn(async () => null),
    chooseBorders: vi.fn(async () => null),
    chooseNumberFormat: vi.fn(async () => null),
    chooseFont: vi.fn(async () => null),
    chooseMarkdownBlockKind: vi.fn(async () => null),
    chooseMarkdownLink: vi.fn(async () => null),
    chooseRecentFile: vi.fn(async () => null),
    setBusy: vi.fn(),
  };
}

function menuChecks(): MenuChecks {
  return {
    wrap: () => false,
    stickyFirstRow: () => false,
    sheetTabsVertical: () => false,
    stickyFirstColumn: () => false,
    freezeAtSelection: () => false,
    sheetFont: () => 'biz-ud',
    bandedRows: () => false,
    gridlines: () => true,
    highlightRow: () => true,
    highlightCol: () => false,
    zoom: () => 100,
    toolbar: () => true,
    fullscreen: () => false,
    formatActive: () => false,
    alignActive: () => false,
    driveAvailable: () => false,
    protectedDoc: () => false,
    sheetLocked: () => false,
    headerFilter: () => false,
  };
}

function setup() {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const bar = new MenuBar(commands, menuChecks());
  document.body.append(bar.element);
  return { state, commands, bar };
}

const dialog = (): HTMLDialogElement | null =>
  document.querySelector<HTMLDialogElement>('dialog.all-actions');
const title = (): string | null | undefined => dialog()?.querySelector('.all-actions-title')?.textContent;
const headings = (): Array<string | null> =>
  Array.from(document.querySelectorAll('.all-actions-heading')).map((h) => h.textContent);
const row = (selector: string): HTMLButtonElement =>
  dialog()!.querySelector<HTMLButtonElement>(`.all-actions-item${selector}`)!;
const escape = (): void => {
  dialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
};

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  // jsdom does not implement <dialog>.showModal(); the shim only needs to make
  // the element "open" (see version-history-preview.test.ts).
  const proto = HTMLDialogElement.prototype as unknown as { showModal?: () => void; close?: () => void };
  if (typeof proto.showModal !== 'function') {
    proto.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('All Actions', () => {
  it('lists every menu under its name on the first page, with the search at the top', () => {
    const { bar } = setup();
    bar.allActions.open();

    expect(dialog()?.open).toBe(true);
    expect(title()).toBe(t('allActions.title'));
    expect(headings()).toEqual(
      [
        'menu.file',
        'menu.edit',
        'menu.view',
        'menu.insert',
        'menu.format',
        'menu.data',
        'menu.sheet',
        'menu.help',
      ].map((key) => t(key)),
    );
    expect(dialog()!.querySelector<HTMLElement>('.all-actions-search')!.hidden).toBe(false);
    expect(dialog()!.querySelector<HTMLElement>('.all-actions-back')!.hidden).toBe(true);
    expect(row('[data-command="file.save"]')).not.toBeNull();
  });

  it('opens a submenu as its own page, and Back returns to the list', () => {
    const { bar } = setup();
    bar.allActions.open();

    row('[data-submenu="menu.file.export"]').click();
    expect(title()).toBe(t('menu.file.export'));
    expect(headings()).toEqual([]);
    expect(dialog()!.querySelector<HTMLElement>('.all-actions-search')!.hidden).toBe(true);
    expect(dialog()!.querySelector('.all-actions-body')!.getAttribute('data-motion')).toBe('forward');

    dialog()!.querySelector<HTMLButtonElement>('.all-actions-back')!.click();
    expect(title()).toBe(t('allActions.title'));
    expect(dialog()!.querySelector('.all-actions-body')!.getAttribute('data-motion')).toBe('back');
  });

  it('goes back a page on Escape, and closes from the first page', () => {
    const { bar } = setup();
    bar.allActions.open();
    row('[data-submenu="menu.file.export"]').click();

    escape();
    expect(title()).toBe(t('allActions.title'));
    escape();
    expect(dialog()).toBeNull();
    expect(bar.allActions.isOpen).toBe(false);
  });

  it('opens on one menu, with Back to every menu', () => {
    const { bar } = setup();
    bar.allActions.open({ menu: 'menu.format' });

    expect(title()).toBe(t('menu.format'));
    expect(dialog()!.querySelector<HTMLElement>('.all-actions-back')!.hidden).toBe(false);
    escape();
    expect(title()).toBe(t('allActions.title'));
  });

  it('finds an action by name and says where it is, or that nothing matched', () => {
    const { bar } = setup();
    bar.allActions.open({ search: true });
    const input = dialog()!.querySelector<HTMLInputElement>('.all-actions-search-input')!;
    expect(document.activeElement).toBe(input);

    input.value = 'save';
    input.dispatchEvent(new Event('input'));
    const first = dialog()!.querySelector('.all-actions-item');
    expect(first?.getAttribute('data-command')).toBe('file.save');
    expect(first?.querySelector('.all-actions-place')?.textContent).toBe(t('menu.file'));
    expect(headings()).toEqual([]);

    input.value = 'zzqx';
    input.dispatchEvent(new Event('input'));
    expect(dialog()!.querySelector('.all-actions-note')?.textContent).toBe(
      t('actionSearch.none', { query: 'zzqx' }),
    );
  });

  it('closes, runs the action, and lists it first among the recent ones next time', () => {
    const { bar, commands, state } = setup();
    state.addTab('a.csv', doc('a,b\n'), null);
    const run = vi.spyOn(commands, 'run');
    bar.allActions.open();

    row('[data-command="view.wrap"]').click();
    expect(dialog()).toBeNull();
    expect(run).toHaveBeenCalledWith('view.wrap');

    bar.allActions.open();
    expect(headings()[0]).toBe(t('actionSearch.recent'));
    const recent = dialog()!.querySelector('.all-actions-section .all-actions-item');
    expect(recent?.getAttribute('data-command')).toBe('view.wrap');
  });

  it('greys an action that cannot run now and says why in full', () => {
    const { bar, commands, state } = setup();
    // A CSV file cannot keep bold text.
    state.addTab('a.csv', doc('a,b\n'), null);
    bar.allActions.open();

    const bold = row('[data-command="format.bold"]');
    expect(bold.disabled).toBe(true);
    const reason = commands.disabledReason('format.bold');
    expect(reason).toBeTruthy();
    expect(bold.querySelector('.all-actions-reason')?.textContent).toBe(reason);
  });

  it('takes Search Actions at a phone width, where the menu bar is hidden', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('43.75em') }));
    const { bar } = setup();
    bar.openSearch();

    expect(dialog()?.open).toBe(true);
    expect(document.activeElement?.classList.contains('all-actions-search-input')).toBe(true);
  });
});

describe('the bottom action bar', () => {
  function barWith(state: AppState) {
    const commands = new Commands(state, stubUi(), document);
    const host = {
      startTyping: vi.fn(),
      canStartTyping: () => state.activeTab !== null,
      openAllActions: vi.fn(),
    };
    const actionBar = new ActionBar(commands, host);
    document.body.append(actionBar.element);
    const button = (id: string) =>
      actionBar.element.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)!;
    return { actionBar, host, button };
  }

  it('offers Undo, Type, Format, Insert and All Actions, in that order', () => {
    const { actionBar } = barWith(new AppState());
    const labels = Array.from(actionBar.element.querySelectorAll('.action-bar-label')).map(
      (l) => l.textContent,
    );
    expect(labels).toEqual(['undo', 'type', 'format', 'insert', 'all'].map((id) => t(`actionBar.${id}`)));
    expect(actionBar.element.getAttribute('aria-label')).toBe(t('actionBar.label'));
  });

  it('opens All Actions on the Format or Insert menu, or on every menu', () => {
    const { host, button } = barWith(new AppState());
    button('format').click();
    button('insert').click();
    button('all').click();
    expect(host.openAllActions.mock.calls).toEqual([
      [{ menu: 'menu.format' }],
      [{ menu: 'menu.insert' }],
      [],
    ]);
  });

  it('starts typing only when a sheet is open, and undoes only what can be undone', () => {
    const state = new AppState();
    const { actionBar, host, button } = barWith(state);
    expect(button('type').disabled).toBe(true);
    expect(button('undo').disabled).toBe(true);

    state.addTab('a.csv', doc('a,b\n'), null);
    actionBar.render();
    expect(button('type').disabled).toBe(false);
    button('type').click();
    expect(host.startTyping).toHaveBeenCalledOnce();
  });
});
