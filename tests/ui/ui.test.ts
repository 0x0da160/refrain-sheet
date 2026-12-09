// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { t } from '../../src/app/i18n';
import { Commands, type UiPort } from '../../src/app/commands';
import { fileSystemAccessAvailable, saveBytes } from '../../src/app/file-access';
import { FormulaBar } from '../../src/ui/formula-bar';
import { Grid } from '../../src/ui/grid';
import { StatusBar } from '../../src/ui/status-bar';
import { TabBar } from '../../src/ui/tab-bar';
import { doc, utf8 } from '../helpers';

const noopUi: UiPort = {
  confirmValidation: async () => true,
  confirmUnsaved: async () => 'discard',
  confirmChangedOnDisk: async () => 'overwrite',
  chooseSaveOptions: async () => null,
  promptDriveName: async () => null,
  promptRsfPassword: async () => null,
  promptNewRsfPassword: async () => null,
  confirmUnrepresentable: async () => false,
  notifyNcr: async () => undefined,
  confirmUndecodableEdit: async () => true,
  chooseReopen: async () => null,
  chooseFileType: async () => null,
  confirmConvert: async () => true,
  explainRsfSave: async () => true,
  chooseExportCsv: async () => ({
    encoding: 'utf-8' as const,
    bom: false,
    lineEnding: 'lf' as const,
    delimiter: 'keep' as const,
    quoteStyle: 'minimal' as const,
  }),
  confirmExportXlsx: vi.fn(async () => true),
  confirmExportJson: vi.fn(async () => true),
  chooseInsertShift: async () => null,
  confirmFlashFill: async () => false,
  chooseFilter: async () => null,
  chooseColumnMenu: async () => null,
  chooseSort: async () => null,
  chooseDataValidation: async () => null,
  chooseConditionalFormat: async () => null,
  chooseCellComment: async () => null,
  promptSheetName: async () => null,
  chooseSheetTabColor: async () => null,
  promptFolderName: async () => null,
  chooseFolder: async () => null,
  confirmDeleteSheet: async () => true,
  chooseExportSheet: async () => null,
  confirmReplaceAllWorkbook: async () => true,
  confirmRangeMoveOverwrite: async () => true,
  promptMoveTarget: async () => null,
  promptGoToCell: async () => null,
  promptRowHeight: async () => null,
  confirm: async () => true,
  requestEditing: async () => true,
  showMessage: async () => undefined,
  notify: () => undefined,
  openFindBar: () => undefined,
  findNext: () => undefined,
  showAbout: () => undefined,
  showFormulaHelp: () => undefined,
  showSqlQuery: vi.fn(async () => undefined),
  showAiAssistant: vi.fn(),
  showDiff: vi.fn(async () => undefined),
  showPivot: vi.fn(async () => undefined),
  chooseSettings: async () => null,
  chooseTimezone: async () => null,
  chooseDisplayLanguage: async () => null,
  chooseVersionHistory: async () => null,
  confirmHistoryCapExceeded: async () => true,
  chooseTextColor: async () => null,
  chooseBackgroundColor: async () => null,
  chooseBorders: async () => null,
  chooseNumberFormat: async () => null,
  chooseFont: async () => null,
  chooseMarkdownBlockKind: async () => null,
  chooseMarkdownLink: async () => null,
  chooseRecentFile: async () => null,
  setBusy: () => undefined,
};

