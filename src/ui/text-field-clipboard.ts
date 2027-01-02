// SPDX-License-Identifier: MIT
/**
 * Cut, Copy and Paste from the menus and the toolbar while a Markdown, JSON,
 * YAML or text sheet is showing. Such a sheet keeps its whole text in one
 * cell, so the grid's clipboard (which cuts and pastes whole cells) must never
 * run there: a toolbar Cut used to empty the entire document. Instead the
 * commands act on the sheet's focused text editor, exactly like its own
 * Ctrl+X / Ctrl+C / Ctrl+V: its selected text, through the browser's editing
 * commands so the edit fires `input` (and is committed and undoable like
 * typing). The toolbar keeps focus in the editor while clicked; a menu takes
 * it, so the editor last used is remembered ({@link rememberTextEditors}) and
 * focused again, which brings back its selection. The text is in a code editor
 * (`CodeEditor`), and a Markdown sheet's formatted view edits in editable
 * blocks, so both count beside text fields.
 */
import { codeEditorAt } from './source/code-editor';

/** The source-sheet text editor that last had focus: a text field, a code editor, or an editable block. */
let lastEditor: HTMLElement | null = null;

/** Remember the last text editor focused inside `roots` (the source-sheet views). */
export function rememberTextEditors(doc: Document, roots: readonly HTMLElement[]): void {
  doc.addEventListener('focusin', (event) => {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target instanceof HTMLTextAreaElement ||
        target instanceof HTMLInputElement ||
        codeEditorAt(target) !== null ||
        target.isContentEditable) &&
      roots.some((root) => root.contains(target))
    ) {
      lastEditor = target;
    }
  });
}

/** The remembered editor, when it is still on screen. */
function rememberedEditor(): HTMLElement | null {
  return lastEditor?.isConnected && lastEditor.getClientRects().length > 0 ? lastEditor : null;
}

/** The focused text editor (a textarea, text input, code editor, or editable region), or null. */
function focusedTextField(doc: Document): HTMLElement | null {
  const active = doc.activeElement;
  if (!(active instanceof HTMLElement)) {
    return null;
  }
  if (active instanceof HTMLTextAreaElement || codeEditorAt(active)) {
    return active;
  }
  if (active instanceof HTMLInputElement) {
    return ['text', 'search', ''].includes(active.type) ? active : null;
  }
  return active.isContentEditable ? active : null;
}

/** The focused field's selected text. */
function selectedText(doc: Document, field: HTMLElement): string {
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
    return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  }
  const code = codeEditorAt(field);
  if (code) {
    return code.selectedText;
  }
  // An editable block's selection is the document's: only a selection inside the block is its text.
  const selection = doc.getSelection();
  return selection && field.contains(selection.anchorNode) ? selection.toString() : '';
}

function isReadOnly(field: HTMLElement): boolean {
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
    return field.readOnly || field.disabled;
  }
  const code = codeEditorAt(field);
  if (code) {
    return code.readOnly;
  }
  // An editable block stops being editable when its sheet is locked or the file is protected.
  return !field.isContentEditable;
}

/** Puts `text` in place of the field's selection, keeping the editor's own undo and firing `input`, like typing. */
function replaceSelected(doc: Document, field: HTMLElement, text: string): void {
  const code = codeEditorAt(field);
  if (code) {
    code.replaceSelection(text);
  } else if (text === '') {
    doc.execCommand('delete');
  } else {
    doc.execCommand('insertText', false, text);
  }
}

/**
 * Run `action` on the focused text editor. Returns false when no text editor
 * has focus (nothing was done), so the caller can say so.
 */
export async function textFieldClipboard(doc: Document, action: 'cut' | 'copy' | 'paste'): Promise<boolean> {
  const field = focusedTextField(doc) ?? rememberedEditor();
  if (!field) {
    // A protected formatted text has no field to type in, but it can be selected.
    const onPage = action === 'copy' ? (doc.getSelection()?.toString() ?? '') : '';
    if (onPage !== '') {
      await navigator.clipboard.writeText(onPage);
    }
    return onPage !== '';
  }
  field.focus();
  if (action === 'paste') {
    if (isReadOnly(field)) {
      return true;
    }
    const text = await navigator.clipboard.readText();
    replaceSelected(doc, field, text);
    return true;
  }
  const text = selectedText(doc, field);
  if (text === '') {
    return true;
  }
  await navigator.clipboard.writeText(text);
  if (action === 'cut' && !isReadOnly(field)) {
    replaceSelected(doc, field, '');
  }
  return true;
}
