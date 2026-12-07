// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Tab-then-Enter row entry (issue #344): after typing across a row with Tab
 * between cells, Enter returns to the column where that row's typing began
 * instead of merely moving one row down from wherever the last Tab landed —
 * matching Excel/Sheets/Calc. A click, an arrow key, or opening a menu
 * interrupts the tracked start column so a later plain Enter behaves as
 * before (same column, next row).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tab } from '../../src/app/state';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { Grid } from '../../src/ui/grid';
import { doc } from '../helpers';

function stubUi(): UiPort {
  const noop = vi.fn();
  const asyncNoop = vi.fn(async () => undefined);
  return {
    confirmValidation: vi.fn(async () => true),
    confirmUnsaved: vi.fn(async () => 'discard' as const),
    confirmChangedOnDisk: vi.fn(async () => 'overwrite' as const),
    chooseSaveOptions: vi.fn(async () => null),
    promptDriveName: async () => null,
    promptRsfPassword: async () => null,
    promptNewRsfPassword: async () => null,
    confirmUnrepresentable: vi.fn(async () => false),
    notifyNcr: asyncNoop,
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
    showMessage: asyncNoop,
    notify: noop,
    openFindBar: noop,
    findNext: noop,
    showAbout: noop,
    showFormulaHelp: noop,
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
    setBusy: noop,
  };
}

function setupGrid(csv: string) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.append(grid.element);
  state.subscribe((e) => (e === 'selection' ? grid.refreshSelection() : grid.refresh()));
  const tab = state.addTab('t.csv', doc(csv), null);
  grid.refresh();
  return { state, grid, commands, tab };
}

/**
 * Type a value into the cell editor and press Tab or Enter. Each Tab/Enter
 * commits and closes the editor without reopening it (matching the real
 * grid), so if no editor is currently open this opens a fresh empty one at
 * the active cell first — exactly what a real keystroke would do via the
 * "type starts a fresh edit" path (`beginsTextEntry`, `grid.ts` ~3438).
 */
function typeAndKey(grid: Grid, tab: Tab, value: string, key: 'Tab' | 'Enter', shiftKey = false): void {
  if (!grid.element.querySelector('.cell-editor')) {
    const sel = tab.selection!;
    grid.openEditor(tab, sel.row, sel.col, '');
  }
  const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
  input.value = value;
  input.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('Enter returns to the Tab-entry start column', () => {
  it('returns to the row-start column after typing across a row with Tab, for every subsequent row', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\ng,h,i\nj,k,l\n');
    typeAndKey(grid, tab, 'Name', 'Tab');
    typeAndKey(grid, tab, 'Score', 'Tab');
    typeAndKey(grid, tab, 'Date', 'Enter');
    expect(tab.selection).toEqual({ row: 1, col: 0 });

    typeAndKey(grid, tab, 'Alice', 'Tab');
    typeAndKey(grid, tab, '90', 'Tab');
    typeAndKey(grid, tab, '2026-01-01', 'Enter');
    expect(tab.selection).toEqual({ row: 2, col: 0 });

    typeAndKey(grid, tab, 'Bob', 'Tab');
    typeAndKey(grid, tab, '75', 'Tab');
    typeAndKey(grid, tab, '2026-02-01', 'Enter');
    expect(tab.selection).toEqual({ row: 3, col: 0 });

    expect(tab.doc.getValue(0, 0)).toBe('Name');
    expect(tab.doc.getValue(1, 0)).toBe('Alice');
    expect(tab.doc.getValue(2, 0)).toBe('Bob');
  });

  it('does not change plain Enter with no preceding Tab (same column, next row)', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\n');
    grid.select(tab, 0, 1);
    typeAndKey(grid, tab, 'x', 'Enter');
    expect(tab.selection).toEqual({ row: 1, col: 1 });
  });

  it('an arrow key after Tab interrupts tracking, so the next Enter uses the current column', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\ng,h,i\n');
    typeAndKey(grid, tab, 'x', 'Tab'); // now at (0, 1); tracked start column is 0
    expect(tab.selection).toEqual({ row: 0, col: 1 });

    grid.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
    );
    expect(tab.selection).toEqual({ row: 0, col: 2 });

    typeAndKey(grid, tab, 'y', 'Enter');
    // Tracking was cleared by the arrow key: Enter just moves down one row in
    // the current column (2), not back to the pre-arrow-key Tab column (0).
    expect(tab.selection).toEqual({ row: 1, col: 2 });
  });

  it('a mouse click on a different cell interrupts tracking', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\ng,h,i\n');
    typeAndKey(grid, tab, 'x', 'Tab'); // tracked start column is 0, now at (0, 1)

    const other = grid.element.querySelector<HTMLElement>('[data-row="0"][data-col="2"]');
    expect(other).not.toBeNull();
    other!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(tab.selection).toEqual({ row: 0, col: 2 });

    typeAndKey(grid, tab, 'y', 'Enter');
    expect(tab.selection).toEqual({ row: 1, col: 2 });
  });

  it('Shift+Tab (moving left) still tracks the row-start column for Enter', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\n');
    grid.select(tab, 0, 2);
    typeAndKey(grid, tab, 'x', 'Tab', true); // Shift+Tab: now at (0, 1); tracked column is 2
    expect(tab.selection).toEqual({ row: 0, col: 1 });

    typeAndKey(grid, tab, 'y', 'Enter');
    expect(tab.selection).toEqual({ row: 1, col: 2 });
  });

  it('the already-committed (non-editing) Enter also honors the tracked column', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\n');
    typeAndKey(grid, tab, 'x', 'Tab'); // tracked column 0, now editing (0, 1)
    grid.cancelEditing(); // close the editor without another Tab or Enter
    expect(tab.selection).toEqual({ row: 0, col: 1 });

    grid.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(tab.selection).toEqual({ row: 1, col: 0 });
  });
});

