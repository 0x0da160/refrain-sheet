// SPDX-License-Identifier: MIT
import type { CodeEditor } from '../../src/ui/source/code-editor';

/**
 * jsdom lays nothing out, and leaves out the parts of the DOM a code editor
 * (`CodeEditor`) measures its text and finds its selection with. Import this
 * first in a test that uses one: everything is then found to have no size.
 */
const NO_BOX = { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON: () => ({}) };

Range.prototype.getBoundingClientRect ??= () => NO_BOX;
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
// CodeMirror takes jsdom for Safari, where it finds the selection with this.
document.execCommand ??= () => false;

/** Types `text` in place of the whole text. */
export function typeText(editor: CodeEditor, text: string): void {
  editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.length } });
  editor.replaceSelection(text);
}

/** Selects from one offset of the text to another, or puts the caret at the first. */
export function selectText(editor: CodeEditor, anchor: number, head = anchor): void {
  editor.view.dispatch({ selection: { anchor, head } });
}
