// SPDX-License-Identifier: MIT
/**
 * What the action search (design system D-54) looks through, and how it
 * ranks a query against it. Each entry is a command from the menus, with the
 * menus that hold it (shown as its place, "Format > Number Format"), its
 * shortcut and its icon, plus the commands offered only on a right-click
 * menu. A query matches an entry's name in either language, its aliases
 * (`actionSearch.alias.<command>` in each locale: other words people use for
 * it) and the names of its place, ignoring case, width, hiragana versus
 * katakana, and the particles that join the words of a Japanese name.
 */
import type { IconNode } from 'lucide';
import type { CommandId } from '../../app/commands';
import { isCommandAvailable } from '../../app/edition';
import { CATALOGS, LOCALES, getLocale, t } from '../../app/i18n';
import { ICON_BY_COMMAND } from '../command-icons';
import { foldForSearch } from '../search-text';
import { isOffered } from './menu-items';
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
  /** Whether the menus list it now (see `MenuItemDef.offered`). */
  offered?: () => boolean;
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

/** Moving a file tab, and bringing back a closed one: on a tab's right-click menu only (D-54, D-103). */
const FILE_TAB_COMMANDS: ReadonlyArray<[CommandId, string]> = [
  ['tab.moveFirst', 'menu.view.moveTabFirst'],
  ['tab.moveLeft', 'menu.view.moveTabLeft'],
  ['tab.moveRight', 'menu.view.moveTabRight'],
  ['tab.moveLast', 'menu.view.moveTabLast'],
  ['file.reopenClosed', 'menu.file.reopenClosed'],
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
          offered: item.offered,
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

interface Field {
  text: string;
  /** The same without its particles. */
  bare: string;
  /** How well a match here counts: lower is better. */
  weight: number;
}

/**
 * Without the particles を, の, に and へ after a word, which people leave out
 * or mix up: シート追加 for シートを追加. To be used before folding, which
 * makes the ノ of ノート a の too.
 */
const withoutParticles = (text: string): string => text.replace(/(?<=[\p{L}\p{N}])[をのにへ]/gu, '');

/** How well `token` matches `text`: a prefix, the start of a word, anywhere, or not at all. */
function matchRank(text: string, token: string): number | null {
  if (text.startsWith(token)) return 0;
  if (` ${text}`.includes(` ${token}`)) return 1;
  return text.includes(token) ? 2 : null;
}

function fieldsOf(entry: ActionEntry): Field[] {
  const current = getLocale();
  const label = keyOf(entry.labelKey);
  const field = (text: string, weight: number): Field => ({
    text: foldForSearch(text),
    bare: foldForSearch(withoutParticles(text)),
    weight,
  });
  const fields = [field(textOf(label, current), 0)];
  for (const locale of LOCALES) {
    if (locale !== current) fields.push(field(textOf(label, locale), 1));
    const aliases = CATALOGS[locale][`actionSearch.alias.${entry.command}`];
    if (aliases) {
      for (const alias of aliases.split(/[,、]/)) fields.push(field(alias, 2));
    }
    for (const key of entry.place) fields.push(field(textOf(key, locale), 4));
  }
  return fields.filter(({ text }) => text !== '');
}

/** A lower score is a better match; null when some word of the query matches nothing, with its particles or without. */
function scoreOf(entry: ActionEntry, tokens: readonly string[], bare: readonly string[]): number | null {
  const fields = fieldsOf(entry);
  let score = 0;
  for (const [i, token] of tokens.entries()) {
    let best: number | null = null;
    for (const field of fields) {
      const rank = matchRank(field.text, token) ?? matchRank(field.bare, bare[i]);
      if (rank !== null && (best === null || field.weight + rank < best)) best = field.weight + rank;
    }
    if (best === null) return null;
    score += best;
  }
  // The whole query at the start of the name, spaces included, leads.
  return fields[0].text.startsWith(tokens.join(' ')) ? score - 1 : score;
}

/**
 * The entries matching `query`, best first. Of equally good ones those that
 * can run now (`enabled`) lead: sorting rows and sorting lines, or deleting
 * them, have names as close as that. The rest keep menu order.
 */
export function searchActions(
  entries: readonly ActionEntry[],
  query: string,
  enabled: (command: CommandId) => boolean,
): ActionEntry[] {
  const whole = foldForSearch(query);
  if (whole === '') return [];
  const tokens = whole.split(' ');
  // As many as there are tokens: the first letter of each stays.
  const bare = foldForSearch(withoutParticles(query)).split(' ');
  const hits = entries.filter(isOffered).flatMap((entry) => {
    const score = scoreOf(entry, tokens, bare);
    return score === null ? [] : [{ entry, score, greyed: enabled(entry.command) ? 0 : 1 }];
  });
  return hits.sort((a, b) => a.score - b.score || a.greyed - b.greyed).map((hit) => hit.entry);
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
