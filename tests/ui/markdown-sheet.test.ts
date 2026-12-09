// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The docked Markdown worksheet view (`MarkdownSheetView`, #486, #502): the
 * source textarea filling its pane (not a cramped default-sized box), and
 * the preview's dockable `panelElement` side panel. A sheet opens formatted
 * (見たまま); Find shows its Markdown text while it is open and gives the
 * formatted view back on close. Its tools are commands (Format > Markdown,
 * the toolbar), run here the way the menus and the toolbar run them.
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AppState, type Tab } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import type { Worksheet } from '../../src/core/workbook/worksheet';
import type { Grid } from '../../src/ui/grid';
import { FindBar } from '../../src/ui/find-bar';
import { MarkdownSheetView } from '../../src/ui/markdown-sheet';
import { getMarkdownTheme } from '../../src/app/markdown-theme';
import { parseMarkdownRanges } from '../../src/core/markdown';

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

/** An app state with one open workbook tab whose active worksheet is a Markdown worksheet. */
function setup(ui: Partial<UiPort> = {}): {
  view: MarkdownSheetView;
  state: AppState;
  commands: Commands;
  tab: Tab;
  workbook: RsfDocument;
  notes: Worksheet;
} {
  const state = new AppState();
  const commands = new Commands(state, stubUi(ui), document);
  const workbook = RsfDocument.empty('book.rsf', 8, 4, 'Sheet1');
  const notes = workbook.createMarkdownWorksheet('Notes');
  workbook.insertSheetAt(1, notes);
  workbook.setActiveSheetId(notes.id);
  const tab = state.addTab('book.rsf', workbook, null);
  const view = new MarkdownSheetView(state, commands);
  commands.markdownEditor = view;
  view.refresh();
  return { view, state, commands, tab, workbook, notes };
}

/** Which view the sheet shows: its formatted document or its Markdown text. */
function shown(view: MarkdownSheetView): 'formatted' | 'source' {
  return view.formatted() ? 'formatted' : 'source';
}

/** The find panel over `view`, built the way the shell builds it. */
function findPanel(view: MarkdownSheetView, state: AppState, commands: Commands): FindBar {
  const grid = { reveal: vi.fn(), setFindHighlight: vi.fn(), refresh: vi.fn() } as unknown as Grid;
  const findBar = new FindBar(state, commands, grid, [view]);
  document.body.append(view.element, view.panelElement, findBar.element);
  return findBar;
}

afterEach(() => {
  vi.useRealTimers();
  document.body.textContent = '';
});

