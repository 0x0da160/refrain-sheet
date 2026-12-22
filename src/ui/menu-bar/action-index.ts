// SPDX-License-Identifier: MIT
/**
 * What the action search (design system D-54) looks through, and how it
 * ranks a query against it. Each entry is a command from the menus, with the
 * menus that hold it (shown as its place, "Format > Number Format"), its
 * shortcut and its icon, plus the commands offered only on a right-click
 * menu. A query matches an entry's name in either language, its aliases
 * (`actionSearch.alias.<command>` in each locale: other words people use for
 * it) and the names of its place, ignoring case, width, and hiragana versus
 * katakana.
 */
import type { IconNode } from 'lucide';
import type { CommandId } from '../../app/commands';
import { isCommandAvailable } from '../../app/edition';
import { CATALOGS, LOCALES, getLocale, t } from '../../app/i18n';
import { ICON_BY_COMMAND } from '../command-icons';
import type { MenuDef, MenuItemDef } from './menu-model';

export interface ActionEntry {
  command: CommandId;
  /** The name, as the menus give it (a key, or a resolver for a name that follows state). */
  labelKey: MenuItemDef['labelKey'];
  /** Keys naming where it is, outermost first: the menu and any submenu, or a right-click menu. */
  place: readonly string[];
  shortcut?: MenuItemDef['shortcut'];
  icon?: IconNode;
  /** For an item with a check mark in the menus: whether it is on now. */
  checked?: () => boolean;
}

/** Arranging, saving and deleting shapes: on a shape's right-click menu only (D-54). */
const OBJECT_COMMANDS: ReadonlyArray<[CommandId, string]> = [
  ['object.bringToFront', 'menu.insert.bringToFront'],
  ['object.bringForward', 'menu.insert.bringForward'],
  ['object.sendBackward', 'menu.insert.sendBackward'],
  ['object.sendToBack', 'menu.insert.sendToBack'],
  ['object.alignLeft', 'menu.insert.alignLeft'],
  ['object.alignCenter', 'menu.insert.alignCenter'],
  ['object.alignRight', 'menu.insert.alignRight'],
  ['object.alignTop', 'menu.insert.alignTop'],
  ['object.alignMiddle', 'menu.insert.alignMiddle'],
  ['object.alignBottom', 'menu.insert.alignBottom'],
  ['object.distributeHorizontally', 'menu.insert.distributeHorizontally'],
  ['object.distributeVertically', 'menu.insert.distributeVertically'],
  ['object.group', 'menu.insert.group'],
  ['object.ungroup', 'menu.insert.ungroup'],
  ['object.saveAsPng', 'menu.insert.saveAsPng'],
  ['object.saveAsSvg', 'menu.insert.saveAsSvg'],
  ['object.delete', 'menu.insert.deleteObject'],
];

/** Moving a file tab: on the tab's right-click menu only (D-54). */
const FILE_TAB_COMMANDS: ReadonlyArray<[CommandId, string]> = [
  ['tab.moveFirst', 'menu.view.moveTabFirst'],
  ['tab.moveLeft', 'menu.view.moveTabLeft'],
  ['tab.moveRight', 'menu.view.moveTabRight'],
  ['tab.moveLast', 'menu.view.moveTabLast'],
];

/** Every command in `menus`, in menu order, then the right-click-only ones. */
export function actionEntries(menus: readonly MenuDef[]): ActionEntry[] {
  const entries: ActionEntry[] = [];
  const seen = new Set<CommandId>();
  const walk = (items: ReadonlyArray<MenuItemDef | 'separator'>, place: string[]): void => {
    for (const item of items) {
      if (item === 'separator' || item.heading) continue;
      if (item.submenu) {
        walk(item.submenu, [...place, typeof item.labelKey === 'function' ? item.labelKey() : item.labelKey]);
      } else if (item.command && !seen.has(item.command)) {
        seen.add(item.command);
        entries.push({
          command: item.command,
          labelKey: item.labelKey,
          place,
          shortcut: item.shortcut,
          icon: item.checked ? undefined : (item.icon ?? ICON_BY_COMMAND[item.command]),
          checked: item.checked,
        });
      }
    }
  };
  for (const menu of menus) walk(menu.items, [menu.labelKey]);
  const rightClick = (list: ReadonlyArray<[CommandId, string]>, placeKey: string): void => {
    for (const [command, labelKey] of list) {
      if (seen.has(command) || !isCommandAvailable(command)) continue;
      seen.add(command);
      entries.push({ command, labelKey, place: [placeKey], icon: ICON_BY_COMMAND[command] });
    }
  };
  rightClick(OBJECT_COMMANDS, 'actionSearch.place.object');
  rightClick(FILE_TAB_COMMANDS, 'actionSearch.place.fileTab');
  return entries;
}

/** The text of `key` in `locale`: a key with no dot is literal text (a zoom level). */
function textOf(key: string, locale: (typeof LOCALES)[number]): string {
  return key.includes('.') ? (CATALOGS[locale][key] ?? CATALOGS.en[key] ?? key) : key;
}