describe('navigation-mode Tab and Shift+Enter (no editor open)', () => {
  function press(grid: Grid, key: string, shiftKey = false): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    grid.element.dispatchEvent(event);
    return event;
  }

  it('Tab / Shift+Tab move right / left while a cell is only selected', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\n');
    grid.select(tab, 0, 0);
    expect(press(grid, 'Tab').defaultPrevented).toBe(true);
    expect(tab.selection).toEqual({ row: 0, col: 1 });
    expect(press(grid, 'Tab', true).defaultPrevented).toBe(true);
    expect(tab.selection).toEqual({ row: 0, col: 0 });
  });

  it('leaves Tab to the browser at the row edge so focus can leave the grid', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\n');
    grid.select(tab, 0, 2);
    expect(press(grid, 'Tab').defaultPrevented).toBe(false);
    expect(tab.selection).toEqual({ row: 0, col: 2 });
    grid.select(tab, 1, 0);
    expect(press(grid, 'Tab', true).defaultPrevented).toBe(false);
    expect(tab.selection).toEqual({ row: 1, col: 0 });
  });

  it('Shift+Enter moves up and Enter moves down', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\ng,h,i\n');
    grid.select(tab, 1, 1);
    press(grid, 'Enter', true);
    expect(tab.selection).toEqual({ row: 0, col: 1 });
    press(grid, 'Enter');
    expect(tab.selection).toEqual({ row: 1, col: 1 });
  });

  it('Tab across a row, then Enter, returns to the row-start column', () => {
    const { grid, tab } = setupGrid('a,b,c\nd,e,f\n');
    grid.select(tab, 0, 0);
    press(grid, 'Tab');
    press(grid, 'Tab');
    press(grid, 'Enter');
    expect(tab.selection).toEqual({ row: 1, col: 0 });
  });
});

describe('Ctrl+Enter, Ctrl+; and PageDown in the grid', () => {
  it('Ctrl+Enter applies the edit and stays on the cell', () => {
    const { grid, tab } = setupGrid('a,b\nc,d\n');
    grid.select(tab, 0, 1);
    grid.openEditor(tab, 0, 1, '');
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    input.value = 'x';
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }),
    );
    expect(tab.doc.getValue(0, 1)).toBe('x');
    expect(tab.selection).toEqual({ row: 0, col: 1 });
    expect(grid.element.querySelector('.cell-editor')).toBeNull();
  });

  it("Ctrl+; enters today's date at the caret while editing", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 25, 13, 45));
    try {
      const { grid, tab } = setupGrid('a,b\n');
      grid.select(tab, 0, 0);
      grid.openEditor(tab, 0, 0, '');
      const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
      input.value = 'Due ';
      input.setSelectionRange(4, 4);
      const event = new KeyboardEvent('keydown', {
        key: ';',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(input.value).toBe('Due 2026-09-25');
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: ':', ctrlKey: true, bubbles: true, cancelable: true }),
      );
      expect(input.value).toBe('Due 2026-09-2513:45');
    } finally {
      vi.useRealTimers();
    }
  });

  it('PageDown moves one screenful of rows', () => {
    const csv = Array.from({ length: 200 }, (_, i) => `r${i}`).join('\n') + '\n';
    const { grid, tab } = setupGrid(csv);
    grid.select(tab, 0, 0);
    grid.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }),
    );
    const moved = tab.selection!.row;
    // 400px tall grid: more than one row, fewer than the old fixed 20 at default row height.
    expect(moved).toBeGreaterThan(1);
    expect(moved).not.toBe(20);
    grid.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true }),
    );
    expect(tab.selection!.row).toBe(0);
  });
});
