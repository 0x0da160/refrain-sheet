// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The main toolbar and View > Customize Toolbar…: which commands it can
 * hold (menu commands with an icon), what it shows by default, its button
 * states, and that choosing, reordering, removing and resetting are kept in
 * this browser's storage only, for each scene (kind of document) apart.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { t } from '../../src/app/i18n';
import { sceneOfDocument } from '../../src/app/scene';
import {
  defaultToolbarItems,
  getToolbarItems as storedItems,
  getToolbarShown,
  setToolbarItems as storeItems,
  setToolbarShown,
} from '../../src/app/prefs/toolbar';
import { LosslessDocument } from '../../src/core/csv/lossless-document';
import { RsfDocument } from '../../src/core/rsf/document';
import { AppToolbar, toolbarCommands } from '../../src/ui/app-toolbar';
import { customizeToolbar } from '../../src/ui/dialogs/toolbar-customize';
import { installTooltips, SHOW_DELAY_MS } from '../../src/ui/tooltip';
import { defaultMenus, type MenuChecks } from '../../src/ui/menu-bar/menus';
import { readBundledCss } from '../support/helpers';
import { stubMenuChecks } from '../support/stub-menu-checks';

/** The spreadsheet scene's toolbar: the one these tests open, unless they say otherwise. */
const DEFAULT_TOOLBAR_ITEMS = defaultToolbarItems('table');
const getToolbarItems = () => storedItems('table');
const setToolbarItems = (ids: readonly string[] | null) => storeItems('table', ids);

const checks = (bold = false): MenuChecks =>
  stubMenuChecks({ formatActive: (key) => bold && key === 'bold' });

function setup(withDoc = true, bold = false) {
  const state = new AppState();
  const ui = new Proxy({} as UiPort, { get: () => vi.fn(async () => null) });
  const commands = new Commands(state, ui, document);
  const toolbar = new AppToolbar(commands, defaultMenus(checks(bold)), () =>
    sceneOfDocument(state.activeTab?.doc),
  );
  document.body.append(toolbar.element);
  let tab = null;
  if (withDoc) {
    tab = state.addTab('t.rsf', RsfDocument.empty('t.rsf', 3, 3), null);
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 0 });
    toolbar.render();
  }
  return { state, commands, toolbar, tab };
}

const ids = (toolbar: AppToolbar) =>
  [...toolbar.element.querySelectorAll<HTMLElement>('[data-command]')].map((b) => b.dataset.command);

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('toolbar: the commands it can hold', () => {
  it('offers every menu command with an icon, once, grouped by menu', () => {
    const available = toolbarCommands(defaultMenus(checks()));
    const byId = new Map(available.map((c) => [c.id, c]));
    expect(byId.get('format.bold')?.menuKey).toBe('menu.format');
    expect(byId.get('edit.undo')?.menuKey).toBe('menu.edit');
    expect(new Set(available.map((c) => c.id)).size).toBe(available.length);
    // Checkable View items without an icon stay menu-only.
    expect(byId.has('view.wrap')).toBe(true);
    expect(byId.has('view.bandedRows')).toBe(false);
    for (const id of DEFAULT_TOOLBAR_ITEMS) {
      expect(byId.has(id), id).toBe(true);
    }
  });
});

