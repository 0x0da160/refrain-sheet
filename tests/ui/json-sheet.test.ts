// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The docked JSON worksheet view (`JsonSheetView`, #529): the source
 * textarea filling its pane, the read-only preview of its structure, and
 * the commands that act on it (Format > JSON and YAML and the data toolbar:
 * Format Document, Check Syntax, Format When Leaving the Editor, Preview).
 */
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { setLocale } from '../../src/app/i18n';
import { AppState, type Tab } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { RsfDocument } from '../../src/core/rsf/document';
import type { Worksheet } from '../../src/core/workbook/worksheet';
import { JsonSheetView } from '../../src/ui/json-sheet';
import { stubUi } from '../support/stub-ui';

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
    // Only the line under the editor has buttons: Go to Error and Copy path.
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

  it('shows the structure as a tree, each value as written, following the source', async () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{"a": true, "n": 1.50, "list": [1, 2]}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    // The preview render is debounced and rAF-coalesced (see `editor-preview-perf.ts`)
    // rather than synchronous with the input event.
    await new Promise((resolve) => setTimeout(resolve, 200));

    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    expect(preview.querySelector('pre code')).toBeNull();
    const leaves = Array.from(preview.querySelectorAll('.data-tree-leaf')).map((leaf) => leaf.textContent);
    expect(leaves).toEqual(['atrue', 'n1.50', '01', '12']);
    expect(preview.querySelector('.syn-literal')?.textContent).toBe('true');
    expect(preview.querySelector('.data-tree-node > .data-tree-row')?.textContent).toBe('list2 items');
  });

  it('keeps the last tree, dimmed, under a note while the text has an error', async () => {
    const { view } = setup();
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '{"a": 1}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    textarea.value = '{"a": 1,';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));

    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    expect(preview.querySelector('.data-tree-body.data-tree-stale .data-tree-leaf')?.textContent).toBe('a1');
    expect(preview.querySelector<HTMLElement>('.data-tree-note')!.hidden).toBe(false);
  });

  it('shows a notice instead of a tree for a very large document', async () => {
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
    // The caret goes where the missing comma belongs: just after the value 1.
    expect(textarea.selectionStart).toBe(9);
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
    expect(bar.querySelector('.source-problem-text')?.textContent).toBe(
      'Line 2, column 8: A comma (,) or a closing brace (}) is needed after this value.',
    );
    (bar.querySelector('.source-problem-goto') as HTMLButtonElement).click();
    expect(textarea.selectionStart).toBe(9);

    textarea.value = '{"a": 1, "b": 2}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    // The line is gone, and a screen reader is told that the text is right.
    expect(bar.classList.contains('visually-hidden')).toBe(true);
    expect(bar.querySelector('[role="status"]')?.textContent).toBe('No JSON syntax errors');
    expect((bar.querySelector('.source-problem-goto') as HTMLButtonElement).hidden).toBe(true);
  });

  /** Type `text` into the editor and wait for the preview's tree to be drawn. */
  async function typeAndRender(view: JsonSheetView, text: string): Promise<HTMLTextAreaElement> {
    const textarea = view.element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = text;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    return textarea;
  }

  function moveCaret(textarea: HTMLTextAreaElement, offset: number): void {
    textarea.setSelectionRange(offset, offset);
    textarea.dispatchEvent(new Event('select'));
  }

  it('says where the caret is in the structure, and marks its row in the tree', async () => {
    const { view } = setup();
    const text = '{"owners": [{"name": "Ann"}, {"name": "Bo"}]}';
    const textarea = await typeAndRender(view, text);
    const path = view.path.element;

    moveCaret(textarea, text.indexOf('Bo'));
    expect(path.hidden).toBe(false);
    expect(Array.from(path.querySelectorAll('.data-path-step')).map((step) => step.textContent)).toEqual([
      'owners',
      '1',
      'name',
    ]);
    expect(path.querySelector('.data-path-crumbs')?.getAttribute('data-tooltip')).toBe('owners[1].name');
    expect(view.panelElement.querySelector('[aria-selected="true"]')?.textContent).toBe('nameBo');

    // Outside every key there is no path to show.
    moveCaret(textarea, 0);
    expect(path.hidden).toBe(true);
    expect(view.panelElement.querySelector('[aria-selected="true"]')).toBeNull();
  });

  it('copies the caret’s path as owners[1].name, and says so', async () => {
    const notify = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, 'clipboard');
    });
    const { view } = setup(stubUi({ notify }));
    const text = '{"owners": [{"name": "Ann"}, {"name": "Bo"}]}';
    const textarea = await typeAndRender(view, text);
    moveCaret(textarea, text.indexOf('Bo'));

    view.path.element.querySelector<HTMLButtonElement>('.data-path-copy')!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith('owners[1].name');
    expect(notify).toHaveBeenCalledWith('Copied the path owners[1].name to the clipboard.', 'info');
  });

  it('selects a row’s key in the text when the row is chosen in the tree', async () => {
    const { view } = setup();
    const text = '{"owners": [{"name": "Ann"}], "n": 1}';
    const textarea = await typeAndRender(view, text);
    const row = (label: string): HTMLElement =>
      Array.from(view.panelElement.querySelectorAll<HTMLElement>('.data-tree-row')).find((r) =>
        r.textContent?.startsWith(label),
      )!;

    row('owners').click();
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([1, 9]);
    row('n1').click();
    expect(text.slice(textarea.selectionStart, textarea.selectionEnd)).toBe('"n"');
    // A list item has no key: the caret goes to the start of its value.
    row('01 field').click();
    expect(textarea.selectionStart).toBe(text.indexOf('{"name"'));
    expect(textarea.selectionEnd).toBe(textarea.selectionStart);
  });

  it('on a phone held upright, closes the preview when a row is chosen, so the text shows', async () => {
    const realMatchMedia = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({
      matches: query.includes('portrait'),
    })) as typeof matchMedia;
    onTestFinished(() => {
      globalThis.matchMedia = realMatchMedia;
    });
    const { view, commands } = setup();
    const toolsChanged = vi.fn();
    view.onToolsChange = toolsChanged;
    if (!view.previewShown()) {
      await commands.run('view.preview');
    }
    toolsChanged.mockClear();
    const textarea = await typeAndRender(view, '{"a": 1}');

    view.panelElement.querySelector<HTMLElement>('.data-tree-row')!.click();
    expect(view.panelElement.hidden).toBe(true);
    expect(toolsChanged).toHaveBeenCalledTimes(1);
    expect(textarea.selectionStart).toBe(1);
  });

  it('says the common errors in the user’s language, and marks the error in the text', async () => {
    setLocale('ja');
    onTestFinished(() => setLocale('en'));
    const { view } = setup();
    await typeAndRender(view, '{\n "a": 1,\n}');
    const bar = view.element.querySelector('.source-problem-bar')!;
    expect(bar.querySelector('.source-problem-text')?.textContent).toBe(
      '2 行目, 8 列目: 最後の項目のあとに余分なカンマ（,）があります。カンマを削除してください。',
    );
    expect(view.element.querySelector('.source-code-line.has-problem .code-problem')?.textContent).toBe(',');
    expect(bar.classList.contains('visually-hidden')).toBe(false);
    expect(bar.querySelector('.source-problem-status')?.getAttribute('role')).toBe('status');
  });
});
