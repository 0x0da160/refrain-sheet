// SPDX-License-Identifier: MIT
/**
 * Keyboard shortcut routing.
 *
 * Design goals:
 *
 * - **Never fight the browser, OS, or assistive technology.** Application
 *   shortcuts never take the keys a page cannot or must not override: new
 *   window/tab (Ctrl+N/T), close tab/window (Ctrl+W in a browser tab), reload (Ctrl+R/F5),
 *   history navigation (Alt+Arrow), address bar (Ctrl+L), print (Ctrl+P),
 *   zoom (Ctrl +/-/0 — low-vision users depend on it), dev tools (F12), and
 *   browser tab switching (Ctrl+Tab, Ctrl+PageUp/Down, Ctrl+1–9).
 *   {@link resolveShortcut} returns `null` for them so the browser handles
 *   them normally.
 * - **Spreadsheet keys win over the browser's.** The conventional
 *   spreadsheet keys that a page *can* take from the browser are always the
 *   app's, wherever focus is (text fields included): Ctrl+F (Find), Ctrl+H
 *   (Replace), F3 / Shift+F3 (Find Next / Previous), Ctrl+G (Go to Cell, or
 *   Go to Line on a sheet of text), and
 *   Ctrl+E (Flash Fill). The grid is virtualized, so the browser's own find
 *   cannot see rows outside the viewport anyway; the browser's find stays
 *   reachable from its own menu.
 * - Close File is Ctrl+W only in the installed app's own window
 *   ({@link ShortcutContext.appWindow}), where the browser hands the key to the
 *   page. In a browser tab the browser closes the tab before a page sees the
 *   key, so Alt+W closes the file there (and in the app's window too).
 * - Another command whose conventional key the browser keeps (New) has no
 *   shortcut rather than an unusual one; sheet switching uses
 *   Ctrl+Alt+PageDown/PageUp because plain Ctrl+PageDown/PageUp is browser
 *   tab switching. See
 *   `knowledge/references/spreadsheet-shortcut-comparison.md` for how other
 *   spreadsheets bind them.
 * - Every command is also available from the menus, so keyboard shortcuts are
 *   optional accelerators, never the only path.
 * - Shortcuts use `KeyboardEvent.key` / modifier state, never the deprecated
 *   `keyCode`, and are never triggered during IME composition or plain text
 *   entry.
 *
 * This module is a pure function so shortcut routing is unit-testable without a
 * DOM. `src/ui/shell/input.ts` computes the context and calls `preventDefault()` + runs the
 * command only when a command is returned and the event is cancelable.
 */
import { dateStamp, type DateStampKind } from '../core/date-stamp';
import type { CommandId } from './commands';

export interface ShortcutContext {
  /**
   * Focus is inside an editable text control (formula bar, inline cell
   * editor, a dialog field). Grid-editing accelerators (Undo/Redo/Fill Down)
   * are suppressed here so the field/browser keeps standard text editing.
   */
  inTextField: boolean;
  /**
   * An IME composition is in progress (or the event is a composition
   * keystroke). No application shortcut fires — the keystroke belongs to text
   * composition.
   */
  isComposing: boolean;
  /**
   * The spreadsheet grid itself has focus (and no cell editor is open).
   * Ctrl+A / Cmd+A selects all cells only in this context; anywhere else —
   * text fields, dialogs, the rest of the page — the browser's own Select
   * All is never intercepted.
   */
  inGrid?: boolean;
  /**
   * What Ctrl+Shift+V pastes (the user's setting): only the values
   * (default) or only the formatting.
   */
  shiftPaste?: 'formats' | 'values';
  /** The sheet in front is text: it has lines, not cells, for Ctrl+G to go to. */
  onText?: boolean;
  /** The keyboard is in the lines of a text sheet (`CodeEditor`), which can have several cursors. */
  inCode?: boolean;
  /** On a Mac, where the text keeps the system's own Ctrl keys (Ctrl+D deletes forward). */
  onMac?: boolean;
  /** The app is installed and runs in its own window (`isAppWindow`), where Ctrl+W is its own to use. */
  appWindow?: boolean;
}

/** The subset of `KeyboardEvent` the resolver reads (keeps it DOM-free/testable). */
export interface ShortcutKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /**
   * Physical-key code (`KeyboardEvent.code`), used only for the spreadsheet
   * zoom shortcuts: with Shift held, `key` becomes layout-dependent
   * punctuation, while `code` names the physical `Period`/`Comma`/`Digit0`
   * keys on every layout.
   */
  code?: string;
}

