// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The docked Markdown worksheet view (`MarkdownSheetView`, #486, #502): the
 * source textarea filling its pane (not a cramped default-sized box), and
 * the preview's dockable `panelElement` side panel. A sheet opens formatted
 * (見たまま). Its tools are commands (View > Markdown, Format > Markdown, the
 * toolbar), run here the way the menus and the toolbar run them. Find in the
 * formatted view is in `formatted-find.test.ts`.
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { MarkdownSheetView } from '../../../src/ui/markdown/sheet';
import { getMarkdownThemeId } from '../../../src/app/markdown-theme';
import { parseMarkdownRanges } from '../../../src/core/markdown';
import { formattedSheet, markdownSheet, selectIn } from '../../support/markdown-sheet';
import { stubUi } from '../../support/stub-ui';

/** Which view the sheet shows: its formatted document or its Markdown text. */
function shown(view: MarkdownSheetView): 'formatted' | 'source' {
  return view.formatted() ? 'formatted' : 'source';
}

afterEach(() => {
  vi.useRealTimers();
  document.body.textContent = '';
});

describe('MarkdownSheetView', () => {
  it('applies the chosen display theme to the preview and the Formatted editor, and remembers it', async () => {
    localStorage.clear();
    const { view, state, commands } = markdownSheet();
    const preview = view.panelElement.querySelector('.markdown-editor-preview') as HTMLElement;
    const visual = view.element.querySelector('.markdown-visual') as HTMLElement;
    expect(getMarkdownThemeId()).toBe('standard');
    expect(preview.dataset.mdTheme).toBe('standard');
    expect(preview.classList.contains('md-doc')).toBe(true);

    await commands.run('markdown.theme.book');
    expect(preview.dataset.mdTheme).toBe('book');
    expect(visual.dataset.mdTheme).toBe('book');
    expect(visual.dataset.mdFont).toBe('mincho');
    expect(visual.dataset.mdEmphasis).toBe('dots');
    expect(visual.style.getPropertyValue('--md-measure')).toBe('38ic');
    expect(visual.style.getPropertyValue('--md-background')).toBe('light-dark(#F4F4EB, #141A22)');

    // A new view (another window, a reload) starts with the remembered theme.
    const again = new MarkdownSheetView(state, new Commands(state, stubUi(), document));
    expect((again.element.querySelector('.markdown-visual') as HTMLElement).dataset.mdTheme).toBe('book');

    await commands.run('markdown.theme.standard');
    expect(preview.dataset.mdTheme).toBe('standard');
    expect(visual.style.getPropertyValue('--md-measure')).toBe('44ic');
    expect(localStorage.length).toBe(0);
  });

  it('sets the lines closer together or further apart in any theme, and remembers it', async () => {
    localStorage.clear();
    const chooseMarkdownLineSpacing = vi.fn(async (): Promise<'narrow' | 'wide' | 'standard' | null> => null);
    const { view, state, commands } = markdownSheet({ chooseMarkdownLineSpacing });
    const surfaces = [
      view.element.querySelector<HTMLElement>('.markdown-visual')!,
      view.panelElement.querySelector<HTMLElement>('.markdown-editor-preview')!,
    ];
    const measures = (): string[][] =>
      surfaces.map(({ style }) =>
        ['--md-leading', '--md-gap', '--md-cell-leading'].map((name) => style.getPropertyValue(name)),
      );
    const standard = ['1.75', '0.8', '1.5'];
    expect(measures()).toEqual([standard, standard]);

    const choose = async (spacing: 'narrow' | 'wide' | 'standard' | null): Promise<void> => {
      chooseMarkdownLineSpacing.mockResolvedValueOnce(spacing);
      await commands.run('markdown.lineSpacing');
      await Promise.resolve();
    };
    await choose('narrow');
    expect(measures()).toEqual([
      ['1.4', '0.48', '1.2'],
      ['1.4', '0.48', '1.2'],
    ]);
    // Another theme is shown at the same spacing, and so is a new view (a reload).
    await commands.run('markdown.theme.book');
    expect(measures()[0][0]).toBe('1.52');
    const again = new MarkdownSheetView(state, new Commands(state, stubUi(), document));
    expect(
      again.element.querySelector<HTMLElement>('.markdown-visual')!.style.getPropertyValue('--md-leading'),
    ).toBe('1.52');

    // Closing the list changes nothing.
    await choose(null);
    expect(chooseMarkdownLineSpacing).toHaveBeenLastCalledWith('narrow');
    expect(measures()[0][0]).toBe('1.52');

    await choose('wide');
    expect(measures()[0][0]).toBe('2.28');
    await commands.run('markdown.theme.standard');
    await choose('standard');
    expect(measures()).toEqual([standard, standard]);
    expect(localStorage.length).toBe(0);
  });

  it('is read-only while its worksheet is locked, so nothing typed is refused later', () => {
    const { view, state, tab, notes } = markdownSheet();
    state.setSheetLocked(tab, notes.id, true);
    view.refresh();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.readOnly).toBe(true);

    state.setSheetLocked(tab, notes.id, false);
    view.refresh();
    expect(textarea.readOnly).toBe(false);
  });

  it('gives the source textarea the shared flex-sizing style class, not just its own id-scoped class', () => {
    const { view } = markdownSheet();
    const textarea = view.element.querySelector('textarea')!;
    expect(textarea.classList.contains('markdown-editor-source')).toBe(true);
  });

  it('opens formatted (見たまま) by default, with the Markdown text and the preview panel hidden', () => {
    const { view } = markdownSheet();
    expect(shown(view)).toBe('formatted');
    const sourcePane = view.element.querySelector('.markdown-editor-source')!.parentElement as HTMLElement;
    expect(sourcePane.hidden).toBe(true);
    expect(view.panelElement.hidden).toBe(true);
  });

  it('has no tool row of its own: its tools are on the app toolbar', () => {
    const { view } = markdownSheet();
    expect(view.element.querySelector('.markdown-editor-toolbar, select')).toBeNull();
    expect(view.element.firstElementChild!.classList.contains('markdown-editor-panes')).toBe(true);
  });

  it('opens the preview panel once the sheet shows its Markdown text', () => {
    const { view } = markdownSheet();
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
    const { view, commands } = markdownSheet();

    await commands.run('markdown.source');
    expect(view.panelElement.hidden).toBe(true);
    expect(view.previewShown()).toBe(false);

    await commands.run('view.preview');
    expect(view.panelElement.hidden).toBe(false);
  });

  it('opens and closes the preview from View > Preview, beside the Markdown text only', async () => {
    const { view, commands } = markdownSheet();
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
    const { view } = markdownSheet();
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
    const { view } = markdownSheet();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '| A | B |\n| --- | --- |\n| 1 | 2 |';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    expect(preview.querySelector('table')).not.toBeNull();
    expect(preview.querySelector('th')?.textContent).toBe('A');
  });

  it('shows frontmatter in the preview, and keeps it open while the source is typed in', () => {
    const { view } = markdownSheet();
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
    const { view } = markdownSheet();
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
    const { view, state, tab, workbook } = markdownSheet();
    view.setMode('source');
    expect(view.panelElement.hidden).toBe(false);

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();

    expect(view.panelElement.hidden).toBe(true);
  });

  it('reopens the preview panel on returning to a Markdown sheet if it was left open', () => {
    const { view, state, tab, workbook, notes } = markdownSheet();
    view.setMode('source');

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();
    expect(view.panelElement.hidden).toBe(true);

    state.setActiveSheet(tab, notes.id);
    view.refresh();
    expect(view.panelElement.hidden).toBe(false);
  });

  it('edits the formatted view, saves Markdown text, and shows that text on request', async () => {
    const { view, state, commands, tab, workbook, notes } = markdownSheet();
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
});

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

  it('adds and deletes the rows and columns of the table with the caret, each a step of its own', async () => {
    const source = 'Fruit\n\n| Name | Price |\n| --- | ---: |\n| Apple | 120 |\n\nEnd';
    const { view, state, commands, tab, workbook, notes } = await formattedSheet(source);
    const text = (): string => workbook.sheetById(notes.id)!.markdownText;
    const table = (): string => text().split('\n\n')[1];
    const cell = (row: number, column: number): HTMLElement =>
      view.element.querySelectorAll('.markdown-visual tr')[row].children[column] as HTMLElement;

    selectIn(view.element.querySelector('.markdown-visual p')!);
    expect(commands.isEnabled('sheet.insertRowBelow')).toBe(false);
    expect(commands.disabledReason('sheet.insertRowBelow')).toBe('Click in a cell of a table first.');

    // What was typed just before stays when the new row is undone.
    selectIn(cell(1, 0));
    cell(1, 0).textContent = 'Pear';
    cell(1, 0).dispatchEvent(new Event('input', { bubbles: true }));
    await commands.run('sheet.insertRowBelow');
    expect(table()).toBe('| Name | Price |\n| --- | ---: |\n| Pear | 120 |\n|  |  |');
    // The caret went along into the new row, so this adds to its right.
    await commands.run('sheet.insertColRight');
    expect(table()).toBe('| Name |  | Price |\n| --- | --- | ---: |\n| Pear |  | 120 |\n|  |  |  |');
    expect(cell(0, 1).dataset.placeholder).toBe('Column 2');
    expect(text().startsWith('Fruit\n\n') && text().endsWith('\n\nEnd')).toBe(true);
    await commands.run('sheet.deleteCols');
    await commands.run('sheet.deleteRows');
    expect(table()).toBe('| Name | Price |\n| --- | ---: |\n| Pear | 120 |');

    for (let i = 0; i < 4; i++) state.undo(tab);
    expect(table()).toBe('| Name | Price |\n| --- | ---: |\n| Pear | 120 |');
    state.undo(tab);
    expect(text()).toBe(source);
  });

  it('keeps the only row and the only column of a table, and says how to delete it all', async () => {
    const { view, commands } = await formattedSheet('| Name |\n| --- |');
    selectIn(view.element.querySelector('.markdown-visual th')!);
    for (const command of ['sheet.deleteRows', 'sheet.deleteCols'] as const) {
      expect(commands.isEnabled(command)).toBe(false);
      expect(commands.disabledReason(command)).toMatch(/at least one row and one column/);
    }
    expect(commands.isEnabled('sheet.insertRowBelow')).toBe(true);
  });

  it('opens the list for rows and columns from the tools of a table, about its last cell without a caret', async () => {
    const chooseMarkdownTableEdit = vi.fn(async () => 'rowBelow' as const);
    const { view, workbook, notes } = await formattedSheet(
      'Fruit\n\n| Name | Price |\n| --- | --- |\n| Apple | 120 |',
      { chooseMarkdownTableEdit },
    );
    const tools = [...view.element.querySelectorAll<HTMLElement>('.markdown-block-table')];
    expect(tools).toHaveLength(1);
    expect(tools[0].getAttribute('aria-label')).toBe('Table Rows & Columns…');
    tools[0].click();
    expect(chooseMarkdownTableEdit).toHaveBeenCalledWith({ row: 1, column: 1, rows: 2, columns: 2 });
    await vi.waitFor(() =>
      expect(workbook.sheetById(notes.id)!.markdownText).toMatch(/\| Apple \| 120 \|\n\| {2}\| {2}\|$/),
    );
  });

  it('adds a row below with Ctrl+Enter in a table, and none with Enter', async () => {
    const { view, workbook, notes } = await formattedSheet('| Name |\n| --- |\n| Apple |\n| Pear |');
    const press = (ctrlKey: boolean): void => {
      const cell = view.element.querySelector<HTMLElement>('.markdown-visual td')!;
      selectIn(cell);
      cell.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey, bubbles: true, cancelable: true }),
      );
    };
    press(false);
    view.flushCommit();
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('| Name |\n| --- |\n| Apple |\n| Pear |');
    press(true);
    expect(workbook.sheetById(notes.id)!.markdownText).toBe('| Name |\n| --- |\n| Apple |\n|  |\n| Pear |');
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
    const { commands, workbook, state } = markdownSheet();
    workbook.setActiveSheetId(workbook.sheets[0]!.id);
    state.emit('sheets');
    for (const command of ['markdown.link', 'markdown.lineSpacing'] as const) {
      expect(commands.isEnabled(command)).toBe(false);
      expect(commands.disabledReason(command)).toMatch(/Markdown documents/);
    }
    expect(commands.isEnabled('format.bold')).toBe(true);
  });
});
