// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The docked YAML worksheet view (`YamlSheetView`, #557): the source
 * editor filling its pane, the read-only preview of its structure, and
 * the commands that act on it (mirroring `JsonSheetView`: Format Document,
 * Check Syntax, Format When Leaving the Editor, Preview) — backed by the
 * `yaml` package instead of `JSON.parse`/`JSON.stringify`.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { RsfDocument } from '../../src/core/rsf/document';
import type { Worksheet } from '../../src/core/workbook/worksheet';
import { YamlSheetView } from '../../src/ui/yaml-sheet';
import { stubUi } from '../support/stub-ui';
import { typeText } from '../support/text-layout';

/** An app state with one open workbook tab whose active worksheet is a YAML worksheet. */
function setup(ui: UiPort = stubUi()): {
  view: YamlSheetView;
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
  const data = workbook.createYamlWorksheet('Config');
  workbook.insertSheetAt(1, data);
  workbook.setActiveSheetId(data.id);
  const tab = state.addTab('book.rsf', workbook, null);
  const view = new YamlSheetView(state, commands);
  commands.sourceEditors = { yaml: view };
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
describe('YamlSheetView', () => {
  it('gives the editor the style class that lets it fill the sheet', () => {
    const { view } = setup();
    // Above it is only the offer to turn a text that holds a table into one.
    expect(view.element.children[1]).toBe(view.editor.field);
    expect([...view.editor.field.classList]).toEqual(['code-editor']);
  });

  it('opens the preview panel by default', () => {
    const { view } = setup();
    expect(view.panelElement.hidden).toBe(false);
  });

  it('starts with the preview closed on an upright phone, so the text has the screen', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('43.75em'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    try {
      const { view } = setup();
      expect(view.previewShown()).toBe(false);
      expect(view.panelElement.hidden).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens and closes the preview with the Preview command; × closes it too', async () => {
    const { view, commands } = setup();
    expect(
      view.element.querySelector(
        'button:not(.source-problem-goto, .source-convert-bar button), input, select',
      ),
    ).toBeNull();

    await commands.run('view.preview');
    expect(view.panelElement.hidden).toBe(true);
    await commands.run('view.preview');
    expect(view.panelElement.hidden).toBe(false);

    (view.panelElement.querySelector('.side-panel-close-btn') as HTMLButtonElement).click();
    expect(view.panelElement.hidden).toBe(true);
    expect(view.previewShown()).toBe(false);
  });

  it('shows the structure as a tree, one node per document when the text has several', async () => {
    const { view } = setup();
    typeText(view.editor, '# a comment\nname: East\nqty: 1.0\n---\n- a\n');

    // The preview render is debounced and rAF-coalesced (see `editor-preview-perf.ts`)
    // rather than synchronous with the input event.
    await new Promise((resolve) => setTimeout(resolve, 200));

    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    expect(preview.querySelector('pre code')).toBeNull();
    expect(
      Array.from(preview.querySelectorAll('.data-tree-body > .data-tree-node > .data-tree-row')).map(
        (s) => s.textContent,
      ),
    ).toEqual(['Document 12 fields', 'Document 21 item']);
    expect(Array.from(preview.querySelectorAll('.data-tree-leaf')).map((leaf) => leaf.textContent)).toEqual([
      'nameEast',
      'qty1.0',
      '0a',
    ]);
  });

  it('shows a notice instead of a tree for a very large document', async () => {
    const { view } = setup();
    // Well past LARGE_PREVIEW_SOURCE_LENGTH (256 KB).
    typeText(view.editor, Array.from({ length: 40_000 }, (_, i) => `key${i}: value`).join('\n'));

    await new Promise((resolve) => setTimeout(resolve, 200));

    const preview = view.panelElement.querySelector('.markdown-editor-preview')!;
    expect(preview.querySelector('pre code')).toBeNull();
    expect(preview.textContent).toContain('Too large');
  });

  it('hides the preview panel when the active worksheet is no longer a YAML sheet', () => {
    const { view, state, tab, workbook } = setup();
    expect(view.panelElement.hidden).toBe(false);

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();

    expect(view.panelElement.hidden).toBe(true);
  });

  it('reopens the preview panel on returning to a YAML sheet if it was left open', () => {
    const { view, state, tab, workbook, data } = setup();

    state.setActiveSheet(tab, workbook.sheets[0].id);
    view.refresh();
    expect(view.panelElement.hidden).toBe(true);

    state.setActiveSheet(tab, data.id);
    view.refresh();
    expect(view.panelElement.hidden).toBe(false);
  });

  it('pretty-prints valid YAML in place with Format Document, as an undoable edit', async () => {
    const { view, commands, tab } = setup();
    typeText(view.editor, 'a: 1\nb: [1, 2]\n');

    await commands.run('source.format');

    expect(view.editor.text).toBe('a: 1\nb:\n  - 1\n  - 2\n');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe(view.editor.text);
  });

  it('formats with the indentation the text has', async () => {
    const { view, commands, data } = setup();
    view.editor.open('a:\n    b:   1\n    c:\n        - 2\n', 'yaml', data);
    await commands.run('source.format');
    expect(view.editor.text).toBe('a:\n    b: 1\n    c:\n        - 2\n');
  });

  it('reformats non-canonical YAML into the canonical style', async () => {
    const { view, commands, tab } = setup();
    typeText(view.editor, '{a: 1, b: 2}');

    await commands.run('source.format');

    expect(view.editor.text).toBe('a: 1\nb: 2\n');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe(view.editor.text);
  });

  it('leaves invalid YAML untouched and reports the parse error via notify, without touching the document', async () => {
    const notify = vi.fn();
    const { view, commands, tab } = setup(stubUi({ notify }));
    typeText(view.editor, 'a: [1, 2\n');

    await commands.run('source.format');

    expect(view.editor.text).toBe('a: [1, 2\n');
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe('');
  });

  it('leaves an empty document alone with Format Document, rather than writing out a literal "null"', async () => {
    const { view, commands, tab } = setup();
    expect(view.editor.text).toBe('');

    await commands.run('source.format');

    expect(view.editor.text).toBe('');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe('');
  });

  it("Format When Leaving the Editor turns the file's setting on and off (off by default)", async () => {
    const { commands, workbook } = setup();
    expect(workbook.autoFormatSource).toBe(false);

    await commands.run('source.autoFormat');
    expect(workbook.autoFormatSource).toBe(true);

    await commands.run('source.autoFormat');
    expect(workbook.autoFormatSource).toBe(false);
  });

  it('keeps empty values, ~, quoting and comments when it auto-formats', () => {
    const { view, tab, workbook } = setup();
    workbook.setAutoFormatSource(true);
    view.refresh();
    typeText(view.editor, '# settings\naaa:\nbbb: ~   # none\nccc: "1.0"\nddd:\n    - x\n');
    view.editor.field.dispatchEvent(new Event('blur'));

    expect(view.editor.text).toBe('# settings\naaa:\nbbb: ~ # none\nccc: "1.0"\nddd:\n  - x\n');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe(view.editor.text);
  });

  it('does not auto-format during a pause in typing, only when leaving the editor', () => {
    vi.useFakeTimers();
    try {
      const { view, tab, workbook } = setup();
      workbook.setAutoFormatSource(true);
      view.refresh();
      typeText(view.editor, 'b: [1, 2]\n');
      vi.advanceTimersByTime(1000);

      expect(view.editor.text).toBe('b: [1, 2]\n');
      expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe('b: [1, 2]\n');

      view.editor.field.dispatchEvent(new Event('blur'));
      expect(view.editor.text).toBe('b:\n  - 1\n  - 2\n');
    } finally {
      vi.useRealTimers();
    }
  });

  it('is read-only while its worksheet is locked', () => {
    const { view, commands, state, tab, data } = setup();
    state.setSheetLocked(tab, data.id, true);
    view.refresh();
    expect(view.editor.readOnly).toBe(true);
    expect(commands.isEnabled('source.format')).toBe(false);

    state.setSheetLocked(tab, data.id, false);
    view.refresh();
    expect(view.editor.readOnly).toBe(false);
  });

  it('auto-formats valid YAML on commit (blur) once the setting is on', async () => {
    const { view, commands, tab } = setup();
    await commands.run('source.autoFormat');
    typeText(view.editor, 'a: 1\nb: [1, 2]\n');
    view.editor.field.dispatchEvent(new Event('blur'));

    expect(view.editor.text).toBe('a: 1\nb:\n  - 1\n  - 2\n');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe(view.editor.text);
  });

  it('leaves invalid YAML untouched on commit but still commits it, even with auto-format on', () => {
    const notify = vi.fn();
    const { view, tab, workbook } = setup(stubUi({ notify }));
    workbook.setAutoFormatSource(true);
    view.refresh();
    typeText(view.editor, 'a: [1, 2\n');
    view.editor.field.dispatchEvent(new Event('blur'));

    expect(view.editor.text).toBe('a: [1, 2\n');
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe('a: [1, 2\n');
  });

  it('never writes a literal "null" for an empty document on commit, even with auto-format on', () => {
    const { view, tab, workbook } = setup();
    workbook.setAutoFormatSource(true);
    view.refresh();
    typeText(view.editor, '  ');
    view.editor.field.dispatchEvent(new Event('blur'));

    expect(view.editor.text).toBe('  ');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe('  ');
  });

  it('does not auto-format on commit when the setting is off (the default)', () => {
    const { view, tab } = setup();
    typeText(view.editor, 'a: 1\nb: [1, 2]\n');
    view.editor.field.dispatchEvent(new Event('blur'));

    expect(view.editor.text).toBe('a: 1\nb: [1, 2]\n');
    expect(tab.doc.kind === 'rsf' ? tab.doc.activeSheet.yamlText : '').toBe('a: 1\nb: [1, 2]\n');
  });
  it('reports a syntax error typed just before the editor loses focus', () => {
    const { view } = setup();
    const bar = view.element.querySelector('.source-problem-bar') as HTMLElement;
    typeText(view.editor, 'a: 1');
    view.editor.field.dispatchEvent(new Event('blur'));
    expect(bar.classList.contains('has-problem')).toBe(false);

    // Committing the edit on blur cancels the pending preview render; the
    // check must not depend on it.
    typeText(view.editor, 'a: 1\na: 2');
    view.editor.field.dispatchEvent(new Event('blur'));
    expect(bar.classList.contains('has-problem')).toBe(true);
    expect(bar.textContent).toContain('Line 2, column 1');
  });

  it('Check Syntax says so when there is no error, and otherwise puts the caret on it', async () => {
    const notify = vi.fn();
    const { view, commands } = setup(stubUi({ notify }));
    typeText(view.editor, 'a: 1\n');
    await commands.run('source.checkSyntax');
    expect(notify).toHaveBeenCalledWith('No YAML syntax errors', 'info');

    notify.mockClear();
    typeText(view.editor, 'a: 1\na: 2');
    await commands.run('source.checkSyntax');
    expect(notify).not.toHaveBeenCalled();
    expect(view.editor.findSelection.start).toBe(5);
  });

  it('re-checks shortly after typing without waiting for the preview', async () => {
    const { view } = setup();
    const bar = view.element.querySelector('.source-problem-bar') as HTMLElement;
    typeText(view.editor, 'key: [1, 2');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(bar.classList.contains('has-problem')).toBe(true);
  });
});