/**
 * Resolve a keystroke to an application command, or `null` when the app should
 * not handle it (including every browser-reserved combination). Callers must
 * only `preventDefault()` when a non-null command is returned.
 */
export function resolveShortcut(event: ShortcutKey, ctx: ShortcutContext): CommandId | null {
  // Never interfere with IME composition or its committing keystrokes.
  if (ctx.isComposing || event.key === 'Process' || event.key === 'Dead') {
    return null;
  }
  const mod = event.ctrlKey || event.metaKey;
  // Worksheet switching: Ctrl+Alt+PageDown/PageUp. Plain Ctrl+PageUp/Down is
  // browser tab switching, which a page cannot take. PageUp/PageDown produce
  // no character, so this Ctrl+Alt pair cannot collide with AltGr typing.
  if (
    event.ctrlKey &&
    event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    !ctx.inTextField &&
    (event.key === 'PageDown' || event.key === 'PageUp')
  ) {
    return event.key === 'PageDown' ? 'worksheet.next' : 'worksheet.prev';
  }
  const cursors = ctx.inCode ? resolveCursors(event, ctx.onMac === true) : null;
  if (cursors) {
    return cursors;
  }
  if (event.altKey) {
    return mod || event.shiftKey ? null : resolveAlt(event);
  }
  return mod ? resolveModified(event, ctx) : resolveFunctionKey(event, ctx);
}

