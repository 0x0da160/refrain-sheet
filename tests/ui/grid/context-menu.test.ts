// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The grid's cell/header right-click menu was reorganized into submenus by
 * feature group (#396), the same "long flat menu → submenus" treatment
 * already applied to the top menu bar (#280, see `tests/ui/menu-bar/menus.test.ts`) —
 * Copy/Paste/Select All stay at the top level as the highest-frequency
 * actions, and the rest is grouped into an "Edit" submenu and a
 * "Rows & Columns" submenu (reusing the top menu bar's exact group labels).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { Grid } from '../../../src/ui/grid';
import { doc } from '../../support/helpers';
import { stubUi as sharedStubUi, PLAIN_CSV_EXPORT } from '../../support/stub-ui';

function stubUi(): UiPort {
  return sharedStubUi({
    chooseExportCsv: vi.fn(async () => ({ ...PLAIN_CSV_EXPORT })),
  });
}

function grid3x3() {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  const tab = state.addTab('s.csv', doc('a,b,c\nd,e,f\ng,h,i\n'), null);
  grid.refresh();
  return { state, commands, grid, tab };
}

function openCellContextMenu(grid: Grid, row = 0, col = 0): void {
  const cell = grid.element.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`)!;
  cell.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
  );
}

function topLevelLabels(): (string | null)[] {
  return Array.from(document.querySelectorAll('.context-menu:not(.submenu) > .menu-item .label')).map(
    (el) => el.textContent,
  );
}

function openSubmenu(label: string): void {
  const parent = Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu > .menu-item')).find(
    (b) => b.querySelector('.label')?.textContent === label,
  )!;
  parent.click();
}

function submenuLabels(): (string | null)[] {
  return Array.from(document.querySelectorAll('.context-menu.submenu > .menu-item .label')).map(
    (el) => el.textContent,
  );
}

/** The `depth`-th open submenu (1 = the first level) and its items by label. */
function submenuItem(depth: number, label: string): HTMLButtonElement {
  const lists = document.querySelectorAll('.context-menu.submenu');
  return Array.from(lists[depth - 1].querySelectorAll<HTMLButtonElement>(':scope > .menu-item')).find(
    (b) => b.querySelector('.label')?.textContent === label,
  )!;
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('the grid right-click menu (#396)', () => {
  it('keeps the clipboard actions first and groups each family the way the menu bar does', () => {
    const { state, grid, tab } = grid3x3();
    state.setSelection(tab, { row: 0, col: 0 }, null);
    openCellContextMenu(grid);

    expect(topLevelLabels()).toEqual([
      t('menu.edit.cut'),
      t('menu.edit.copy'),
      t('menu.edit.copyAs'),
      t('menu.edit.paste'),
      t('menu.edit.pasteSpecial'),
      t('menu.edit.selectAll'),
      t('menu.edit.insertCopied'),
      t('menu.edit.fill'),
      t('menu.edit.moveRange'),
      t('menu.sheet.rowsAndColumns'),
      t('menu.sheet.filterSort'),
      t('menu.format.longText'),
      t('menu.data.comment'),
      t('menu.insert.link'),
      t('menu.edit.revertCell'),
    ]);
  });

  it('shows a leading icon on every item, submenu parents included, like the menu bar', () => {
    const { state, grid, tab } = grid3x3();
    state.setSelection(tab, { row: 0, col: 0 }, null);
    openCellContextMenu(grid);
    const items = Array.from(document.querySelectorAll('.context-menu:not(.submenu) > .menu-item'));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.querySelector('.check .item-icon'), item.textContent ?? '').not.toBeNull();
    }
    openSubmenu(t('menu.sheet.rowsAndColumns'));
    const subItems = Array.from(document.querySelectorAll('.context-menu.submenu > .menu-item'));
    for (const item of subItems) {
      expect(item.querySelector('.check .item-icon'), item.textContent ?? '').not.toBeNull();
    }
  });

  it('offers the same Copy As list as the menu bar, header choices included', () => {
    const { state, grid, tab } = grid3x3();
    state.setSelection(tab, { row: 0, col: 0 }, null);
    openCellContextMenu(grid);

    openSubmenu(t('menu.edit.copyAs'));
    expect(submenuLabels()).toEqual([
      t('menu.edit.copyScreenshot'),
      t('menu.edit.copyAsMarkdownHeaderRow'),
      t('menu.edit.copyAsMarkdownNoHeader'),
      t('menu.edit.copyAsBacklogNoHeader'),
      t('menu.edit.copyAsBacklogHeaderRow'),
      t('menu.edit.copyAsBacklogHeaderCol'),
    ]);
    // Escape closes only the submenu, and focus returns to Copy As.
    submenuItem(1, t('menu.edit.copyAsBacklogHeaderRow')).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(document.querySelectorAll('.context-menu.submenu')).toHaveLength(0);
    expect(document.activeElement?.textContent).toContain(t('menu.edit.copyAs'));
  });

  it('reaches every previously-flat row/column command inside the Rows & Columns submenu', () => {
    const { state, grid, tab } = grid3x3();
    state.setSelection(tab, { row: 0, col: 0 }, null);
    openCellContextMenu(grid);

    openSubmenu(t('menu.sheet.rowsAndColumns'));
    expect(submenuLabels()).toEqual([
      t('menu.sheet.insertRowAbove'),
      t('menu.sheet.insertRowBelow'),
      t('menu.sheet.deleteRows'),
      t('menu.sheet.insertColLeft'),
      t('menu.sheet.insertColRight'),
      t('menu.sheet.deleteCols'),
      t('menu.sheet.autoFitCols'),
      t('menu.hidden.hideRows'),
      t('menu.hidden.hideCols'),
      t('menu.hidden.showRows'),
      t('menu.hidden.showCols'),
    ]);
  });

  it('still runs the underlying command when a grouped item is clicked', () => {
    const { state, grid, commands, tab } = grid3x3();
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const run = vi.spyOn(commands, 'run');
    openCellContextMenu(grid);

    openSubmenu(t('menu.edit.copyAs'));
    // A Markdown table only needs a selection, like the top-level Copy
    // button does, so it is enabled here.
    const noHeader = submenuItem(1, t('menu.edit.copyAsMarkdownNoHeader'));
    expect(noHeader.disabled).toBe(false);
    noHeader.click();

    expect(run).toHaveBeenCalledWith('edit.copyAsMarkdownNoHeader');
    // The whole context menu (including the submenu) closes after a selection.
    expect(document.querySelector('.context-menu')).toBeNull();
  });
});

function openHeaderContextMenu(grid: Grid, attr: 'colhead' | 'rowhead', index = 0): void {
  const header = grid.element.querySelector<HTMLElement>(`[data-${attr}="${index}"]`)!;
  header.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
  );
}

describe('the header right-click menus', () => {
  it('puts whole-column work first on a column header, then the clipboard', () => {
    const { state, grid, tab } = grid3x3();
    openHeaderContextMenu(grid, 'colhead', 1);

    expect(state.selectedRange(tab)).toMatchObject({ left: 1, right: 1, top: 0, bottom: 2 });
    expect(topLevelLabels()).toEqual([
      t('menu.sheet.insertColLeft'),
      t('menu.sheet.insertColRight'),
      t('menu.sheet.deleteCols'),
      t('menu.sheet.autoFitCols'),
      t('menu.hidden.hideCols'),
      t('menu.hidden.showCols'),
      t('menu.groups'),
      t('menu.format.longText'),
      t('menu.sheet.sort'),
      t('menu.sheet.filter'),
      t('menu.sheet.headerFilter'),
      t('menu.data.cleanUp'),
      t('menu.edit.cut'),
      t('menu.edit.copy'),
      t('menu.edit.paste'),
      t('menu.edit.pasteSpecial'),
      t('menu.edit.insertCopiedCols'),
    ]);
  });

  it("offers Clean Up Values' value tools on a column header, enabled on a CSV file", () => {
    const { grid, commands } = grid3x3();
    const run = vi.spyOn(commands, 'run');
    openHeaderContextMenu(grid, 'colhead', 2);
    openSubmenu(t('menu.data.cleanUp'));

    // The tools that work on the values of a column of a CSV file; the file-wide ones stay in the Data menu.
    expect(submenuLabels()).toEqual([
      t('menu.data.trimSpaces'),
      t('menu.data.convertWidth'),
      t('menu.data.changeCase'),
      t('menu.data.removeLineBreaks'),
      t('menu.data.zeroPad'),
      t('menu.data.replaceInColumn'),
      t('menu.data.splitColumn'),
    ]);
    const trim = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.context-menu.submenu > .menu-item'),
    ).find((b) => b.querySelector('.label')?.textContent === t('menu.data.trimSpaces'))!;
    expect(trim.disabled).toBe(false);
    trim.click();

    expect(run).toHaveBeenCalledWith('data.trimSpaces');
  });

  it('puts whole-row work first on a row header, then the clipboard', () => {
    const { state, grid, tab } = grid3x3();
    openHeaderContextMenu(grid, 'rowhead', 2);

    expect(state.selectedRange(tab)).toMatchObject({ top: 2, bottom: 2, left: 0, right: 2 });
    expect(topLevelLabels()).toEqual([
      t('menu.sheet.insertRowAbove'),
      t('menu.sheet.insertRowBelow'),
      t('menu.sheet.deleteRows'),
      t('menu.format.rowHeight'),
      t('menu.hidden.hideRows'),
      t('menu.hidden.showRows'),
      t('menu.groups'),
      t('menu.format.longText'),
      t('menu.edit.cut'),
      t('menu.edit.copy'),
      t('menu.edit.paste'),
      t('menu.edit.pasteSpecial'),
      t('menu.edit.insertCopiedRows'),
    ]);
  });

  it('runs a column command on the right-clicked column', () => {
    const { grid, commands } = grid3x3();
    const run = vi.spyOn(commands, 'run');
    openHeaderContextMenu(grid, 'colhead', 0);

    const insert = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.context-menu:not(.submenu) > .menu-item'),
    ).find((b) => b.querySelector('.label')?.textContent === t('menu.sheet.insertColRight'))!;
    expect(insert.disabled).toBe(false);
    insert.click();

    expect(run).toHaveBeenCalledWith('sheet.insertColRight');
    expect(document.querySelector('.context-menu')).toBeNull();
  });
});
