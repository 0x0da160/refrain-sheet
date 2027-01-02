// SPDX-License-Identifier: MIT
/**
 * What the Markdown, JSON, YAML and text sheets have in common with the grid
 * beyond their own editors: a right-click menu with what applies to the text,
 * and the question whether to unlock a protected one when typing begins
 * (D-121).
 */
import type { CommandId, Commands } from '../../app/commands';
import { t } from '../../app/i18n';
import { isCoarsePointer } from '../../app/phone-layout';
import type { AppState } from '../../app/state';
import { isWorkbook } from '../../core/editor-document';
import { ICON_BY_COMMAND } from '../command-icons';
import { ContextMenu, type ContextMenuEntry } from '../context-menu';
import { cleanUpValueItems, lineItems, type MenuItemDef } from '../menu-bar/menus';
import { TextAlignJustify, BrushCleaning } from 'lucide';
import type { CodeEditor } from '../source/code-editor';

/** One of the text sheets' views. `formatted`: a Markdown one that shows no lines now. */
export interface TextSheetSurface {
  readonly active: boolean;
  readonly element: HTMLElement;
  readonly editor: CodeEditor;
  /** Takes what is being typed into the document. */
  flushCommit(): void;
  formatted?(): boolean;
  focusEditor?(): void;
}

/** What has its own right-click menu in the browser, or does something itself with a key. */
const OWN_MENU = 'button, input, select, textarea, a, img';

const isFormatted = (view: TextSheetSurface): boolean => view.formatted?.() === true;

function focusText(view: TextSheetSurface): void {
  if (view.focusEditor) view.focusEditor();
  else view.editor.focus();
}

/**
 * Asks whether to unlock the text in front, when it is protected, and then
 * runs `retry`. False when it is not protected.
 */
export function asksToUnlock(state: AppState, retry: () => void): boolean {
  const tab = state.activeTab;
  if (!tab || !isWorkbook(tab.doc) || !(tab.readOnly || tab.doc.activeSheet.locked)) {
    return false;
  }
  state.warnBlocked?.(tab, tab.readOnly ? 'book' : 'sheet', retry, tab.doc.activeSheetId);
  return true;
}

/** Edit > Select All on a text sheet: the whole text, or what the browser's own key selects in formatted Markdown. */
export function selectAllText(view: TextSheetSurface): void {
  if (!isFormatted(view)) {
    view.editor.selectAll();
    return;
  }
  const block = document.activeElement;
  const isTyping = block instanceof HTMLElement && block.isContentEditable && view.element.contains(block);
  document.getSelection()?.selectAllChildren(isTyping ? block : view.element);
}

/** The commands of `items` that can run now, without the rest. */
function available(
  commands: Commands,
  items: ReadonlyArray<MenuItemDef | 'separator'>,
  entry: (id: CommandId, labelKey: string) => ContextMenuEntry,
): ContextMenuEntry[] {
  return items.flatMap((item) => {
    if (item === 'separator' || !item.command || !commands.isEnabled(item.command)) {
      return [];
    }
    return [entry(item.command, typeof item.labelKey === 'string' ? item.labelKey : item.labelKey())];
  });
}