/** The keys that add cursors to a text, the ones most code editors have. */
function resolveCursors(event: ShortcutKey, mac: boolean): CommandId | null {
  if (!(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (event.altKey) {
    const line = key === 'arrowup' ? 'cursors.above' : key === 'arrowdown' ? 'cursors.below' : null;
    return event.shiftKey ? null : line;
  }
  if (event.shiftKey) {
    return key === 'l' ? 'cursors.allSame' : null;
  }
  return key === 'd' ? 'cursors.nextSame' : null;
}

/**
 * The only three Alt (Option on a Mac) combinations of the app, wherever focus
 * is; AltGr (Ctrl+Alt) and OS combinations are left alone. Matched on the
 * physical key, since Option+Z types "Ω" on a Mac.
 */
function resolveAlt(event: ShortcutKey): CommandId | null {
  const isKey = (code: string, key: string): boolean =>
    event.code === code || (event.code === undefined && event.key.toLowerCase() === key);
  // Turns wrapping on or off, as in common code editors.
  if (isKey('KeyZ', 'z')) {
    return 'view.wrap';
  }
  // Opens the action search beside the menu bar (design system D-54); Ctrl+K
  // and Ctrl+Shift+P stay the browser's.
  if (isKey('Slash', '/')) {
    return 'app.findAction';
  }
  // Closes the file, from a text field too: a text or Markdown file has the
  // keyboard in its field all the time.
  return isKey('KeyW', 'w') ? 'file.closeTab' : null;
}

/** Ctrl/Cmd (never Alt) combinations. */
function resolveModified(event: ShortcutKey, ctx: ShortcutContext): CommandId | null {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const owned = resolveAlwaysOwned(key, event.shiftKey, ctx.onText === true);
  if (owned) {
    return owned;
  }
  // Close File, where the browser has no tab to close with it (see the module note).
  if (key === 'w' && !event.shiftKey && ctx.appWindow === true) {
    return 'file.closeTab';
  }
  const gridFocused = ctx.inGrid === true && !ctx.inTextField;
  // Today's date (Ctrl+;) / the current time (Ctrl+Shift+;) into the active
  // cell, while the grid has focus. The cell editor and formula bar insert
  // them at the caret themselves (see `dateStampKeyOf`); everywhere else the
  // key stays the browser's (on a Japanese layout Ctrl+; is also a zoom-in key).
  const stamp = dateStampKeyOf(event);
  if (stamp && gridFocused) {
    return stamp === 'date' ? 'edit.insertDate' : 'edit.insertTime';
  }
  // Paste Formatting / Paste Values (Ctrl+Shift+V, per the user's setting),
  // while the grid has focus. Text fields keep the browser's
  // paste-as-plain-text.
  if (key === 'v' && event.shiftKey && gridFocused) {
    return ctx.shiftPaste === 'formats' ? 'edit.pasteFormats' : 'edit.pasteValues';
  }
  // Keyboard shortcut list (Ctrl+/). Not a browser key; works anywhere.
  if (key === '/' && !event.shiftKey) {
    return 'help.shortcuts';
  }
  const physical = event.shiftKey && !ctx.inTextField ? PHYSICAL_SHIFT_KEYS.get(event.code ?? '') : undefined;
  if (physical) {
    return physical;
  }
  // Select All Cells: owned only while the grid itself is focused, so the
  // browser's global Ctrl+A (page text, text inputs) is never suppressed.
  if (key === 'a' && !event.shiftKey && gridFocused) {
    return 'edit.selectAll';
  }
  // Grid-editing accelerators: only when not editing text, so text fields and
  // the browser keep their own undo/redo and typing.
  return ctx.inTextField ? null : resolveGridEditing(key, event.shiftKey);
}

/**
 * Keys that are the app's wherever focus is: Save / Save with Options (widely
 * accepted overrides of "save page"), Open, and Find / Replace (Ctrl+F /
 * Ctrl+H; the older Ctrl+Shift+F / Ctrl+Shift+H still work), Go to Cell or
 * Line (Ctrl+G), and Flash Fill (Ctrl+E), which take precedence over the browser's
 * find, history, find-next, and search-box keys (see the module note).
 */
function resolveAlwaysOwned(key: string, shift: boolean, onText: boolean): CommandId | null {
  switch (key) {
    case 's':
      return shift ? 'file.saveOptions' : 'file.save';
    case 'o':
      return shift ? null : 'file.open';
    case 'f':
      return 'search.find';
    case 'h':
      return 'search.replace';
    case 'g':
      if (shift) {
        return null;
      }
      return onText ? 'search.goToLine' : 'search.goToCell';
    case 'e':
      return shift ? null : 'edit.flashFill';
    default:
      return null;
  }
}

/**
 * Ctrl+Shift+<physical key>, outside text fields so typing punctuation is
 * never disturbed. Spreadsheet zoom: Period (in) / Comma (out) / Digit0
 * (reset) — deliberately NOT the browser's zoom keys (Ctrl +/-/0), which are
 * never intercepted. Number format presets: Digit1 (number), Digit4
 * (currency), Digit5 (percent). KeyL turns the header filter buttons on or
 * off. Matched on `code` so Shift-shifted layouts
 * (>, <, !, $, %) resolve identically.
 */
const PHYSICAL_SHIFT_KEYS: ReadonlyMap<string, CommandId> = new Map([
  ['Period', 'view.zoom.in'],
  ['Comma', 'view.zoom.out'],
  ['Digit0', 'view.zoom.reset'],
  ['Digit1', 'format.presetNumber'],
  ['Digit4', 'format.presetCurrency'],
  ['Digit5', 'format.presetPercent'],
  ['KeyL', 'sheet.headerFilter'],
]);

/**
 * Undo/Redo, Fill Down, and Bold/Italic/Underline/Clear formatting. Unlike
 * Ctrl+Shift+B (the browser's bookmarks-bar toggle), plain Ctrl+B/I/U are not
 * browser-reserved, so they are safe to own. Clear formatting is Ctrl+\; on
 * Japanese keyboards the same key may report the yen sign.
 */
function resolveGridEditing(key: string, shift: boolean): CommandId | null {
  if (key === 'z') {
    return shift ? 'edit.redo' : 'edit.undo';
  }
  if (shift) {
    return null;
  }
  switch (key) {
    case 'y':
      return 'edit.redo';
    case 'd':
      return 'edit.fillDown';
    case 'b':
      return 'format.bold';
    case 'i':
      return 'format.italic';
    case 'u':
      return 'format.underline';
    case '\\':
    case '\u00a5':
      return 'format.clear';
    default:
      return null;
  }
}

/** Unmodified (or Shift-only) function keys; never Ctrl/Cmd/Alt. */
function resolveFunctionKey(event: ShortcutKey, ctx: ShortcutContext): CommandId | null {
  // Find next/previous: F3 / Shift+F3, always the app's (opening the Find and
  // Replace panel if it is closed), over the browser's find-next.
  if (event.key === 'F3') {
    return event.shiftKey ? 'search.findPrev' : 'search.findNext';
  }
  // Function keys are suppressed in text fields to avoid surprising an active
  // edit, and F1/F5/F6/F11/F12 stay the browser's.
  if (ctx.inTextField) {
    return null;
  }
  // Recalculate formulas (spreadsheet convention; not a browser key).
  if (event.key === 'F9' && !event.shiftKey) {
    return 'sheet.recalculate';
  }
  // Insert a worksheet: Shift+F11 (plain F11 stays the browser's full screen).
  if (event.key === 'F11' && event.shiftKey) {
    return 'worksheet.add';
  }
  return null;
}

/**
 * Ctrl+; (today's date) or Ctrl+Shift+; (the current time), read from the
 * character the key produces: `;` for the date, `:` for the time. On a US
 * layout `:` is Shift+; and on a Japanese layout it has its own key, so both
 * get the conventional pair. Ctrl+Shift+; on a Japanese layout produces `+`
 * and stays the browser's zoom-in.
 */
export function dateStampKeyOf(event: ShortcutKey): DateStampKind | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) {
    return null;
  }
  if (event.key === ';') {
    // Some browsers report the unshifted character while Cmd is held.
    return event.shiftKey ? 'time' : 'date';
  }
  return event.key === ':' ? 'time' : null;
}

