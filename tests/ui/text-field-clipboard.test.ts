// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The toolbar's and the menus' Cut, Copy and Paste in a text worksheet's code
 * editor: they act on its selection, and leave a protected text as it is.
 */
import '../support/text-layout';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodeEditor } from '../../src/ui/source/code-editor';
import { rememberTextEditors, textFieldClipboard } from '../../src/ui/text-field-clipboard';

let editor: CodeEditor;
let clipboard = '';

beforeEach(() => {
  clipboard = '';
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: async (text: string) => void (clipboard = text),
      readText: async () => clipboard,
    },
  });
  editor = new CodeEditor({ id: 'text', label: 'Text', indentation: { tabs: true, width: 4 } });
  document.body.replaceChildren(editor.field);
  editor.open('one two', null);
  editor.view.dispatch({ selection: { anchor: 0, head: 4 } });
  editor.focus();
});

afterEach(() => {
  editor.view.destroy();
  vi.unstubAllGlobals();
});

describe('textFieldClipboard in a code editor', () => {
  it('cuts the selection, and puts what was cut where the caret is', async () => {
    expect(await textFieldClipboard(document, 'cut')).toBe(true);
    expect(clipboard).toBe('one ');
    expect(editor.text).toBe('two');
    editor.view.dispatch({ selection: { anchor: 3 } });
    expect(await textFieldClipboard(document, 'paste')).toBe(true);
    expect(editor.text).toBe('twoone ');
  });

  it('copies from a protected text, and changes nothing in it', async () => {
    editor.readOnly = true;
    await textFieldClipboard(document, 'cut');
    expect(clipboard).toBe('one ');
    await textFieldClipboard(document, 'paste');
    expect(editor.text).toBe('one two');
  });

  it('goes to the editor last used once a menu has taken the focus', async () => {
    editor.field.getClientRects = () => [{}] as unknown as DOMRectList;
    rememberTextEditors(document, [document.body]);
    editor.field.blur();
    editor.focus();
    editor.field.blur();
    expect(document.activeElement).toBe(document.body);
    expect(await textFieldClipboard(document, 'copy')).toBe(true);
    expect(clipboard).toBe('one ');
  });
});
