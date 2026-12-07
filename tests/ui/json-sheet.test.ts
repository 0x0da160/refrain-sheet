// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The docked JSON worksheet view (`JsonSheetView`, #529): the source
 * textarea filling its pane, the syntax-highlighted read-only preview, and
 * the commands that act on it (Format > JSON and YAML and the data toolbar:
 * Format Document, Check Syntax, Format When Leaving the Editor, Preview).
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import type { Worksheet } from '../../src/core/workbook/worksheet';
import { JsonSheetView } from '../../src/ui/json-sheet';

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

/** An app state with one open workbook tab whose active worksheet is a JSON worksheet. */
function setup(ui: UiPort = stubUi()): {
  view: JsonSheetView;
  commands: Commands;
  state: AppState;
  tab: Tab;
  workbook: RsfDocument;
  data: Worksheet;
  ui: UiPort;
} {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const workbook = RsfDocument.empty('book.rsf', 8, 4, 'Sheet1');
  const data = workbook.createJsonWorksheet('Data');
  workbook.insertSheetAt(1, data);
  workbook.setActiveSheetId(data.id);
  const tab = state.addTab('book.rsf', workbook, null);
  const view = new JsonSheetView(state, commands);
  commands.sourceEditors = { json: view };
  view.refresh();
  return { view, commands, state, tab, workbook, data, ui };
}