const keyOf = (labelKey: MenuItemDef['labelKey']): string =>
  typeof labelKey === 'function' ? labelKey() : labelKey;

/** The name shown for `entry`, in the current language. */
export function entryLabel(entry: ActionEntry): string {
  return textOf(keyOf(entry.labelKey), getLocale());
}

/** Where `entry` is, in the current language: "Format > Number Format"; `from` 1 leaves the menu out. */
export function entryPlace(entry: ActionEntry, from = 0): string {
  return entry.place
    .slice(from)
    .map((key) => t(key))
    .join(' > ');
}

/**
 * Text folded for matching: compatibility forms (full-width letters, the
 * ellipsis), case, and katakana to hiragana, with punctuation as spaces.
 */
export function foldForSearch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\.{3}/g, '')
    .replace(/[()[\]「」『』【】・、。,:;/>›&+"'“”‘’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * `label` cut where words of `query` match it, folded as the search folds
 * them, so the matched letters can be set in bold. A match by another name
 * (an alias, the other language) marks nothing.
 */
export function matchedParts(label: string, query: string): Array<{ text: string; matched: boolean }> {
  const chars = [...label];
  let folded = '';
  const origin: number[] = []; // the character of `label` each folded character came from
  chars.forEach((char, i) => {
    const text = foldForSearch(char) || ' ';
    folded += text;
    for (let k = 0; k < text.length; k++) origin.push(i);
  });
  const marks = new Array<boolean>(chars.length).fill(false);
  for (const token of foldForSearch(query).split(' ')) {
    if (token === '') continue;
    const word = ` ${folded}`.indexOf(` ${token}`);
    const at = word >= 0 ? word : folded.indexOf(token);
    if (at >= 0) {
      for (let k = at; k < at + token.length; k++) marks[origin[k]] = true;
    }
  }
  const parts: Array<{ text: string; matched: boolean }> = [];
  chars.forEach((char, i) => {
    const last = parts[parts.length - 1];
    if (last && last.matched === marks[i]) last.text += char;
    else parts.push({ text: char, matched: marks[i] });
  });
  return parts;
}

interface Field {
  text: string;
  /** How well a match here counts: lower is better. */
  weight: number;
}

/** How well `token` matches `text`: a prefix, the start of a word, anywhere, or not at all. */
function matchRank(text: string, token: string): number | null {
  if (text.startsWith(token)) return 0;
  if (` ${text}`.includes(` ${token}`)) return 1;
  return text.includes(token) ? 2 : null;
}

function fieldsOf(entry: ActionEntry): Field[] {
  const current = getLocale();
  const label = keyOf(entry.labelKey);
  const fields: Field[] = [{ text: foldForSearch(textOf(label, current)), weight: 0 }];
  for (const locale of LOCALES) {
    if (locale !== current) fields.push({ text: foldForSearch(textOf(label, locale)), weight: 1 });
    const aliases = CATALOGS[locale][`actionSearch.alias.${entry.command}`];
    if (aliases) {
      for (const alias of aliases.split(/[,、]/)) fields.push({ text: foldForSearch(alias), weight: 2 });
    }
    for (const key of entry.place) fields.push({ text: foldForSearch(textOf(key, locale)), weight: 4 });
  }
  return fields.filter((field) => field.text !== '');
}

/** A lower score is a better match; null when some word of the query matches nothing. */
function scoreOf(entry: ActionEntry, tokens: readonly string[], whole: string): number | null {
  const fields = fieldsOf(entry);
  let score = 0;
  for (const token of tokens) {
    let best: number | null = null;
    for (const field of fields) {
      const rank = matchRank(field.text, token);
      if (rank !== null && (best === null || field.weight + rank < best)) best = field.weight + rank;
    }
    if (best === null) return null;
    score += best;
  }
  // The whole query at the start of the name, spaces included, leads.
  return fields[0].text.startsWith(whole) ? score - 1 : score;
}

/** The entries matching `query`, best first; ties keep menu order. */
export function searchActions(entries: readonly ActionEntry[], query: string): ActionEntry[] {
  const whole = foldForSearch(query);
  if (whole === '') return [];
  const tokens = whole.split(' ');
  return entries
    .map((entry, order) => ({ entry, order, score: scoreOf(entry, tokens, whole) }))
    .filter((hit): hit is { entry: ActionEntry; order: number; score: number } => hit.score !== null)
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map((hit) => hit.entry);
}

/**
 * `found` gathered by the menu each entry is in (or its right-click menu),
 * the menu of the best match first and the order of the matches kept within
 * each.
 */
export function groupByMenu(
  found: readonly ActionEntry[],
): Array<{ menuKey: string; entries: ActionEntry[] }> {
  const groups = new Map<string, ActionEntry[]>();
  for (const entry of found) {
    const group = groups.get(entry.place[0]);
    if (group) group.push(entry);
    else groups.set(entry.place[0], [entry]);
  }
  return Array.from(groups, ([menuKey, entries]) => ({ menuKey, entries }));
}