describe('MarkdownSheetView', () => {
  it('applies the chosen display theme to the preview and the Formatted editor, and remembers it', async () => {
    localStorage.clear();
    const { view, state, commands } = setup();
    const preview = view.panelElement.querySelector('.markdown-editor-preview') as HTMLElement;
    const visual = view.element.querySelector('.markdown-visual') as HTMLElement;
    expect(getMarkdownTheme()).toBe('standard');
    expect(preview.dataset.mdTheme).toBeUndefined();

    await commands.run('markdown.theme.paper');
    expect(preview.dataset.mdTheme).toBe('paper');
    expect(visual.dataset.mdTheme).toBe('paper');

    // A new view (another window, a reload) starts with the remembered theme.
    const again = new MarkdownSheetView(state, new Commands(state, stubUi(), document));
    expect((again.element.querySelector('.markdown-visual') as HTMLElement).dataset.mdTheme).toBe('paper');

    await commands.run('markdown.theme.standard');
    expect(preview.dataset.mdTheme).toBeUndefined();
    expect(localStorage.length).toBe(0);
  });

  it('is read-only while its worksheet is locked, so nothing typed is refused later', () => {
    const { view, state, tab, notes } = setup();
    state.setSheetLocked(tab, notes.id, true);
    view.refresh();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.readOnly).toBe(true);

    state.setSheetLocked(tab, notes.id, false);
    view.refresh();
    expect(textarea.readOnly).toBe(false);
  });

  it('gives the source textarea the shared flex-sizing style class, not just its own id-scoped class', () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea')!;
    expect(textarea.classList.contains('markdown-editor-source')).toBe(true);
  });

  it('opens formatted (見たまま) by default, with the Markdown text and the preview panel hidden', () => {
    const { view } = setup();
    expect(shown(view)).toBe('formatted');
    const sourcePane = view.element.querySelector('.markdown-editor-source')!.parentElement as HTMLElement;
    expect(sourcePane.hidden).toBe(true);
    expect(view.panelElement.hidden).toBe(true);
  });

  it('has no tool row of its own: its tools are on the app toolbar', () => {
    const { view } = setup();
    expect(view.element.querySelector('.markdown-editor-toolbar, select')).toBeNull();
    expect(view.element.firstElementChild!.classList.contains('markdown-editor-panes')).toBe(true);
  });

  it('opens the preview panel once the sheet shows its Markdown text', () => {
    const { view } = setup();
    view.setMode('source');
    expect(view.panelElement.hidden).toBe(false);
  });

  it('keeps the preview closed on a phone held upright, where it would cover the text', async () => {
    const realMatchMedia = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({
      matches: query.includes('portrait'),
    })) as typeof matchMedia;
    onTestFinished(() => {
      globalThis.matchMedia = realMatchMedia;
    });
    const { view, commands } = setup();

    await commands.run('markdown.source');
    expect(view.panelElement.hidden).toBe(true);
    expect(view.previewShown()).toBe(false);

    await commands.run('view.preview');
    expect(view.panelElement.hidden).toBe(false);
  });

  it('opens and closes the preview from View > Preview, beside the Markdown text only', async () => {
    const { view, commands } = setup();
    expect(commands.isEnabled('view.preview')).toBe(false);
    expect(commands.disabledReason('view.preview')).toMatch(/Markdown Text/);

    await commands.run('markdown.source');
    expect(view.panelElement.hidden).toBe(false);
    expect(view.previewShown()).toBe(true);

    await commands.run('view.preview');
    expect(view.panelElement.hidden).toBe(true);
    expect(view.previewShown()).toBe(false);

    await commands.run('view.preview');
    expect(view.panelElement.hidden).toBe(false);
  });

  it('closes the preview panel when its own close button is clicked', () => {
    const { view } = setup();
    const changed = vi.fn();
    view.onToolsChange = changed;
    view.setMode('source');
    const closeBtn = view.panelElement.querySelector('.side-panel-close-btn') as HTMLButtonElement;

    closeBtn.click();
    expect(view.panelElement.hidden).toBe(true);
    expect(view.previewShown()).toBe(false);
    // The toolbar's Preview button is told, so it no longer shows pressed.
    expect(changed).toHaveBeenCalled();
  });

  it('renders the preview as rich Markdown (e.g. a table), reflecting the source', () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '| A | B |\n| --- | --- |\n| 1 | 2 |';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    expect(preview.querySelector('table')).not.toBeNull();
    expect(preview.querySelector('th')?.textContent).toBe('A');
  });

  it('shows frontmatter in the preview, and keeps it open while the source is typed in', () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    textarea.value = '---\ntitle: Hello\n---\n\n# Body';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    const frontmatter = preview.querySelector('details.md-frontmatter') as HTMLDetailsElement;
    expect(frontmatter.open).toBe(false);
    expect(preview.querySelector('hr')).toBeNull();

    frontmatter.open = true;
    textarea.value = '---\ntitle: Hello\n---\n\n# Body, edited';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect((preview.querySelector('details.md-frontmatter') as HTMLDetailsElement).open).toBe(true);
    expect(preview.querySelector('h1')?.textContent).toBe('Body, edited');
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

  it('hides the preview panel when the active worksheet is no longer a Markdown sheet', () => {
    const { view, state, tab, workbook } = setup();
    view.setMode('source');
    expect(view.panelElement.hidden).toBe(false);

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();

    expect(view.panelElement.hidden).toBe(true);
  });

  it('reopens the preview panel on returning to a Markdown sheet if it was left open', () => {
    const { view, state, tab, workbook, notes } = setup();
    view.setMode('source');

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();
    expect(view.panelElement.hidden).toBe(true);

    state.setActiveSheet(tab, notes.id);
    view.refresh();
    expect(view.panelElement.hidden).toBe(false);
  });

  it('edits the formatted view, saves Markdown text, and shows that text on request', async () => {
    const { view, state, commands, tab, workbook, notes } = setup();
    await commands.commitCellEdit(tab, 0, 0, '# Plan\n\nDraft');
    view.refresh();
    expect(shown(view)).toBe('formatted');
    const visual = view.element.querySelector('.markdown-visual')!;
    expect(visual.querySelector('h1')!.textContent).toBe('Plan');

    const paragraph = visual.querySelector('p')!;
    paragraph.textContent = 'Final';
    paragraph.dispatchEvent(new Event('input', { bubbles: true }));
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('# Plan\n\nFinal');

    // Undo shows the earlier text again.
    state.undo(tab);
    view.refresh();
    expect(visual.querySelector('p')!.textContent).toBe('Draft');

    await commands.run('markdown.source');
    expect(shown(view)).toBe('source');
    expect((view.element.querySelector('.markdown-editor-source') as HTMLTextAreaElement).value).toBe(
      '# Plan\n\nDraft',
    );
    expect(view.panelElement.hidden).toBe(false);
  });

  it('shows the Markdown text while Find is open on a formatted sheet, then gives the formatted view back', async () => {
    const { view, state, commands, tab } = setup();
    await commands.commitCellEdit(tab, 0, 0, '# Plan\n\nDraft');
    view.refresh();
    vi.useFakeTimers();
    const findBar = findPanel(view, state, commands);

    findBar.open(false);
    expect(shown(view)).toBe('source');
    const sourcePane = view.element.querySelector('.markdown-editor-source')!.parentElement as HTMLElement;
    expect(sourcePane.hidden).toBe(false);
    // No preview opens beside Find: in the shared dock it would collapse the find panel.
    expect(view.panelElement.hidden).toBe(true);
    expect(findBar.element.classList.contains('collapsed')).toBe(false);

    findBar.close();
    expect(shown(view)).toBe('formatted');
    expect(sourcePane.hidden).toBe(true);
  });

  it('shows the Markdown text when Find moves to an occurrence on a formatted sheet', async () => {
    const { view, state, commands, tab } = setup();
    await commands.commitCellEdit(tab, 0, 0, '# Plan\n\nDraft');
    view.refresh();
    vi.useFakeTimers();
    const findBar = findPanel(view, state, commands);
    findBar.open(false);
    // The user takes the formatted view back while Find is open...
    await commands.run('markdown.formatted');
    expect(shown(view)).toBe('formatted');

    // ...and Next shows the text again, because the occurrence is in it.
    const findInput = findBar.element.querySelector<HTMLInputElement>('input[type="text"]')!;
    findInput.value = 'Draft';
    findInput.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(200);
    findBar.next(1);
    expect(shown(view)).toBe('source');

    findBar.close();
    expect(shown(view)).toBe('formatted');
  });

  it('keeps the Markdown text after Find closes when the user picks it while Find shows it', async () => {
    const { view, state, commands, tab } = setup();
    await commands.commitCellEdit(tab, 0, 0, '# Plan\n\nDraft');
    view.refresh();
    vi.useFakeTimers();
    const findBar = findPanel(view, state, commands);
    findBar.open(false);

    await commands.run('markdown.source');
    findBar.close();
    expect(shown(view)).toBe('source');
    expect(view.panelElement.hidden).toBe(false);
  });

  it('keeps the formatted view after Find closes when the user picks it while Find shows the text', async () => {
    const { view, state, commands, tab } = setup();
    await commands.commitCellEdit(tab, 0, 0, '# Plan\n\nDraft');
    view.refresh();
    vi.useFakeTimers();
    const findBar = findPanel(view, state, commands);
    findBar.open(false);
    expect(shown(view)).toBe('source');

    await commands.run('markdown.formatted');
    findBar.close();
    expect(shown(view)).toBe('formatted');
  });
});