/** Today's date or the current time on this device's clock, as cell text. */
export function localDateStamp(kind: DateStampKind, now: Date = new Date()): string {
  return dateStamp(kind, now.getTime(), -now.getTimezoneOffset() * 60_000);
}

/** One row of the keyboard shortcut list (Help > Keyboard Shortcuts). */
interface ShortcutDoc {
  /** Alternative keys, written the Windows/Linux way (see {@link displayShortcutKeys}). */
  keys: readonly string[];
  /** More keys, listed first, that work only in the installed app's own window. */
  appWindowKeys?: readonly string[];
  descKey: string;
}

/** A titled group of rows in the keyboard shortcut list. */
export interface ShortcutGroup {
  titleKey: string;
  items: readonly ShortcutDoc[];
}

/**
 * The keyboard shortcut list, grouped by task. Cut/Copy/Paste are handled
 * through native clipboard events (not the resolver) and the movement keys
 * by the grid, but all are listed so the list is complete.
 */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    titleKey: 'shortcut.group.file',
    items: [
      { keys: ['Ctrl+O'], descKey: 'shortcut.open' },
      { keys: ['Ctrl+S'], descKey: 'shortcut.save' },
      { keys: ['Ctrl+Shift+S'], descKey: 'shortcut.saveOptions' },
      { keys: ['Alt+W'], appWindowKeys: ['Ctrl+W'], descKey: 'shortcut.closeFile' },
    ],
  },
  {
    titleKey: 'shortcut.group.edit',
    items: [
      { keys: ['F2'], descKey: 'shortcut.editCell' },
      { keys: ['Enter', 'Shift+Enter'], descKey: 'shortcut.commitDown' },
      { keys: ['Tab', 'Shift+Tab'], descKey: 'shortcut.moveRightLeft' },
      { keys: ['Ctrl+Enter'], descKey: 'shortcut.commitStay' },
      { keys: ['Alt+Enter'], descKey: 'shortcut.newLine' },
      { keys: ['Esc'], descKey: 'shortcut.cancelEdit' },
      { keys: ['F4'], descKey: 'shortcut.refToggle' },
      { keys: ['Alt+↓', 'Alt+↑'], descKey: 'shortcut.yearChoice' },
      { keys: ['Delete', 'Backspace'], descKey: 'shortcut.clearCells' },
      { keys: ['Ctrl+;'], descKey: 'shortcut.insertDate' },
      { keys: ['Ctrl+Shift+;'], descKey: 'shortcut.insertTime' },
      { keys: ['Ctrl+Z'], descKey: 'shortcut.undo' },
      { keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], descKey: 'shortcut.redo' },
      { keys: ['Ctrl+X'], descKey: 'shortcut.cut' },
      { keys: ['Ctrl+C'], descKey: 'shortcut.copy' },
      { keys: ['Ctrl+V'], descKey: 'shortcut.paste' },
      { keys: ['Ctrl+Shift+V'], descKey: 'shortcut.pasteSpecial' },
      { keys: ['Ctrl+D'], descKey: 'shortcut.fillDown' },
      { keys: ['Ctrl+E'], descKey: 'shortcut.flashFill' },
    ],
  },
  {
    titleKey: 'shortcut.group.move',
    items: [
      { keys: ['Arrows'], descKey: 'shortcut.moveCell' },
      { keys: ['Shift+Arrows'], descKey: 'shortcut.extendSelection' },
      { keys: ['Ctrl+Arrows'], descKey: 'shortcut.dataEdge' },
      { keys: ['Home', 'End'], descKey: 'shortcut.rowStartEnd' },
      { keys: ['Ctrl+Home'], descKey: 'shortcut.jumpToStart' },
      { keys: ['Ctrl+End'], descKey: 'shortcut.jumpToEnd' },
      { keys: ['PageUp', 'PageDown'], descKey: 'shortcut.page' },
      { keys: ['Ctrl+A'], descKey: 'shortcut.selectAll' },
      { keys: ['Ctrl+G'], descKey: 'shortcut.goToCell' },
      { keys: ['Ctrl+G'], descKey: 'shortcut.goToLine' },
      { keys: ['Alt+Down'], descKey: 'shortcut.filterMenu' },
      { keys: ['Ctrl+Shift+L'], descKey: 'shortcut.headerFilter' },
    ],
  },
  {
    titleKey: 'shortcut.group.format',
    items: [
      { keys: ['Ctrl+B'], descKey: 'shortcut.bold' },
      { keys: ['Ctrl+I'], descKey: 'shortcut.italic' },
      { keys: ['Ctrl+U'], descKey: 'shortcut.underline' },
      { keys: ['Ctrl+Shift+1'], descKey: 'shortcut.formatNumber' },
      { keys: ['Ctrl+Shift+4'], descKey: 'shortcut.formatCurrency' },
      { keys: ['Ctrl+Shift+5'], descKey: 'shortcut.formatPercent' },
      { keys: ['Ctrl+\\'], descKey: 'shortcut.clearFormatting' },
    ],
  },
  {
    titleKey: 'shortcut.group.search',
    items: [
      { keys: ['Ctrl+F'], descKey: 'shortcut.find' },
      { keys: ['Ctrl+H'], descKey: 'shortcut.replace' },
      { keys: ['F3', 'Shift+F3'], descKey: 'shortcut.findNextPrevKeys' },
      { keys: ['Enter', 'Shift+Enter'], descKey: 'shortcut.findNextPrev' },
    ],
  },
  {
    titleKey: 'shortcut.group.sheet',
    items: [
      { keys: ['Ctrl+Alt+PageDown'], descKey: 'shortcut.nextSheet' },
      { keys: ['Ctrl+Alt+PageUp'], descKey: 'shortcut.prevSheet' },
      { keys: ['Shift+F11'], descKey: 'shortcut.addSheet' },
      { keys: ['F9'], descKey: 'shortcut.recalculate' },
    ],
  },
  {
    // Keys of a selected shape, image or chart (`src/ui/grid/objects/layer.ts`)
    // and of its settings panel (`src/ui/objects-panel/index.ts`).
    titleKey: 'shortcut.group.objects',
    items: [
      { keys: ['Tab', 'Shift+Tab'], descKey: 'shortcut.objectNext' },
      { keys: ['Arrows'], descKey: 'shortcut.objectMove' },
      { keys: ['Shift+Arrows'], descKey: 'shortcut.objectMoveFar' },
      { keys: ['F2'], descKey: 'shortcut.objectText' },
      { keys: ['Enter'], descKey: 'shortcut.objectSettings' },
      { keys: ['Delete', 'Backspace'], descKey: 'shortcut.objectDelete' },
      { keys: ['Esc'], descKey: 'shortcut.objectBack' },
    ],
  },
  {
    titleKey: 'shortcut.group.view',
    items: [
      { keys: ['Ctrl+Shift+.'], descKey: 'shortcut.zoomIn' },
      { keys: ['Ctrl+Shift+,'], descKey: 'shortcut.zoomOut' },
      { keys: ['Ctrl+Shift+0'], descKey: 'shortcut.zoomReset' },
      { keys: ['Ctrl+Wheel'], descKey: 'shortcut.zoomWheel' },
      { keys: ['Alt+Z'], descKey: 'shortcut.wrap' },
      { keys: ['Alt+↓', 'Alt+↑'], descKey: 'shortcut.compareStep' },
      { keys: ['Ctrl+/'], descKey: 'shortcut.list' },
      { keys: ['Alt+/'], descKey: 'shortcut.findAction' },
    ],
  },
  {
    // Keys of the text sheets' editor (`src/ui/source/code-editor.ts`, `resolveCursors`).
    titleKey: 'shortcut.group.text',
    items: [
      { keys: ['Ctrl+D'], descKey: 'shortcut.nextSame' },
      { keys: ['Ctrl+Shift+L'], descKey: 'shortcut.allSame' },
      { keys: ['Ctrl+Alt+Up', 'Ctrl+Alt+Down'], descKey: 'shortcut.cursorAboveBelow' },
      { keys: ['Alt+Click'], descKey: 'shortcut.cursorAtClick' },
      { keys: ['Alt+Drag'], descKey: 'shortcut.rectangle' },
      { keys: ['Esc'], descKey: 'shortcut.oneCursor' },
      { keys: ['Alt+Up', 'Alt+Down'], descKey: 'shortcut.moveLines' },
      { keys: ['Alt+Shift+Down'], descKey: 'shortcut.duplicateLines' },
      { keys: ['Ctrl+Shift+K'], descKey: 'shortcut.deleteLines' },
      { keys: ['Ctrl+/'], descKey: 'shortcut.toggleComment' },
    ],
  },
  {
    // Keys of the Markdown sheet's formatted view (`src/ui/markdown/visual.ts`);
    // Bold and Italic are under Formatting.
    titleKey: 'shortcut.group.markdown',
    items: [
      { keys: ['Shift+Enter'], descKey: 'shortcut.markdownLineBreak' },
      { keys: ['Alt+Shift+Up', 'Alt+Shift+Down'], descKey: 'shortcut.markdownMoveBlock' },
      { keys: ['Ctrl+Enter'], descKey: 'shortcut.markdownTask' },
      { keys: ['Ctrl+Enter'], descKey: 'shortcut.markdownRowBelow' },
    ],
  },
];