describe('toolbar: the bar', () => {
  it('shows the default commands, with dividers between menus', () => {
    const { toolbar } = setup();
    expect(ids(toolbar)).toEqual(DEFAULT_TOOLBAR_ITEMS);
    expect(toolbar.element.querySelectorAll('.app-toolbar-divider').length).toBeGreaterThan(0);
    expect(toolbar.element.getAttribute('role')).toBe('toolbar');
  });

  it('marks unavailable commands and runs available ones', async () => {
    const { state, toolbar, commands, tab } = setup(true);
    const bold = toolbar.element.querySelector<HTMLButtonElement>('[data-command="format.bold"]')!;
    expect(bold.getAttribute('aria-disabled')).toBe('false');
    bold.click();
    await Promise.resolve();
    expect(commands.isFormatActive(tab!, 'bold')).toBe(true);
    // Removing the selection turns it off.
    state.setSelection(tab!, null, null);
    toolbar.render();
    expect(toolbar.element.querySelector('[data-command="format.bold"]')!.getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('is not shown on the home screen, and cannot be customized there', () => {
    const { toolbar, commands } = setup(false);
    expect(toolbar.element.hidden).toBe(true);
    expect(toolbar.element.querySelector('[data-command]')).toBeNull();
    expect(commands.isEnabled('view.customizeToolbar')).toBe(false);
  });

  it('shows a checked command as pressed', () => {
    const { toolbar } = setup(true, true);
    expect(toolbar.element.querySelector('[data-command="format.bold"]')!.getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('can be hidden from the View menu', async () => {
    const { toolbar, commands } = setup();
    await commands.run('view.toolbar');
    expect(getToolbarShown()).toBe(false);
    toolbar.render();
    expect(toolbar.element.hidden).toBe(true);
    setToolbarShown(true);
    toolbar.render();
    expect(toolbar.element.hidden).toBe(false);
  });

  it('keeps stored commands in order and skips ones it does not know', () => {
    setToolbarItems(['sheet.sort', 'no.such.command', 'edit.undo']);
    const { toolbar } = setup();
    expect(ids(toolbar)).toEqual(['sheet.sort', 'edit.undo']);
    localStorage.setItem('refrain-csv-html.toolbarItems.table', '{not json');
    expect(getToolbarItems()).toEqual(DEFAULT_TOOLBAR_ITEMS);
  });
});

describe('toolbar: Customize Toolbar…', () => {
  const open = () => {
    const { toolbar } = setup();
    const onChange = vi.fn(() => toolbar.render());
    void customizeToolbar(toolbar.available, 'table', onChange);
    const rows = () => [...document.querySelectorAll<HTMLElement>('.tool-row')].map((r) => r.dataset.command);
    const tool = (id: string, control: string) =>
      document.querySelector<HTMLButtonElement>(
        `.tool-row[data-command="${id}"] [data-control="${control}"]`,
      )!;
    return { toolbar, onChange, rows, tool };
  };

  it('moves, removes and adds commands, saving each change at once', () => {
    const { toolbar, onChange, rows, tool } = open();
    expect(rows()).toEqual(DEFAULT_TOOLBAR_ITEMS);
    expect(tool('file.save', 'up').disabled).toBe(true);
    tool('edit.undo', 'up').click();
    expect(rows().slice(0, 2)).toEqual(['edit.undo', 'file.save']);
    expect(getToolbarItems().slice(0, 2)).toEqual(['edit.undo', 'file.save']);
    expect(ids(toolbar).slice(0, 2)).toEqual(['edit.undo', 'file.save']);
    tool('file.save', 'remove').click();
    expect(rows()).not.toContain('file.save');
    const add = document.querySelector<HTMLSelectElement>('#toolbar-customize-add')!;
    add.value = 'data.runSqlQuery';
    [...document.querySelectorAll<HTMLButtonElement>('.side-panel button')]
      .find((b) => b.textContent === t('dialog.toolbar.add'))!
      .click();
    expect(getToolbarItems()[getToolbarItems().length - 1]).toBe('data.runSqlQuery');
    expect(ids(toolbar)).toContain('data.runSqlQuery');
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('Reset goes back to the default set', () => {
    const { rows, tool } = open();
    tool('sheet.filter', 'remove').click();
    [...document.querySelectorAll<HTMLButtonElement>('.side-panel button')]
      .find((b) => b.textContent === t('dialog.toolbar.reset'))!
      .click();
    expect(localStorage.getItem('refrain-csv-html.toolbarItems.table')).toBeNull();
    expect(rows()).toEqual(DEFAULT_TOOLBAR_ITEMS);
  });
});

describe('toolbar: which commands apply here', () => {
  it('turns cell formatting off on a Markdown sheet, saying why', () => {
    const { state, toolbar, tab } = setup(true);
    // Not on the Markdown toolbar by default: only when someone puts them there.
    // (Bold and Italic are: on a Markdown sheet they act on its formatted text.)
    storeItems('markdown', ['format.underline', 'edit.cut', 'sheet.sort']);
    state.addMarkdownSheet(tab!, 'Notes');
    toolbar.render();
    const underline = toolbar.element.querySelector<HTMLButtonElement>('[data-command="format.underline"]')!;
    expect(underline.getAttribute('aria-disabled')).toBe('true');
    expect(underline.dataset.tooltip).toContain(t('menu.format.textSheetTooltip'));
    expect(underline.getAttribute('aria-description')).toBe(t('menu.format.textSheetTooltip'));
    // Cut/Copy/Paste stay on: there they act on the sheet's text editor.
    const cut = toolbar.element.querySelector<HTMLButtonElement>('[data-command="edit.cut"]')!;
    expect(cut.getAttribute('aria-disabled')).toBe('false');
    const sort = toolbar.element.querySelector<HTMLButtonElement>('[data-command="sheet.sort"]')!;
    expect(sort.getAttribute('aria-disabled')).toBe('true');
  });

  it('turns cell formatting off while a shape is picked', async () => {
    const { state, commands, toolbar, tab } = setup(true);
    await commands.run('insert.rectangle');
    const doc = tab!.doc as RsfDocument;
    state.objectSelection.select(tab!, [doc.objects[0].id]);
    toolbar.render();
    const bold = toolbar.element.querySelector<HTMLButtonElement>('[data-command="format.bold"]')!;
    expect(bold.getAttribute('aria-disabled')).toBe('true');
    expect(bold.dataset.tooltip).toContain(t('menu.format.objectsTooltip'));
    state.objectSelection.select(tab!, []);
    toolbar.render();
    expect(toolbar.element.querySelector('[data-command="format.bold"]')!.getAttribute('aria-disabled')).toBe(
      'false',
    );
  });
});

describe('toolbar: tooltips', () => {
  it('uses the quick tooltip instead of the browser title', () => {
    vi.useFakeTimers();
    try {
      const { toolbar } = setup(true);
      installTooltips();
      const bold = toolbar.element.querySelector<HTMLButtonElement>('[data-command="format.bold"]')!;
      expect(bold.hasAttribute('title')).toBe(false);
      bold.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
      const tip = () => document.querySelector<HTMLElement>('.app-tooltip');
      expect(tip()?.hidden ?? true).toBe(true);
      vi.advanceTimersByTime(SHOW_DELAY_MS);
      expect(tip()!.hidden).toBe(false);
      expect(tip()!.textContent).toContain(t('menu.format.bold'));
      // Moving straight to the next button shows its tooltip at once.
      const italic = toolbar.element.querySelector<HTMLButtonElement>('[data-command="format.italic"]')!;
      bold.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: italic }));
      italic.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
      expect(tip()!.textContent).toContain(t('menu.format.italic'));
      italic.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      expect(tip()!.hidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('toolbar: settings', () => {
  it('File > Settings… shows or hides the toolbar', async () => {
    const state = new AppState();
    const ui = new Proxy({} as UiPort, {
      get: (_, key) =>
        key === 'chooseSettings'
          ? vi.fn(async (current: { showToolbar: boolean }) => ({ ...current, showToolbar: false }))
          : vi.fn(async () => null),
    });
    const commands = new Commands(state, ui, document);
    expect(getToolbarShown()).toBe(true);
    await commands.run('app.settings');
    expect(getToolbarShown()).toBe(false);
  });
});

describe('toolbar: Customize Toolbar… drag', () => {
  it('drags a row by its grip to a new place', () => {
    const { toolbar } = setup();
    void customizeToolbar(toolbar.available, 'table', () => toolbar.render());
    const rows = [...document.querySelectorAll<HTMLElement>('.tool-row')];
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => ({ top: i * 20, height: 20, bottom: i * 20 + 20 }) as DOMRect;
    });
    const grip = rows[0].querySelector<HTMLElement>('.tool-row-grip')!;
    const pointer = (type: string, clientY: number) =>
      Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientY }), { pointerId: 1 });
    grip.dispatchEvent(pointer('pointerdown', 10));
    grip.dispatchEvent(pointer('pointermove', 55));
    expect(rows[2].classList.contains('drop-after')).toBe(true);
    grip.dispatchEvent(pointer('pointerup', 55));
    expect(getToolbarItems().slice(0, 3)).toEqual(['edit.undo', 'edit.redo', 'file.save']);
    expect(ids(toolbar).slice(0, 3)).toEqual(['edit.undo', 'edit.redo', 'file.save']);
  });

  it('Escape cancels a drag', () => {
    const { toolbar } = setup();
    void customizeToolbar(toolbar.available, 'table', () => toolbar.render());
    const rows = [...document.querySelectorAll<HTMLElement>('.tool-row')];
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => ({ top: i * 20, height: 20, bottom: i * 20 + 20 }) as DOMRect;
    });
    const grip = rows[0].querySelector<HTMLElement>('.tool-row-grip')!;
    const pointer = (type: string, clientY: number) =>
      Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientY }), { pointerId: 1 });
    grip.dispatchEvent(pointer('pointerdown', 10));
    grip.dispatchEvent(pointer('pointermove', 55));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    grip.dispatchEvent(pointer('pointerup', 55));
    expect(getToolbarItems()).toEqual(DEFAULT_TOOLBAR_ITEMS);
  });
});

describe('toolbar: one arrangement per scene', () => {
  const csv = () => LosslessDocument.fromBytes(new TextEncoder().encode('a,b\n1,2\n'));

  it('keeps each kind of document its own arrangement', () => {
    const { state, toolbar } = setup();
    storeItems('csv', ['sheet.sort', 'edit.undo']);
    expect(ids(toolbar)).toEqual(DEFAULT_TOOLBAR_ITEMS);
    const csvTab = state.addTab('t.csv', csv(), null);
    toolbar.render();
    expect(ids(toolbar)).toEqual(['sheet.sort', 'edit.undo']);
    expect(toolbar.element.dataset.scene).toBe('csv');
    state.activateTab(state.tabs[0].id);
    toolbar.render();
    expect(ids(toolbar)).toEqual(DEFAULT_TOOLBAR_ITEMS);
    expect(csvTab.doc.kind).toBe('csv');
  });

  it('says which kind of document the arrangement is for, and opens it to change', async () => {
    const { state, toolbar, tab } = setup();
    const note = () => toolbar.element.querySelector('.app-toolbar-scene')!.textContent;
    expect(note()).toBe(t('toolbar.sceneNote', { scene: t('toolbar.scene.table') }));
    state.addMarkdownSheet(tab!, 'Notes');
    toolbar.render();
    expect(note()).toBe(t('toolbar.sceneNote', { scene: t('toolbar.scene.markdown') }));
    const rearrange = toolbar.element.querySelector<HTMLButtonElement>('.app-toolbar-customize')!;
    expect(rearrange.textContent).toBe(t('toolbar.rearrange'));
    // A phone shows only its icon, so the name is also its accessible name and tooltip.
    expect(rearrange.getAttribute('aria-label')).toBe(t('toolbar.rearrange'));
    expect(rearrange.dataset.tooltip).toBe(t('toolbar.rearrange'));
  });

  it('changes only the scene the panel was opened for, and says which', () => {
    const { toolbar } = setup();
    void customizeToolbar(toolbar.available, 'markdown', () => toolbar.render());
    expect(document.querySelector('.side-panel')!.textContent).toContain(
      t('dialog.toolbar.note', { scene: t('toolbar.scene.markdown') }),
    );
    document
      .querySelector<HTMLButtonElement>('.tool-row[data-command="file.save"] [data-control="remove"]')!
      .click();
    expect(storedItems('markdown')).not.toContain('file.save');
    expect(storedItems('table')).toEqual(DEFAULT_TOOLBAR_ITEMS);
    expect(ids(toolbar)).toEqual(DEFAULT_TOOLBAR_ITEMS);
  });

  it('carries an arrangement saved before the scenes over to spreadsheets and CSV', () => {
    localStorage.setItem('refrain-csv-html.toolbarItems', JSON.stringify(['sheet.filter', 'file.save']));
    expect(storedItems('table')).toEqual(['sheet.filter', 'file.save']);
    expect(storedItems('csv')).toEqual(['sheet.filter', 'file.save']);
    expect(storedItems('markdown')).toEqual(defaultToolbarItems('markdown'));
    expect(localStorage.getItem('refrain-csv-html.toolbarItems')).toBeNull();
    // From then on, each changes on its own.
    storeItems('table', null);
    expect(storedItems('table')).toEqual(DEFAULT_TOOLBAR_ITEMS);
    expect(storedItems('csv')).toEqual(['sheet.filter', 'file.save']);
  });

  it('keeps a scene its own arrangement when an old one is still stored', () => {
    storeItems('csv', ['edit.undo']);
    localStorage.setItem('refrain-csv-html.toolbarItems', JSON.stringify(['sheet.filter']));
    expect(storedItems('csv')).toEqual(['edit.undo']);
    expect(storedItems('table')).toEqual(['sheet.filter']);
  });
});

describe('toolbar: what each scene starts with', () => {
  const available = () => new Set(toolbarCommands(defaultMenus(checks())).map((c) => c.id as string));

  it('starts every scene with commands the toolbar can hold, beginning with Save, Undo and Redo', () => {
    const can = available();
    for (const scene of ['table', 'csv', 'markdown', 'data', 'text'] as const) {
      const items = defaultToolbarItems(scene);
      expect(items.slice(0, 3), scene).toEqual(['file.save', 'edit.undo', 'edit.redo']);
      for (const id of items) {
        expect(can.has(id), `${scene}: ${id}`).toBe(true);
      }
    }
  });

  it('leaves cell formatting off where it cannot be used', () => {
    for (const scene of ['csv', 'data', 'text'] as const) {
      expect(
        defaultToolbarItems(scene).filter((id) => id.startsWith('format.')),
        scene,
      ).toEqual([]);
    }
    // Bold and Italic act on a Markdown sheet's formatted text.
    expect(defaultToolbarItems('markdown').filter((id) => id.startsWith('format.'))).toEqual([
      'format.bold',
      'format.italic',
    ]);
    expect(defaultToolbarItems('table')).toContain('format.numberFormat');
    expect(defaultToolbarItems('csv')).toEqual(
      expect.arrayContaining(['sheet.sort', 'sheet.filter', 'search.find']),
    );
    expect(defaultToolbarItems('text')).toContain('search.find');
  });

  it("names a scene's main commands beside their icons, without the menu's ellipsis", () => {
    const { state, toolbar } = setup();
    const named = () =>
      [...toolbar.element.querySelectorAll<HTMLElement>('.app-toolbar-named')].map((b) => b.dataset.command);
    expect(named()).toEqual(['format.numberFormat', 'sheet.sort', 'sheet.filter']);
    const sort = toolbar.element.querySelector<HTMLElement>('[data-command="sheet.sort"]')!;
    expect(sort.querySelector('.button-label')!.textContent).toBe(t('menu.sheet.sort').replace(/…$/, ''));
    expect(sort.getAttribute('aria-label')).toBe(t('menu.sheet.sort'));
    expect(toolbar.element.querySelector('[data-command="format.bold"] .button-label')).toBeNull();
    state.addTab('t.csv', LosslessDocument.fromBytes(new TextEncoder().encode('a\n')), null);
    toolbar.render();
    expect(named()).toEqual(['sheet.sort', 'sheet.filter', 'search.find']);
    state.addMarkdownSheet(state.addTab('n.rsf', RsfDocument.empty('n.rsf', 1, 1), null), 'Notes');
    toolbar.render();
    expect(named()).toEqual(['markdown.link', 'markdown.table', 'markdown.formatted', 'markdown.source']);
    state.addJsonSheet(state.addTab('d.rsf', RsfDocument.empty('d.rsf', 1, 1), null), 'Data');
    toolbar.render();
    expect(named()).toEqual(['source.format', 'source.checkSyntax', 'source.editAsTable']);
  });

  it('gives JSON and YAML their own tools: Format Document, Check Syntax, Edit as Table and the preview', () => {
    expect(defaultToolbarItems('data').slice(3)).toEqual([
      'source.format',
      'source.checkSyntax',
      'source.editAsTable',
      'view.preview',
    ]);
  });

  it('scrolls sideways only under a finger, and still lets the page pinch-zoom', () => {
    const rule = /\.app-toolbar \{([^}]*)\}/.exec(readBundledCss())?.[1] ?? '';
    expect(rule).toMatch(/overflow:\s*auto hidden;/);
    expect(rule).toMatch(/touch-action:\s*pan-x pinch-zoom;/);
  });
});
