// SPDX-License-Identifier: MIT
/**
 * Window-level input: native clipboard events, keyboard shortcuts, file drag
 * and drop, and the leave-page confirmation.
 */
import { isAppWindow } from '../../app/app-window';
import type { CommandId, Commands } from '../../app/commands';
import { getShiftPasteMode } from '../../app/settings';
import { isMacPlatform, resolveShortcut } from '../../app/shortcuts';
import type { AppState, Tab } from '../../app/state';
import { isWorkbook } from '../../core/editor-document';
import { codeEditorAt } from '../source/code-editor';
import type { DropOverlay } from './drop-overlay';
import type { Surfaces } from './surfaces';

/** Ctrl+X / Ctrl+C / Ctrl+V via the native cut/copy/paste events, while the grid or an object over it has the keyboard. */
export function installClipboardEvents(s: Surfaces): void {
  document.addEventListener('copy', (event) => {
    if (s.grid.isNavigating() || s.grid.hasObjectFocus()) {
      s.clipboard.handleCopyEvent(event);
    }
  });
  document.addEventListener('cut', (event) => {
    if (s.grid.isNavigating() || s.grid.hasObjectFocus()) {
      s.clipboard.handleCutEvent(event);
    }
  });
  document.addEventListener('paste', (event) => {
    if (s.grid.isNavigating() || s.grid.hasObjectFocus()) {
      s.clipboard.handlePasteEvent(event);
    }
  });
}

/** The commands a key held down keeps running: each goes one step further. */
const REPEATED_BY_KEY: readonly CommandId[] = [
  'edit.undo',
  'edit.redo',
  'search.findNext',
  'search.findPrev',
  'cursors.nextSame',
  'cursors.above',
  'cursors.below',
  'worksheet.next',
  'worksheet.prev',
];

/**
 * Keyboard shortcuts through the shared command layer. Routing lives in the
 * pure `resolveShortcut` (unit-tested): it returns a command only for
 * recognized, non-reserved accelerators and never during IME composition. We
 * preventDefault only when a command is resolved and the event is cancelable,
 * so browser/OS/AT shortcuts are never suppressed.
 */
export function installShortcuts(state: AppState, commands: Commands, s: Surfaces): void {
  window.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    // The grid's hidden IME sink is a textarea, but while the grid is merely
    // navigated (no cell editor open) it is not a text-editing surface —
    // grid accelerators (Undo/Redo/Fill Down/Select All) must keep working.
    const inTextField =
      (target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        codeEditorAt(target) !== null ||
        target?.isContentEditable === true) &&
      !s.grid.isNavigating();
    const doc = state.activeTab?.doc;
    const command = resolveShortcut(
      {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      },
      {
        inTextField,
        isComposing: event.isComposing,
        // Select All is only owned while the grid itself is focused (never a
        // text field or the rest of the page — the browser keeps Ctrl+A there).
        inGrid: s.grid.isNavigating(),
        shiftPaste: getShiftPasteMode(),
        onText: isWorkbook(doc) && doc.activeSheet.kind !== 'grid',
        inCode: codeEditorAt(target) !== null,
        onMac: isMacPlatform(),
        appWindow: isAppWindow(),
      },
    );
    if (!command) {
      return;
    }
    if (command === 'file.closeTab') {
      closeFileFromKey(event, commands);
      return;
    }
    if (event.cancelable) {
      event.preventDefault();
    }
    if (!event.repeat || REPEATED_BY_KEY.includes(command)) {
      void commands.run(command);
    }
  });
}

/**
 * Close File from its key. In the installed app's window a Ctrl+W that is not
 * taken closes the window, so the key is left alone only when no file is open:
 * a key held down, or pressed while a dialog is up, does nothing.
 */
