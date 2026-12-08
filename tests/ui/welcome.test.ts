// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { t } from '../../src/app/i18n';
import { APP_VERSION_DISPLAY } from '../../src/app/version';
import { FormulaBar } from '../../src/ui/formula-bar';
import { StatusBar } from '../../src/ui/status-bar';
import { WelcomeScreen } from '../../src/ui/welcome-screen';
import { doc } from '../helpers';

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

/** Mirror main.ts's wiring: the welcome screen shows exactly when no tab is open. */
function setup(overrides: Partial<UiPort> = {}) {
  const ui = stubUi(overrides);
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const welcome = new WelcomeScreen(commands);
  document.body.append(welcome.element);
  const refresh = () => welcome.refresh(state.tabs.length === 0);
  state.subscribe(refresh);
  refresh();
  return { ui, state, commands, welcome };
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('welcome screen (initial screen)', () => {
  it('is shown on first launch with localized entry points', () => {
    const { welcome } = setup();
    expect(welcome.element.hidden).toBe(false);
    const buttons = welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-action');
    expect(buttons).toHaveLength(3);
    expect(buttons[0].textContent).toBe(t('welcome.open'));
    expect(buttons[1].textContent).toBe(t('welcome.new'));
    expect(buttons[2].textContent).toBe(t('welcome.newCsv'));
    expect(welcome.element.querySelector('.welcome-drop')!.textContent).toBe(t('welcome.drop'));
    // The offline/network-behavior description moved to Help ▸ About (#520).
    expect(welcome.element.querySelector('.welcome-note')).toBeNull();
  });

  it('the New Spreadsheet entry point creates a document and hides the screen', () => {
    const { state, welcome } = setup();
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-action')[1].click();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].doc.kind).toBe('rsf');
    expect(welcome.element.hidden).toBe(true);
  });

  it('the New CSV entry point creates a blank, editable CSV document and hides the screen (#396)', () => {
    const { state, welcome } = setup();
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-action')[2].click();
    expect(state.tabs).toHaveLength(1);
    const tab = state.tabs[0];
    expect(tab.doc.kind).toBe('csv');
    expect(tab.name.endsWith('.csv')).toBe(true);
    // A single blank row/column, not zero rows — otherwise the grid has no
    // selectable cell to start typing into (see Grid.refresh's empty state).
    expect(tab.doc.rowCount).toBe(1);
    expect(welcome.element.hidden).toBe(true);
  });

  it.each([
    ['markdown', '.md', 0],
    ['json', '.json', 1],
    ['yaml', '.yaml', 2],
    ['text', '.txt', 3],
  ] as const)('the New %s entry point opens an empty %s editor', (kind, ext, index) => {
    const { state, welcome } = setup();
    welcome.element.querySelectorAll<HTMLButtonElement>('.welcome-text-action')[index].click();
    expect(state.tabs).toHaveLength(1);
    const tab = state.tabs[0];
    expect(tab.name.endsWith(ext)).toBe(true);
    expect(tab.textFile?.kind).toBe(kind);
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.doc.isDirty).toBe(false);
    expect(welcome.element.hidden).toBe(true);
  });

  it('groups the entry points under Open and New', () => {
    const { welcome } = setup();
    const titles = [...welcome.element.querySelectorAll('.welcome-group-title')].map((h) => h.textContent);
    expect(titles).toEqual([t('welcome.openTitle'), t('welcome.newTitle')]);
    const open = welcome.element.querySelector('.welcome-open-group')!;
    // No Google Drive in this build; the JSON-table import is there, then
    // New here? with the Getting Started guide.
    expect([...open.querySelectorAll('.welcome-group-items button')].map((b) => b.textContent)).toEqual([
      t('welcome.open'),
      t('welcome.importJsonTable'),
    ]);
    const kinds = welcome.element.querySelectorAll('.welcome-new-group button');
    expect(kinds).toHaveLength(6);
  });

  it('offers the Getting Started guide under New here?, and opens it in Help', () => {
    const { ui, welcome } = setup();
    const block = welcome.element.querySelector<HTMLElement>('.welcome-open-group .welcome-new-here')!;
    expect(block.getAttribute('role')).toBe('group');
    const heading = block.querySelector('h3')!;
    expect(heading.textContent).toBe(t('welcome.newHere'));
    expect(block.getAttribute('aria-labelledby')).toBe(heading.id);
    const guide = block.querySelector<HTMLButtonElement>('button.welcome-guide')!;
    expect(guide.textContent).toBe(t('menu.help.gettingStarted'));
    guide.click();
    expect(ui.showAbout).toHaveBeenCalledWith('gettingStarted');
  });

  it.each([
    ['budget', 0, '.rsf'],
    ['notes', 1, '.md'],
  ] as const)('opens the sample %s from Try a sample, and leaves the home screen', (kind, index, ext) => {
    const { state, welcome } = setup();
    const row = welcome.element.querySelector<HTMLElement>('.welcome-new-here .welcome-samples')!;
    expect(row.getAttribute('role')).toBe('group');
    expect(document.getElementById(row.getAttribute('aria-labelledby')!)?.textContent).toBe(
      t('welcome.trySample'),
    );
    const buttons = row.querySelectorAll<HTMLButtonElement>('button.welcome-sample');
    expect([...buttons].map((b) => b.textContent)).toEqual([
      t('welcome.sampleBudget'),
      t('welcome.sampleNotes'),
    ]);
    buttons[index].click();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].name).toBe(`${t(`sample.${kind}.name`)}${ext}`);
    expect(welcome.element.hidden).toBe(true);
  });

  it('lists the newest recent files and opens one when clicked', async () => {
    const { commands, welcome } = setup();
    vi.spyOn(commands, 'isEnabled').mockImplementation((id) => id === 'file.openRecent');
    vi.spyOn(commands, 'recentFiles').mockResolvedValue(
      Array.from({ length: 7 }, (_, i) => ({
        id: `f${i}`,
        name: `file${i}.csv`,
        openedAt: i * 1000,
        where: 'device' as const,
      })),
    );
    const open = vi.spyOn(commands, 'openRecentFile').mockResolvedValue(undefined);
    welcome.refresh(true);
    await vi.waitFor(() =>
      expect(welcome.element.querySelector('.welcome-recent-section')!.hasAttribute('hidden')).toBe(false),
    );
    const names = [...welcome.element.querySelectorAll('.welcome-recent-name')].map((n) => n.textContent);
    expect(names).toEqual(['file6.csv', 'file5.csv', 'file4.csv', 'file3.csv', 'file2.csv']);
    welcome.element.querySelector<HTMLButtonElement>('.welcome-recent-file')!.click();
    expect(open).toHaveBeenCalledWith('f6');
  });

  it('returns after the last clean tab is closed', async () => {
    const { state, commands, welcome } = setup();
    const tab = state.addTab('a.csv', doc('x,y\n'), null);
    expect(welcome.element.hidden).toBe(true);
    await commands.closeTab(tab);
    expect(state.tabs).toHaveLength(0);
    expect(welcome.element.hidden).toBe(false);
  });

  it('does not return while other tabs remain open', async () => {
    const { state, commands, welcome } = setup();
    const first = state.addTab('a.csv', doc('x\n'), null);
    state.addTab('b.csv', doc('y\n'), null);
    await commands.closeTab(first);
    expect(state.tabs).toHaveLength(1);
    expect(welcome.element.hidden).toBe(true);
  });

  it('closing the final dirty tab after Save completes the save first, then returns', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
    const confirmUnsaved = vi.fn(async () => 'save' as const);
    const { state, commands, welcome } = setup({ confirmUnsaved });
    const tab = state.addTab('a.csv', doc('a,b\n'), null);
    state.editCell(tab, 0, 0, 'edited');
    expect(tab.doc.isDirty).toBe(true);
    await commands.closeTab(tab);
    expect(confirmUnsaved).toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalled(); // the save actually ran
    expect(state.tabs).toHaveLength(0);
    expect(welcome.element.hidden).toBe(false);
  });

  it('closing the final dirty tab after Discard returns without saving', async () => {
    const confirmUnsaved = vi.fn(async () => 'discard' as const);
    const { state, commands, welcome } = setup({ confirmUnsaved });
    const tab = state.addTab('a.csv', doc('a,b\n'), null);
    state.editCell(tab, 0, 0, 'edited');
    await commands.closeTab(tab);
    expect(state.tabs).toHaveLength(0);
    expect(welcome.element.hidden).toBe(false);
  });

  it('cancelling the close keeps the tab open and the welcome screen hidden', async () => {
    const confirmUnsaved = vi.fn(async () => 'cancel' as const);
    const { state, commands, welcome } = setup({ confirmUnsaved });
    const tab = state.addTab('a.csv', doc('a,b\n'), null);
    state.editCell(tab, 0, 0, 'edited');
    await commands.closeTab(tab);
    expect(state.tabs).toHaveLength(1);
    expect(tab.doc.getValue(0, 0)).toBe('edited');
    expect(welcome.element.hidden).toBe(true);
  });

  it('document-specific UI state is cleared when the last tab closes', async () => {
    const { state, commands } = setup();
    const statusBar = new StatusBar(
      state,
      () => undefined,
      () => undefined,
    );
    const formulaBar = new FormulaBar(state, commands, () => undefined);
    state.subscribe(() => {
      statusBar.render();
      formulaBar.refresh(true);
    });
    const tab = state.addTab('a.csv', doc('hello,world\n'), null);
    statusBar.render();
    formulaBar.refresh(true);
    // Document-specific info is present while the tab is open.
    expect(statusBar.element.textContent).toContain(t('status.delimiter.comma'));
    await commands.closeTab(tab);
    // No encoding/selection/dirty info remains; only the app version — both
    // the full ("Version v1.2.3") and short ("v1.2.3") variants are always
    // in the DOM, CSS picks one per breakpoint (#478).
    expect(statusBar.element.querySelector('.status-version-full')!.textContent).toBe(
      t('dialog.about.version', { version: APP_VERSION_DISPLAY }),
    );
    expect(statusBar.element.querySelector('.status-version-short')!.textContent).toBe(APP_VERSION_DISPLAY);
    const textarea = formulaBar.element.querySelector('textarea')!;
    expect(textarea.value).toBe('');
    expect(textarea.disabled).toBe(true);
  });
});