/** Menu shortcut labels whose macOS key is not a plain Ctrl→Cmd swap. */
const MAC_SHORTCUT_OVERRIDES: Readonly<Record<string, string>> = {
  // macOS redo convention; Cmd+Y is not bound on a Mac.
  'Ctrl+Y': 'Cmd+Shift+Z',
  // macOS reserves Cmd+H (Hide), so Replace uses Cmd+Shift+H there.
  'Ctrl+H': 'Cmd+Shift+H',
  // macOS takes Cmd+Shift+4 / 5 for screenshots, so the number format
  // presets keep the Control key there.
  'Ctrl+Shift+1': 'Ctrl+Shift+1',
  'Ctrl+Shift+4': 'Ctrl+Shift+4',
  'Ctrl+Shift+5': 'Ctrl+Shift+5',
  // The Mac keyboard names the Alt key Option.
  'Alt+Enter': 'Option+Enter',
  'Alt+Up': 'Option+Up',
  'Alt+Down': 'Option+Down',
  'Alt+↓': 'Option+↓',
  'Alt+↑': 'Option+↑',
  'Alt+W': 'Option+W',
  'Alt+Z': 'Option+Z',
  'Alt+/': 'Option+/',
  'Ctrl+Alt+Up': 'Cmd+Option+Up',
  'Ctrl+Alt+Down': 'Cmd+Option+Down',
  'Alt+Click': 'Option+Click',
  'Alt+Drag': 'Option+Drag',
  'Alt+Shift+Up': 'Option+Shift+Up',
  'Alt+Shift+Down': 'Option+Shift+Down',
};