// The preview render is debounced (120 ms) and then painted on an animation
// frame. Let the last test's pending render finish while jsdom still exists,
// so it never fires after the environment is torn down.
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 200));
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
});
describe('JsonSheetView', () => {
  it('gives the source textarea the shared flex-sizing style class, not just its own id-scoped class', () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea')!;
    expect(textarea.classList.contains('markdown-editor-source')).toBe(true);
  });

  it('opens the preview panel by default', () => {
    const { view } = setup();
    expect(view.panelElement.hidden).toBe(false);
  });

  it('has no tool row of its own: its tools are commands on the toolbar', () => {
    const { view } = setup();
    expect(view.element.querySelector('button:not(.source-problem-goto), input, select')).toBeNull();
  });

  it('opens and closes the preview with the Preview command, and tells the toolbar when × closes it', async () => {
    const { view, commands } = setup();
    const toolsChanged = vi.fn();
    view.onToolsChange = toolsChanged;
    expect(view.previewShown()).toBe(true);

    await commands.run('view.preview');
    expect(view.panelElement.hidden).toBe(true);
    expect(view.previewShown()).toBe(false);

    await commands.run('view.preview');
    expect(view.panelElement.hidden).toBe(false);

    (view.panelElement.querySelector('.side-panel-close-btn') as HTMLButtonElement).click();
    expect(view.panelElement.hidden).toBe(true);
    expect(view.previewShown()).toBe(false);
    expect(toolsChanged).toHaveBeenCalledTimes(1);
  });

  it('renders the preview as syntax-highlighted tokens, reflecting the source', async () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{"a": true}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    // The preview render is debounced and rAF-coalesced (see `editor-preview-perf.ts`)
    // rather than synchronous with the input event.
    await new Promise((resolve) => setTimeout(resolve, 200));

    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    expect(preview.querySelector('pre code')).not.toBeNull();
    expect(preview.querySelector('.tok-keyword')?.textContent).toBe('true');
  });

  it('skips syntax highlighting and shows a notice for a very large document', async () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    // Well past LARGE_PREVIEW_SOURCE_LENGTH (256 KB).
    textarea.value = `[${'"x",'.repeat(80_000)}"end"]`;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    await new Promise((resolve) => setTimeout(resolve, 200));

    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    expect(preview.querySelector('pre code')).toBeNull();
    expect(preview.textContent).toContain('Too large');
  });

  it('keeps the source textarea and preview pane scroll positions in sync', () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    const preview = view.panelElement.querySelector('.markdown-editor-preview') as HTMLElement;

    Object.defineProperty(textarea, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(textarea, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(textarea, 'scrollTop', { value: 450, configurable: true });
    Object.defineProperty(preview, 'scrollHeight', { value: 500, configurable: true });
    Object.defineProperty(preview, 'clientHeight', { value: 50, configurable: true });
    let previewScrollTop = 0;
    Object.defineProperty(preview, 'scrollTop', {
      get: () => previewScrollTop,
      set: (v: number) => {
        previewScrollTop = v;
      },
      configurable: true,
    });

    textarea.dispatchEvent(new Event('scroll'));

    // textarea is at (450 - 0) / (1000 - 100) = 50% scrolled; preview should
    // land at 50% of its own (500 - 50) scrollable range.
    expect(previewScrollTop).toBe(225);
  });

  it('hides the preview panel when the active worksheet is no longer a JSON sheet', () => {
    const { view, state, tab, workbook } = setup();
    expect(view.panelElement.hidden).toBe(false);

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();

    expect(view.panelElement.hidden).toBe(true);
  });

  it('reopens the preview panel on returning to a JSON sheet if it was left open', () => {
    const { view, state, tab, workbook, data } = setup();

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();
    expect(view.panelElement.hidden).toBe(true);

    state.setActiveSheet(tab, data.id);
    view.refresh();
    expect(view.panelElement.hidden).toBe(false);
  });

  it('pretty-prints valid JSON in place with Format Document, as an undoable edit', async () => {
    const { view, commands, tab } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{"a":1,"b":[1,2]}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    await commands.run('source.format');

    expect(textarea.value).toBe(JSON.stringify({ a: 1, b: [1, 2] }, null, 2));
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.jsonText : '').toBe(textarea.value);
  });

  it('leaves invalid JSON untouched and reports the parse error via notify, without touching the document', async () => {
    const notify = vi.fn();
    const { view, commands, tab } = setup(stubUi({ notify }));
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{not valid json';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    await commands.run('source.format');

    expect(textarea.value).toBe('{not valid json');
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.jsonText : '').toBe('');
  });

  it("Format When Leaving the Editor turns the file's setting on and off (off by default)", async () => {
    const { commands, workbook } = setup();
    expect(workbook.autoFormatSource).toBe(false);

    await commands.run('source.autoFormat');
    expect(workbook.autoFormatSource).toBe(true);

    await commands.run('source.autoFormat');
    expect(workbook.autoFormatSource).toBe(false);
  });

  it('auto-formats valid JSON on commit (blur) once the setting is on', async () => {
    const { view, commands, tab } = setup();
    await commands.run('source.autoFormat');

    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{"a":1,"b":[1,2]}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('blur'));

    expect(textarea.value).toBe(JSON.stringify({ a: 1, b: [1, 2] }, null, 2));
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.jsonText : '').toBe(textarea.value);
  });

  it('keeps numbers exactly as written when it formats', async () => {
    const { view, commands } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{"a":1.0,"b":12345678901234567890}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await commands.run('source.format');

    expect(textarea.value).toBe('{\n  "a": 1.0,\n  "b": 12345678901234567890\n}');
  });

  it('does not auto-format or report errors during a pause in typing', () => {
    vi.useFakeTimers();
    try {
      const notify = vi.fn();
      const { view, tab, workbook } = setup(stubUi({ notify }));
      workbook.setAutoFormatSource(true);
      view.refresh();
      const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
      textarea.value = '{"a":';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      vi.advanceTimersByTime(1000);

      expect(notify).not.toHaveBeenCalled();
      expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.jsonText : '').toBe('{"a":');
    } finally {
      vi.useRealTimers();
    }
  });

  it('is read-only while its worksheet is locked: Format Document is off, the file setting is not', () => {
    const { view, commands, state, tab, data } = setup();
    state.setSheetLocked(tab, data.id, true);
    view.refresh();
    expect((view.element.querySelector('textarea') as HTMLTextAreaElement).readOnly).toBe(true);
    expect(commands.isEnabled('source.format')).toBe(false);
    expect(commands.disabledReason('source.format')).toMatch(/protected or this sheet is locked/);
    expect(commands.isEnabled('source.autoFormat')).toBe(true);
    expect(commands.isEnabled('source.checkSyntax')).toBe(true);
    expect(commands.isEnabled('view.preview')).toBe(true);
  });

  it('turns off Format Document and the file setting in a protected file, and says why', () => {
    const { view, commands, state, tab } = setup();
    state.setReadOnly(tab, true);
    view.refresh();
    expect(commands.isEnabled('source.format')).toBe(false);
    expect(commands.isEnabled('source.autoFormat')).toBe(false);
    expect(commands.disabledReason('source.autoFormat')).toMatch(/file is protected/);
    expect(commands.isEnabled('source.checkSyntax')).toBe(true);
  });

  it('offers none of its commands on a sheet that is not JSON or YAML', () => {
    const { view, commands, state, tab, workbook } = setup();
    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();
    for (const id of ['source.format', 'source.checkSyntax', 'source.autoFormat', 'view.preview'] as const) {
      expect(commands.isEnabled(id)).toBe(false);
      expect(commands.disabledReason(id)).toMatch(/JSON and YAML documents/);
    }
  });

  it('Check Syntax says so when there is no error, and otherwise puts the caret on it', async () => {
    const notify = vi.fn();
    const { view, commands } = setup(stubUi({ notify }));
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{"a": 1}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await commands.run('source.checkSyntax');
    expect(notify).toHaveBeenCalledWith('No JSON syntax errors', 'info');

    notify.mockClear();
    textarea.value = '{\n "a": 1\n "b": 2}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await commands.run('source.checkSyntax');
    expect(notify).not.toHaveBeenCalled();
    expect(textarea.selectionStart).toBe(11);
    expect(view.element.querySelector('.source-problem-bar')?.classList.contains('has-problem')).toBe(true);
  });

  it('leaves invalid JSON untouched on commit but still commits it, even with auto-format on', () => {
    const notify = vi.fn();
    const { view, tab, workbook } = setup(stubUi({ notify }));
    workbook.setAutoFormatSource(true);
    view.refresh();

    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{not valid json';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('blur'));

    expect(textarea.value).toBe('{not valid json');
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'error');
    // The edit is never blocked on a failed auto-format: the raw, invalid
    // text still commits.
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.jsonText : '').toBe('{not valid json');
  });

  it('does not auto-format on commit when the setting is off (the default)', () => {
    const { view, tab } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{"a":1,"b":[1,2]}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('blur'));

    expect(textarea.value).toBe('{"a":1,"b":[1,2]}');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.jsonText : '').toBe('{"a":1,"b":[1,2]}');
  });
  it('shows the first syntax error under the editor, and a Go to Error button that moves the caret there', async () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    const bar = view.element.querySelector('.source-problem-bar') as HTMLElement;
    textarea.value = '{\n "a": 1\n "b": 2}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

    expect(bar.classList.contains('has-problem')).toBe(true);
    expect(bar.textContent).toContain('Line 3, column 2');
    (bar.querySelector('.source-problem-goto') as HTMLButtonElement).click();
    expect(textarea.selectionStart).toBe(11);

    textarea.value = '{"a": 1, "b": 2}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    expect(bar.classList.contains('has-problem')).toBe(false);
    expect((bar.querySelector('.source-problem-goto') as HTMLButtonElement).hidden).toBe(true);
  });
});