/** A formatted Markdown sheet showing `text`, on the page, with the caret's block known. */
async function formattedSheet(text: string, ui: Partial<UiPort> = {}): Promise<ReturnType<typeof setup>> {
  const sheet = setup(ui);
  await sheet.commands.commitCellEdit(sheet.tab, 0, 0, text);
  sheet.view.refresh();
  document.body.append(sheet.view.element);
  return sheet;
}

/** Put the caret in `block`, or select `from`…`to` of its first text. */
function selectIn(block: HTMLElement, from = 0, to = from): void {
  block.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const text = walker.nextNode() ?? block;
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
}

describe('Markdown tools as commands (Format > Markdown, Insert, the toolbar)', () => {
  it('makes the selected text bold with Format > Bold, the same command as on a spreadsheet', async () => {
    const { view, commands, tab, workbook, notes } = await formattedSheet('# Plan\n\nDraft words');
    selectIn(view.element.querySelector('.markdown-visual p')!, 0, 5);
    expect(commands.isFormatActive(tab, 'bold')).toBe(false);

    await commands.run('format.bold');
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('# Plan\n\n**Draft** words');
    expect(commands.isFormatActive(tab, 'bold')).toBe(true);
  });

  it('changes the kind of the paragraph with the caret from Paragraph Type…', async () => {
    const chooseMarkdownBlockKind = vi.fn(async () => 'h2' as const);
    const { view, commands, workbook, notes } = await formattedSheet('# Plan\n\nDraft', {
      chooseMarkdownBlockKind,
    });
    selectIn(view.element.querySelector('.markdown-visual p')!);
    expect(view.blockKind()).toBe('paragraph');

    await commands.run('markdown.blockKind');
    view.flushCommit();
    expect(chooseMarkdownBlockKind).toHaveBeenCalledWith('paragraph');
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('# Plan\n\n## Draft');
  });

  it('turns a paragraph into a bulleted list and back', async () => {
    const { view, commands, workbook, notes } = await formattedSheet('Draft');
    selectIn(view.element.querySelector('.markdown-visual p')!);

    await commands.run('markdown.bulletList');
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('- Draft');

    await commands.run('markdown.bulletList');
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('Draft');
  });

  it('links the selected text to the address chosen, and takes the link off again', async () => {
    const chooseMarkdownLink = vi.fn(async (current: string) =>
      current === '' ? 'https://example.com' : '',
    );
    const { view, commands, workbook, notes } = await formattedSheet('Draft words', { chooseMarkdownLink });
    selectIn(view.element.querySelector('.markdown-visual p')!, 0, 5);

    await commands.run('markdown.link');
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('[Draft](https://example.com) words');

    selectIn(view.element.querySelector('.markdown-visual a')!, 1, 1);
    await commands.run('markdown.link');
    view.flushCommit();
    expect(chooseMarkdownLink).toHaveBeenLastCalledWith('https://example.com');
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('Draft words');
  });

  it('puts a new table after the paragraph with the caret', async () => {
    const { view, commands, workbook, notes } = await formattedSheet('# Plan\n\nDraft');
    selectIn(view.element.querySelector('.markdown-visual h1')!);

    await commands.run('markdown.table');
    view.flushCommit();
    const text = workbook.sheetById(notes.id)!.markdownText;
    expect(text).toBe('# Plan\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n\nDraft');
    expect(parseMarkdownRanges(text).map(({ block }) => block.type)).toEqual([
      'heading',
      'table',
      'paragraph',
    ]);
    // Its header cells show what they are for until typed in.
    const headers = [...view.element.querySelectorAll<HTMLElement>('.markdown-visual th')];
    expect(headers.map((th) => th.dataset.placeholder)).toEqual(['Column 1', 'Column 2', 'Column 3']);
  });

  it('puts a link made inside bold text outside the bold, as Markdown keeps it', async () => {
    const chooseMarkdownLink = vi.fn(async () => 'https://example.com');
    const { view, commands, workbook, notes } = await formattedSheet('Hello **world**', {
      chooseMarkdownLink,
    });
    selectIn(view.element.querySelector('.markdown-visual strong')!, 0, 5);

    await commands.run('markdown.link');
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('Hello [world](https://example.com)');
  });

  it('puts a table after text just typed at the end, with room for more text after it', async () => {
    const { view, commands, workbook, notes } = await formattedSheet('');
    const last = view.element.querySelector<HTMLElement>('.markdown-visual p')!;
    selectIn(last);
    last.textContent = 'Draft';
    last.dispatchEvent(new Event('input', { bubbles: true }));

    await commands.run('markdown.table');
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toMatch(/^Draft\n\n\| {2}\| {2}\| {2}\|\n/);
    const blocks = [...view.element.querySelectorAll('.markdown-visual-block')].map((b) => b.tagName);
    expect(blocks).toEqual(['P', 'TABLE', 'P']);
  });

  it('puts the caret in a table made from the empty paragraph at the end (after Enter)', async () => {
    // jsdom keeps `contentEditable` as a plain property; the editor finds
    // its editable text by the attribute, as a browser reflects it.
    Object.defineProperty(HTMLElement.prototype, 'contentEditable', {
      configurable: true,
      get(this: HTMLElement) {
        return this.getAttribute('contenteditable') ?? 'inherit';
      },
      set(this: HTMLElement, value: string) {
        this.setAttribute('contenteditable', value);
      },
    });
    onTestFinished(() => {
      delete (HTMLElement.prototype as { contentEditable?: string }).contentEditable;
    });
    const { view, commands, workbook, notes } = await formattedSheet('# Plan');
    const rows = view.element.querySelectorAll<HTMLElement>('.markdown-visual-block');
    const tail = rows[rows.length - 1];
    expect(tail.tagName).toBe('P');
    selectIn(tail);
    tail.focus();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');

    await commands.run('markdown.table');
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toMatch(/^# Plan\n\n\| {2}\| {2}\| {2}\|\n/);
    const blocks = [...view.element.querySelectorAll('.markdown-visual-block')].map((b) => b.tagName);
    expect(blocks).toEqual(['H1', 'TABLE', 'P']);
    // The keyboard is in the table's first header cell, ready for its name.
    expect(focus.mock.contexts[focus.mock.contexts.length - 1]).toBe(
      view.element.querySelector('.markdown-visual th'),
    );
    focus.mockRestore();
  });

  it('says why the editing tools are off: in the Markdown text, and on a locked sheet', async () => {
    const { view, state, commands, tab, notes } = await formattedSheet('Draft');
    selectIn(view.element.querySelector('.markdown-visual p')!);
    expect(commands.isEnabled('markdown.link')).toBe(true);

    await commands.run('markdown.source');
    expect(commands.isEnabled('format.bold')).toBe(false);
    expect(commands.disabledReason('format.bold')).toMatch(/formatted view/);

    await commands.run('markdown.formatted');
    state.setSheetLocked(tab, notes.id, true);
    expect(commands.isEnabled('markdown.table')).toBe(false);
    expect(commands.disabledReason('markdown.table')).toMatch(/protected or this sheet is locked/);
  });

  it('offers none of them on a spreadsheet, saying they are for Markdown', () => {
    const { commands, workbook, state } = setup();
    workbook.setActiveSheetId(workbook.sheets[0]!.id);
    state.emit('sheets');
    expect(commands.isEnabled('markdown.link')).toBe(false);
    expect(commands.disabledReason('markdown.link')).toMatch(/Markdown documents/);
    expect(commands.isEnabled('format.bold')).toBe(true);
  });
});