/** True on macOS (and iPadOS with a hardware keyboard), where Cmd replaces Ctrl. */
export function isMacPlatform(
  nav: Pick<Navigator, 'platform' | 'userAgent'> | undefined = globalThis.navigator,
): boolean {
  if (!nav) {
    return false;
  }
  return /Mac|iPhone|iPad|iPod/.test(nav.platform || nav.userAgent || '');
}

/**
 * The shortcut label a menu shows for `keys` (written the Windows/Linux way,
 * e.g. `Ctrl+Shift+F`) on the current platform, so the menus always name the
 * key {@link resolveShortcut} actually accepts: on macOS `Ctrl+` becomes
 * `Cmd+`, except in Ctrl+Alt combinations, which use the Control key there
 * too.
 */
export function displayShortcut(keys: string, mac: boolean): string {
  if (!mac) {
    return keys;
  }
  const override = MAC_SHORTCUT_OVERRIDES[keys];
  if (override) {
    return override;
  }
  return keys.startsWith('Ctrl+Alt+') ? keys : keys.replace(/^Ctrl\+/, 'Cmd+');
}

/**
 * A shortcut-list row's keys as shown on the current platform: each
 * alternative through {@link displayShortcut}, duplicates (two Windows keys
 * that are the same key on a Mac) dropped, joined with " / ".
 */
export function displayShortcutKeys(keys: readonly string[], mac: boolean): string {
  return Array.from(new Set(keys.map((k) => displayShortcut(k, mac)))).join(' / ');
}
