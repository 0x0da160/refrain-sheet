// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The formula bar's own unit-level behavior. Its per-sheet-kind chrome
 * decision itself lives in `src/main.ts`'s `refreshSourceSheetViews` (which
 * sets `.formula-bar`'s `hidden` attribute for a Markdown/JSON worksheet —
 * not independently unit-testable, since `main.ts`'s `bootstrap()` is never
 * invoked from a test); what belongs here is `FormulaBar.refresh()`'s own
 * contract once hidden: it must never pull a hidden worksheet's document
 * text into the textarea just because some other event triggered a refresh.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import { FormulaBar } from '../../src/ui/formula-bar';
import { Grid } from '../../src/ui/grid';

function stubUi(overrides: Partial<UiPort> = {}): UiPort {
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
    ...overrides,
  };
}

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('FormulaBar.refresh on a hidden bar (Markdown/JSON worksheet)', () => {
  it('never pulls the worksheet document text into the textarea while hidden', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const workbook = RsfDocument.empty('book.rsf', 3, 3, 'Sheet1');
    const tab = state.addTab('book.rsf', workbook, null);
    const sheet = state.addJsonSheet(tab, 'Data')!;
    state.setActiveSheet(tab, sheet.id);
    state.editCell(tab, 0, 0, '{"a":1}'); // the JSON worksheet's whole-document text

    const bar = new FormulaBar(state, commands, () => undefined);
    document.body.append(bar.element);
    bar.element.hidden = true;
    bar.refresh(true);

    const textarea = bar.element.querySelector('textarea')!;
    expect(textarea.value).toBe('');
    expect(bar.element.querySelector('.cell-ref')!.textContent).toBe('');
  });

  it('resumes showing the selection once unhidden again', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const workbook = RsfDocument.empty('book.rsf', 3, 3, 'Sheet1');
    const tab = state.addTab('book.rsf', workbook, null);
    state.editCell(tab, 0, 0, '42');

    const bar = new FormulaBar(state, commands, () => undefined);
    document.body.append(bar.element);
    bar.element.hidden = true;
    bar.refresh(true);
    expect(bar.element.querySelector('textarea')!.value).toBe('');

    bar.element.hidden = false;
    bar.refresh(true);
    expect(bar.element.querySelector('textarea')!.value).toBe('42');
  });
});

/** A grid and a formula bar wired the way `src/ui/shell/surfaces.ts` wires them. */
function setupGridAndBar(a1: string) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.append(grid.element);
  const bar = new FormulaBar(state, commands, () => undefined);
  document.body.append(bar.element);
  grid.onEditorTextChange((text) => bar.showEditorText(text));
  bar.cellEditor = grid;
  state.subscribe((e) => {
    if (e === 'selection') {
      grid.refreshSelection();
    } else {
      grid.refresh();
    }
    bar.refresh(e === 'selection');
  });
  const tab = state.addTab('book.rsf', RsfDocument.empty('book.rsf', 3, 3, 'Sheet1'), null);
  state.editCell(tab, 0, 0, a1);
  grid.refresh();
  bar.refresh(true);
  const barText = bar.element.querySelector('textarea')!;
  return { state, grid, bar, tab, barText };
}

function typeInCell(input: HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const key = (k: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });

describe('the formula bar while the cell editor is open', () => {
  it('shows what is typed in the cell, keystroke by keystroke', () => {
    const { grid, tab, barText } = setupGridAndBar('');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '=SU');
    expect(barText.value).toBe('=SU');
    typeInCell(input, '=SUM(B1:C1)');
    expect(barText.value).toBe('=SUM(B1:C1)');
    // Nothing is committed while typing.
    expect(tab.doc.getValue(0, 0)).toBe('');
  });

  it('shows a line break inserted with Alt+Enter', () => {
    const { grid, tab, barText } = setupGridAndBar('ab');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    input.setSelectionRange(1, 1);
    input.dispatchEvent(key('Enter', { altKey: true }));
    expect(barText.value).toBe('a\nb');
  });

  it('shows the committed value after Enter', () => {
    const { grid, tab, barText } = setupGridAndBar('42');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    input.dispatchEvent(key('Enter', { ctrlKey: true })); // commit and stay on A1
    expect(tab.doc.getValue(0, 0)).toBe('7');
    expect(barText.value).toBe('7');
  });

  it('goes back to the old value when the edit is cancelled with Escape', () => {
    const { grid, tab, barText } = setupGridAndBar('42');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    expect(barText.value).toBe('7');
    input.dispatchEvent(key('Escape'));
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(barText.value).toBe('42');
  });
});

describe('Apply and Cancel at the end of the formula bar (the phone input bar)', () => {
  const button = (bar: FormulaBar, kind: 'apply' | 'cancel') =>
    bar.element.querySelector<HTMLButtonElement>(`.formula-bar-${kind}`)!;

  it('labels Cancel and Apply, in that order, after the field', () => {
    const { bar } = setupGridAndBar('');
    const actions = bar.element.querySelector('.formula-bar-actions')!;
    expect(actions.previousElementSibling?.classList.contains('formula-field')).toBe(true);
    expect([...actions.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual([
      'Cancel',
      'Apply',
    ]);
  });

  it('keeps focus where it is when pressed, so the text is still there to act on', () => {
    const { bar } = setupGridAndBar('');
    for (const kind of ['apply', 'cancel'] as const) {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      button(bar, kind).dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
    }
  });

  it('applies what is typed in the cell, stays on it, and leaves the grid focused', () => {
    const { grid, bar, tab, barText } = setupGridAndBar('42');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    button(bar, 'apply').click();
    expect(tab.doc.getValue(0, 0)).toBe('7');
    expect(tab.selection).toMatchObject({ row: 0, col: 0 });
    expect(grid.element.querySelector('.cell-editor')).toBeNull();
    expect(document.activeElement?.classList.contains('grid-sink')).toBe(true);
    expect(barText.value).toBe('7');
  });

  it("cancels what is typed in the cell and puts the cell's value back", () => {
    const { grid, bar, tab, barText } = setupGridAndBar('42');
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    button(bar, 'cancel').click();
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(grid.element.querySelector('.cell-editor')).toBeNull();
    expect(barText.value).toBe('42');
  });

  it("applies or cancels what is typed in the formula bar's own field", () => {
    const { bar, tab, barText } = setupGridAndBar('42');
    barText.focus();
    typeInCell(barText, '7');
    button(bar, 'cancel').click();
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(document.activeElement).not.toBe(barText);

    barText.focus();
    typeInCell(barText, '8');
    button(bar, 'apply').click();
    expect(tab.doc.getValue(0, 0)).toBe('8');
    expect(document.activeElement?.classList.contains('grid-sink')).toBe(true);
  });

  it('asks in the protection banner on a protected file, keeping the text and the editor', () => {
    const { state, grid, bar, tab } = setupGridAndBar('42');
    const asked = vi.fn();
    state.warnBlocked = asked;
    state.setReadOnly(tab, true);
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    typeInCell(input, '7');
    button(bar, 'apply').click();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(tab.doc.getValue(0, 0)).toBe('42');
    expect(grid.element.querySelector('.cell-editor')).toBe(input);
    expect(input.value).toBe('7');
    expect(document.activeElement).toBe(input);

    // Starting to edit commits the held text without moving.
    state.setReadOnly(tab, false);
    const start = asked.mock.calls[0][2] as () => void;
    start();
    expect(tab.doc.getValue(0, 0)).toBe('7');
    expect(tab.selection).toMatchObject({ row: 0, col: 0 });
  });
});