function closeFileFromKey(event: KeyboardEvent, commands: Commands): void {
  if (!event.repeat && !commands.isEnabled('file.closeTab')) {
    return;
  }
  event.preventDefault();
  if (event.repeat || isDialogUp()) {
    return;
  }
  // Leaving the field takes what is being typed in it, as pressing the tab's
  // close button does, so the file is asked about with that change in it.
  const field = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  field?.blur();
  // Taking it can ask something first (a formula typed into a CSV file).
  if (isDialogUp()) {
    return;
  }
  void commands.run('file.closeTab').then(() => {
    if (document.activeElement === document.body && field?.isConnected) {
      field.focus({ preventScroll: true });
    }
  });
}

function isDialogUp(): boolean {
  return document.querySelector('dialog[open]') !== null;
}

/** How many files are dragged, or null when the browser does not tell yet. */
function draggedCount({ items }: DataTransfer): number | null {
  return Array.from(items).filter((item) => item.kind === 'file').length || null;
}

/** Whole-window file drag & drop: open the files, check one before sending it, or compare two. */
export function installFileDrop(state: AppState, commands: Commands, drop: DropOverlay): void {
  let dragDepth = 0;
  const track = (event: DragEvent, transfer: DataTransfer): void => {
    event.preventDefault();
    drop.show(draggedCount(transfer), state.activeTab?.name ?? null);
    drop.at(event.clientX, event.clientY);
  };
  window.addEventListener('dragenter', (event) => {
    if (event.dataTransfer?.types.includes('Files')) {
      dragDepth += 1;
      track(event, event.dataTransfer);
    }
  });
  window.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) {
      track(event, event.dataTransfer);
      event.dataTransfer.dropEffect = 'copy';
    }
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      drop.hide();
    }
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    const choice = drop.at(event.clientX, event.clientY);
    drop.hide();
    const { files, handles } = droppedFiles(event);
    if (files.length === 0) return;
    void Promise.all(handles).then((resolved) => {
      if (choice === 'compareWith' && files.length === 1) {
        return commands.compare.compareWithActive(files[0], resolved[0]);
      }
      const open = (): Promise<void> => commands.openDroppedFiles(files, resolved);
      if (choice === 'check') {
        return commands.openToCheck(open);
      }
      return choice === 'compare' ? commands.compare.compareDropped(files, resolved) : open();
    });
  });
}

/** The dropped files and, where the browser offers them, writable handles for overwrite saves. */
function droppedFiles(event: DragEvent): {
  files: File[];
  handles: Array<Promise<FileSystemFileHandle | null>>;
} {
  const items = Array.from(event.dataTransfer?.items ?? []);
  const files: File[] = [];
  const handles: Array<Promise<FileSystemFileHandle | null>> = [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (!file) continue;
    files.push(file);
    const getHandle = (
      item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }
    ).getAsFileSystemHandle;
    // Must be called synchronously inside the drop event to obtain a
    // writable handle for overwrite saves (Chromium only).
    handles.push(
      typeof getHandle === 'function'
        ? getHandle
            .call(item)
            .then((h) => (h && h.kind === 'file' ? (h as FileSystemFileHandle) : null))
            .catch(() => null)
        : Promise.resolve(null),
    );
  }
  return { files, handles };
}

/**
 * The open documents with unsaved changes. The pending debounced
 * Markdown/JSON/YAML/text-sheet edits are flushed first, so an edit made in the
 * last moment is neither lost nor missed by this check. What is being typed
 * into a cell counts too: entering it can ask something, which a page that is
 * being left cannot wait for.
 */
export function unsavedTabs(state: AppState, s: Surfaces): Tab[] {
  s.markdownSheetView.flushCommit();
  s.jsonSheetView.flushCommit();
  s.yamlSheetView.flushCommit();
  s.textSheetView.flushCommit();
  const isTyping = s.grid.hasTyped() || s.formulaBar.hasTyped();
  return state.tabs.filter((tab) => tab.doc.isDirty || (isTyping && tab === state.activeTab));
}

/**
 * Leave-page confirmation. Browsers do not allow custom dialogs during
 * unload; the standard confirmation is used when any tab has unsaved changes.
 */
export function installLeaveConfirmation(state: AppState, s: Surfaces): void {
  window.addEventListener('beforeunload', (event) => {
    if (unsavedTabs(state, s).length > 0) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}