/** What the right-click menu of `view` offers: the clipboard, finding, and what this kind of text can have done to it. */
function entriesFor(commands: Commands, view: TextSheetSurface): ContextMenuEntry[] {
  const hasSelection = isFormatted(view)
    ? (document.getSelection()?.toString() ?? '') !== ''
    : view.editor.selectedText !== '';
  const entry = (id: CommandId, labelKey: string, disabled = false): ContextMenuEntry => ({
    label: t(labelKey),
    icon: ICON_BY_COMMAND[id],
    disabled: disabled || !commands.isEnabled(id),
    onSelect: () => void commands.run(id),
  });
  const group = (items: readonly MenuItemDef[]): ContextMenuEntry[] => available(commands, items, entry);
  const submenu = (
    labelKey: string,
    icon: typeof BrushCleaning,
    entries: ContextMenuEntry[],
  ): ContextMenuEntry[] => (entries.length === 0 ? [] : [{ label: t(labelKey), icon, submenu: entries }]);
  const groups: ContextMenuEntry[][] = [
    [
      entry('edit.cut', 'menu.edit.cut', !hasSelection),
      entry('edit.copy', 'menu.edit.copy', !hasSelection),
      entry('edit.paste', 'menu.edit.paste'),
      entry('edit.selectAll', 'menu.edit.selectAllText'),
    ],
    [
      entry('search.find', 'menu.search.find'),
      ...group([{ labelKey: 'menu.cursors.allSame', command: 'cursors.allSame' }]),
    ],
    view.formatted
      ? group([
          { labelKey: 'menu.format.bold', command: 'format.bold' },
          { labelKey: 'menu.format.italic', command: 'format.italic' },
          { labelKey: 'menu.markdown.code', command: 'markdown.code' },
          { labelKey: 'menu.markdown.link', command: 'markdown.link' },
        ])
      : group([
          { labelKey: 'menu.lines.toggleComment', command: 'lines.toggleComment' },
          { labelKey: 'menu.source.format', command: 'source.format' },
        ]),
    [
      ...submenu('menu.lines', TextAlignJustify, available(commands, lineItems(), entry)),
      ...submenu('menu.data.cleanUp', BrushCleaning, available(commands, cleanUpValueItems(), entry)),
    ],
  ];
  return groups
    .filter((entries) => entries.length > 0)
    .flatMap((entries, i) => (i === 0 ? entries : ['separator' as const, ...entries]));
}

/** Whether `event` comes from something that answers it itself: a button, a link, a picture. */
function isFromControl(event: Event): boolean {
  const [target] = event.composedPath();
  return target instanceof Element && target.closest(OWN_MENU) !== null;
}

/** Whether a key pressed in a text would change it. */
function changesText(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  return event.key.length === 1 || ['Enter', 'Backspace', 'Delete', 'Process'].includes(event.key);
}

/** Gives each of `views` its right-click menu, and has a protected one ask when typing begins. */
export function wireTextSheets(
  state: AppState,
  commands: Commands,
  views: readonly TextSheetSurface[],
): void {
  for (const view of views) {
    view.element.addEventListener('contextmenu', (event) => {
      // Shift, and a finger held down, leave the browser its own menu, which has its spelling suggestions.
      const isTouch = (event as Partial<PointerEvent>).pointerType === 'touch' || isCoarsePointer();
      if (event.shiftKey || isTouch || isFromControl(event)) {
        return;
      }
      event.preventDefault();
      if (!isFormatted(view)) {
        view.editor.placeCaret(event.clientX, event.clientY);
      }
      // The menu takes the focus, which commits what is being typed, and a change closes open menus.
      view.flushCommit();
      ContextMenu.open(entriesFor(commands, view), event.clientX, event.clientY);
    });
    for (const type of ['paste', 'cut'] as const) {
      view.element.addEventListener(type, (event) => {
        if (asksToUnlock(state, () => focusText(view))) {
          event.preventDefault();
        }
      });
    }
  }
  document.addEventListener('keydown', (event) => {
    const view = views.find(({ active }) => active);
    if (!view || !changesText(event) || isFromControl(event)) {
      return;
    }
    // A protected formatted text takes no keyboard, so the page has the key. There a space scrolls.
    const isOnPage = isFormatted(view) && event.target === document.body && event.key.length === 1;
    const isInText = event.target instanceof Node && view.element.contains(event.target);
    if (!(isInText || isOnPage) || (isFormatted(view) && event.key === ' ')) {
      return;
    }
    const isAsked = asksToUnlock(state, () => {
      focusText(view);
      if (!isFormatted(view) && event.key.length === 1) {
        view.editor.replaceSelection(event.key);
      }
    });
    if (isAsked) {
      event.preventDefault();
    }
  });
}