function setup() {
  const state = new AppState();
  const commands = new Commands(state, noopUi, document);
  const grid = new Grid(state, commands);
  document.body.append(grid.element);
  return { state, commands, grid };
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('XSS safety', () => {
  it('renders HTML-like cell values as plain text, never as markup', () => {
    const { state, grid } = setup();
    const payload = '<img src=x onerror="window.__pwned=true"><script>window.__pwned=true</script>';
    state.addTab('evil.csv', doc(`name,payload\nrow,"${payload.replace(/"/g, '""')}"\n`), null);
    grid.refresh();
    const cells = grid.element.querySelectorAll('[data-row][data-col]');
    const texts = Array.from(cells).map((c) => c.textContent);
    expect(texts).toContain(payload);
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
    expect((window as unknown as Record<string, unknown>).__pwned).toBeUndefined();
  });

  it('renders hostile file names in tabs as text', () => {
    const state = new AppState();
    const commands = new Commands(state, noopUi, document);
    const tabBar = new TabBar(state, commands);
    state.addTab('<b>bold</b>.csv', doc('a\n'), null);
    tabBar.render();
    expect(tabBar.element.querySelector('b')).toBeNull();
    expect(tabBar.element.textContent).toContain('<b>bold</b>.csv');
  });
});

describe('grid rendering', () => {
  it('tints edited cells and exposes the original value as a text tooltip', () => {
    const { state, grid } = setup();
    const tab = state.addTab('a.csv', doc('a,b\n'), null);
    grid.refresh();
    state.editCell(tab, 0, 1, 'changed');
    grid.refresh();
    const td = grid.element.querySelector('[data-row="0"][data-col="1"]')!;
    expect(td.classList.contains('edited')).toBe(true);
    expect(td.getAttribute('title')).toBe(t('grid.originalTitle', { value: 'b' }));
    expect(td.textContent).toBe('changed');
  });

  it('marks malformed fields and explains the problem in a tooltip', () => {
    const { state, grid } = setup();
    state.addTab('a.csv', doc('a,"x"junk\n'), null);
    grid.refresh();
    const td = grid.element.querySelector('[data-row="0"][data-col="1"]')!;
    expect(td.classList.contains('malformed')).toBe(true);
    expect(td.getAttribute('title')).toBeTruthy();
    expect(td.getAttribute('title')).not.toBe('x');
  });

  it('shows an empty-state message when no file is open', () => {
    const { grid } = setup();
    grid.refresh();
    expect(grid.element.querySelector('.grid-empty')).not.toBeNull();
  });
});

describe('status bar', () => {
  it('shows encoding, delimiter, line endings, and size', () => {
    const state = new AppState();
    state.addTab('a.csv', doc('a,b\r\n1,2\r\n'), null);
    const statusBar = new StatusBar(
      state,
      () => undefined,
      () => undefined,
    );
    statusBar.render();
    const text = statusBar.element.textContent ?? '';
    expect(text).toContain('UTF-8');
    expect(text).toContain('CRLF');
    expect(text).toContain('Comma');
    // The size is among the file's details (design system D-55).
    statusBar.element.querySelector<HTMLButtonElement>('.status-more')!.click();
    expect(document.querySelector('.status-details-popover')?.textContent).toContain('10 bytes');
  });
});

describe('formula bar autocomplete and pointer references', () => {
  function formulaSetup() {
    const { state, commands, grid } = setup();
    const tab = state.addTab('sheet.csv', doc('a,b,c\n1,2,3\n4,5,6\n'), null);
    state.convertToRsf(tab);
    const bar = new FormulaBar(state, commands, () => undefined);
    document.body.append(bar.element);
    grid.refresh();
    const textarea = bar.element.querySelector('textarea')!;
    return { state, commands, grid, tab, bar, textarea };
  }

  it('registers itself as the formula reference target', () => {
    const { state, bar } = formulaSetup();
    expect(state.formulaRefTarget).toBe(bar);
  });

  it('shows function completions while typing a formula', () => {
    const { textarea, bar } = formulaSetup();
    textarea.value = '=SU';
    textarea.setSelectionRange(3, 3);
    textarea.dispatchEvent(new Event('input'));
    const popup = bar.element.querySelector('.formula-autocomplete')!;
    expect(popup.hasAttribute('hidden')).toBe(false);
    expect(popup.textContent).toContain('SUM(value, …)');
    expect(textarea.getAttribute('aria-expanded')).toBe('true');
  });

  it('hides completions for a non-formula value', () => {
    const { textarea, bar } = formulaSetup();
    textarea.value = 'plain';
    textarea.setSelectionRange(5, 5);
    textarea.dispatchEvent(new Event('input'));
    expect(bar.element.querySelector('.formula-autocomplete')!.hasAttribute('hidden')).toBe(true);
  });

  it('captures pointer references only while editing a formula', () => {
    const { textarea, bar } = formulaSetup();
    textarea.value = 'text';
    textarea.focus();
    expect(bar.isCapturing()).toBe(false);
    textarea.value = '=';
    expect(bar.isCapturing()).toBe(true);
  });

  it('inserts a single cell reference then a range as one span', () => {
    const { textarea, bar } = formulaSetup();
    textarea.value = '=';
    textarea.setSelectionRange(1, 1);
    textarea.focus();
    bar.beginRef();
    bar.setRef('A1');
    expect(textarea.value).toBe('=A1');
    // A drag rewrites the same span rather than appending.
    bar.setRef('A1:B2');
    expect(textarea.value).toBe('=A1:B2');
    bar.endRef();
  });

  it('inserts a cell reference on grid mousedown during formula entry', () => {
    const { textarea, grid } = formulaSetup();
    textarea.value = '=';
    textarea.setSelectionRange(1, 1);
    textarea.focus();
    const cell = grid.element.querySelector<HTMLElement>('[data-row="1"][data-col="1"]')!;
    cell.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    expect(textarea.value).toBe('=B2');
  });
});

describe('formula bar live preview on the grid', () => {
  function liveSetup() {
    const { state, commands, grid } = setup();
    const tab = state.addTab('sheet.csv', doc('a,b,c\n1,2,3\n4,5,6\n'), null);
    state.convertToRsf(tab);
    const bar = new FormulaBar(
      state,
      commands,
      () => undefined,
      () => undefined,
      (preview) => grid.setFormulaLivePreview(preview),
    );
    document.body.append(bar.element);
    // Mirrors main.ts's `state.subscribe`: a committed 'doc' change repaints
    // the grid with the real value (see the `'doc'` case there).
    state.subscribe((e) => (e === 'selection' ? grid.refreshSelection() : grid.refresh()));
    grid.refresh();
    const textarea = bar.element.querySelector('textarea')!;
    const cell = grid.element.querySelector<HTMLElement>('[data-row="0"][data-col="0"]')!;
    return { state, grid, tab, bar, textarea, cell };
  }

  it('shows the in-progress raw text on the active cell as the user types, without committing it', () => {
    const { tab, textarea, cell } = liveSetup();
    textarea.value = 'typing…';
    textarea.dispatchEvent(new Event('input'));
    expect(cell.textContent).toBe('typing…');
    // Nothing is written to the document until commit.
    expect(tab.doc.getValue(0, 0)).toBe('a');
  });

  it('commits and restores the real value on Enter, clearing the preview override', () => {
    const { tab, textarea, cell } = liveSetup();
    textarea.value = 'done';
    textarea.dispatchEvent(new Event('input'));
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(tab.doc.getValue(0, 0)).toBe('done');
    expect(cell.textContent).toBe('done');
  });

  it('restores the committed value on blur without touching the document when unchanged', () => {
    const { tab, textarea, cell } = liveSetup();
    textarea.value = 'draft';
    textarea.dispatchEvent(new Event('input'));
    expect(cell.textContent).toBe('draft');
    textarea.value = 'a';
    textarea.dispatchEvent(new Event('blur'));
    expect(tab.doc.getValue(0, 0)).toBe('a');
    expect(cell.textContent).toBe('a');
  });
});

describe('inline cell editor autocomplete and references', () => {
  function editorSetup() {
    const { state, commands, grid } = setup();
    const tab = state.addTab('sheet.csv', doc('a,b,c\n1,2,3\n4,5,6\n'), null);
    state.convertToRsf(tab);
    grid.refresh();
    return { state, commands, grid, tab };
  }

  it('shows function completions while typing a formula in a cell', () => {
    const { grid, tab } = editorSetup();
    grid.openEditor(tab, 0, 0, '=SU');
    const input = grid.element.querySelector<HTMLInputElement>('.cell-editor')!;
    input.dispatchEvent(new Event('input'));
    const popup = document.querySelector('.formula-autocomplete.floating')!;
    expect(popup).not.toBeNull();
    expect(popup.hasAttribute('hidden')).toBe(false);
    expect(popup.textContent).toContain('SUM(value, …)');
    expect(input.getAttribute('aria-expanded')).toBe('true');
  });

  it('does not show completions for ordinary (non-formula) cell text', () => {
    const { grid, tab } = editorSetup();
    grid.openEditor(tab, 0, 0, 'plain');
    const input = grid.element.querySelector<HTMLInputElement>('.cell-editor')!;
    input.dispatchEvent(new Event('input'));
    const popup = document.querySelector('.formula-autocomplete.floating');
    expect(popup === null || popup.hasAttribute('hidden')).toBe(true);
  });

  it('registers the inline editor as the reference target while editing a formula', () => {
    const { state, grid, tab } = editorSetup();
    grid.openEditor(tab, 0, 0, '=');
    const input = grid.element.querySelector<HTMLInputElement>('.cell-editor')!;
    input.focus();
    expect(state.formulaRefTarget).not.toBeNull();
    expect(state.formulaRefTarget!.isCapturing()).toBe(true);
  });

  it('inserts a cell reference on grid mousedown during inline formula entry', () => {
    const { grid, tab } = editorSetup();
    grid.openEditor(tab, 0, 0, '=');
    const input = grid.element.querySelector<HTMLInputElement>('.cell-editor')!;
    input.focus();
    input.setSelectionRange(1, 1);
    const cell = grid.element.querySelector<HTMLElement>('[data-row="1"][data-col="1"]')!;
    cell.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    expect(input.value).toBe('=B2');
  });

  it('restores the previous reference target when the editor closes', () => {
    const { state, grid, tab } = editorSetup();
    const formulaTarget = state.formulaRefTarget;
    grid.openEditor(tab, 0, 0, '=');
    expect(state.formulaRefTarget).not.toBe(formulaTarget);
    grid.commitEditor();
    expect(state.formulaRefTarget).toBe(formulaTarget);
  });
});

describe('save fallback based on File System Access availability', () => {
  it('jsdom has no File System Access API', () => {
    expect(fileSystemAccessAvailable()).toBe(false);
  });

  it('saveBytes downloads when no handle is available', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    const clicks: string[] = [];
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicks.push(this.download);
    };
    try {
      const outcome = await saveBytes(document, 'file.csv', utf8('a,b\n'), null);
      expect(outcome).toEqual({ mode: 'download', downloadName: 'file.csv', fellBack: false });
      expect(clicks).toEqual(['file.csv']);
    } finally {
      HTMLAnchorElement.prototype.click = original;
    }
  });

  it('saveBytes reports a fallback when the handle write fails', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    const handle = {
      createWritable: async () => {
        throw new DOMException('no', 'NotAllowedError');
      },
    } as unknown as FileSystemFileHandle;
    const outcome = await saveBytes(document, 'file.csv', utf8('x'), handle);
    expect(outcome.mode).toBe('download');
    expect(outcome.fellBack).toBe(true);
  });

  it('saveBytes overwrites through a working handle', async () => {
    let captured: Uint8Array | null = null;
    const handle = {
      createWritable: async () => ({
        write: async (data: Uint8Array) => {
          captured = new Uint8Array(data);
        },
        close: async () => undefined,
      }),
    } as unknown as FileSystemFileHandle;
    const outcome = await saveBytes(document, 'file.csv', utf8('x,y\n'), handle);
    // A successful overwrite reports the handle so the caller can reuse it.
    expect(outcome).toEqual({ mode: 'overwrite', fellBack: false, handle });
    expect(Array.from(captured!)).toEqual(Array.from(utf8('x,y\n')));
  });
});
