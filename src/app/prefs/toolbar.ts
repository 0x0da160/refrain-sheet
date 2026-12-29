// SPDX-License-Identifier: MIT
/**
 * The main toolbar's settings: whether it is shown, and which commands it
 * holds in which order (View > Customize Toolbar…). Each scene (`scene.ts`:
 * spreadsheet, CSV, Markdown, JSON and YAML, text) keeps its own order, so
 * arranging the toolbar for one kind of document leaves the others as they
 * were. Kept in this browser's `localStorage` only, never in a file, so a
 * file opens the same on every device whatever toolbar each one has. Only
 * command ids are stored: nothing private, so this stays in storage even
 * under `file://`.
 */
import type { CommandId } from '../commands';
import type { DocumentScene } from '../scene';
import { safeStorageGet, safeStorageRemove, safeStorageSet } from '../storage';

const SHOWN_KEY = 'refrain-csv-html.toolbar';
/** One order for every document, as releases before the scenes stored it. */
const LEGACY_ITEMS_KEY = 'refrain-csv-html.toolbarItems';
const itemsKey = (scene: DocumentScene): string => `refrain-csv-html.toolbarItems.${scene}`;
/**
 * The scenes an order stored before the scenes carries over to: the two that
 * show cells, where that one order was made and used. The others start from
 * their own defaults.
 */
const CARRIED_OVER: readonly DocumentScene[] = ['table', 'csv'];

/** Most commands a toolbar may hold (more are ignored). */
const MAX_TOOLBAR_ITEMS = 100;

/** Save, Undo and Redo: the start of every scene's toolbar. */
const SAVE_AND_UNDO: readonly CommandId[] = ['file.save', 'edit.undo', 'edit.redo'];

/** Cut, Copy and Paste: on the cells, or on a text sheet's selected text. */
const CLIPBOARD: readonly CommandId[] = ['edit.cut', 'edit.copy', 'edit.paste'];

/**
 * What each scene's toolbar holds before it is customized, and after Reset
 * (design system D-52). Only what can be used in that scene: a CSV file
 * keeps no formatting, and a Markdown, JSON, YAML or text sheet has no cells.
 */
const DEFAULT_ITEMS: Record<DocumentScene, readonly CommandId[]> = {
  table: [
    ...SAVE_AND_UNDO,
    ...CLIPBOARD,
    'format.bold',
    'format.italic',
    'format.underline',
    'format.alignLeft',
    'format.alignCenter',
    'format.alignRight',
    'format.font',
    'format.textColor',
    'format.backgroundColor',
    'format.borders',
    'format.numberFormat',
    'sheet.sort',
    'sheet.filter',
  ],
  csv: [...SAVE_AND_UNDO, ...CLIPBOARD, 'sheet.sort', 'sheet.filter', 'search.find'],
  markdown: [
    ...SAVE_AND_UNDO,
    'markdown.blockKind',
    'format.bold',
    'format.italic',
    'markdown.bulletList',
    'markdown.link',
    'markdown.table',
    'markdown.rowsAndColumns',
    'markdown.copyAs',
    'markdown.formatted',
    'markdown.source',
    'markdown.lineSpacing',
    'markdown.textWidth',
    'markdown.tableView',
    'view.preview',
  ],
  data: [...SAVE_AND_UNDO, 'source.format', 'source.checkSyntax', 'source.editAsTable', 'view.preview'],
  text: [...SAVE_AND_UNDO, ...CLIPBOARD, 'search.find'],
};

/**
 * The commands each scene's toolbar shows with their name beside the icon,
 * wherever they are placed: the ones that scene is used for most. Every other
 * button is an icon, named by its tooltip and to screen readers.
 */
const NAMED_ITEMS: Record<DocumentScene, readonly CommandId[]> = {
  table: ['format.numberFormat', 'sheet.sort', 'sheet.filter'],
  csv: ['sheet.sort', 'sheet.filter', 'search.find'],
  markdown: ['markdown.link', 'markdown.table', 'markdown.formatted', 'markdown.source'],
  data: ['source.format', 'source.checkSyntax', 'source.editAsTable'],
  text: ['search.find'],
};

/** Whether `scene`'s toolbar shows `id` with its name beside the icon. */
export function isNamedToolbarItem(scene: DocumentScene, id: string): boolean {
  return (NAMED_ITEMS[scene] as readonly string[]).includes(id);
}

/** The commands `scene`'s toolbar holds before it is customized, and after Reset. */
export function defaultToolbarItems(scene: DocumentScene): readonly CommandId[] {
  return DEFAULT_ITEMS[scene];
}

/** Whether the toolbar is shown (it is unless hidden from the View menu). */
export function getToolbarShown(): boolean {
  return safeStorageGet(SHOWN_KEY) !== 'false';
}

export function setToolbarShown(shown: boolean): void {
  if (shown) {
    safeStorageRemove(SHOWN_KEY);
  } else {
    safeStorageSet(SHOWN_KEY, 'false');
  }
}

/**
 * Move an order stored before the scenes to the scenes it carries over to,
 * once: a scene that already has its own order keeps it.
 */
function carryOverLegacyItems(): void {
  const legacy = safeStorageGet(LEGACY_ITEMS_KEY);
  if (legacy === null) {
    return;
  }
  for (const scene of CARRIED_OVER) {
    if (safeStorageGet(itemsKey(scene)) === null) {
      safeStorageSet(itemsKey(scene), legacy);
    }
  }
  safeStorageRemove(LEGACY_ITEMS_KEY);
}

/**
 * The commands on `scene`'s toolbar, in order, as stored; its default when
 * none are stored or the stored value is unreadable. Callers skip any id
 * they do not know (one a later release removed).
 */
export function getToolbarItems(scene: DocumentScene): readonly string[] {
  carryOverLegacyItems();
  const raw = safeStorageGet(itemsKey(scene));
  if (raw === null) {
    return defaultToolbarItems(scene);
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const ids = parsed.filter((id): id is string => typeof id === 'string');
      return [...new Set(ids)].slice(0, MAX_TOOLBAR_ITEMS);
    }
  } catch {
    // Unreadable: fall back to the default below.
  }
  return defaultToolbarItems(scene);
}

/** Store `scene`'s toolbar commands, or (with `null`) go back to its default. */
export function setToolbarItems(scene: DocumentScene, ids: readonly string[] | null): void {
  carryOverLegacyItems();
  if (ids === null) {
    safeStorageRemove(itemsKey(scene));
  } else {
    safeStorageSet(itemsKey(scene), JSON.stringify([...new Set(ids)].slice(0, MAX_TOOLBAR_ITEMS)));
  }
}
