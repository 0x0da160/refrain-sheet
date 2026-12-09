// SPDX-License-Identifier: MIT
/**
 * Whether a submenu offers anything that can be used now. The menu bar, the
 * phone's All Actions list and the right-click menus all grey out a submenu
 * parent whose every entry is unavailable, so the menu shows at a glance
 * that nothing in it can be used. The parent still opens, so the greyed
 * entries inside, and why each cannot be used, can still be read.
 */
import type { Commands } from '../app/commands';
import type { MenuItemDef } from './menu-bar/menu-model';

/** The shape shared by the entries of every menu: a nested list, if any. */
interface NestedEntry<T> {
  submenu?: ReadonlyArray<T | 'separator'>;
}

/**
 * True when `items` holds at least one command and every command in it, at
 * any depth, is unavailable. `unavailable` answers for one entry without a
 * submenu: true or false for a command, and null for an entry that is no
 * command at all, such as a group heading, which does not count either way.
 */
export function allUnavailable<T extends NestedEntry<T>>(
  items: ReadonlyArray<T | 'separator'>,
  unavailable: (item: T) => boolean | null,
): boolean {
  let commands = 0;
  for (const item of items) {
    if (item === 'separator') {
      continue;
    }
    if (item.submenu && item.submenu.length > 0) {
      if (!allUnavailable(item.submenu, unavailable)) {
        return false;
      }
      commands += 1;
      continue;
    }
    const state = unavailable(item);
    if (state === false) {
      return false;
    }
    if (state === true) {
      commands += 1;
    }
  }
  return commands > 0;
}

/**
 * `allUnavailable` for the menus' own definitions (the menu bar and All
 * Actions), asking the command layer whether each command can run now.
 */
export function menuItemsUnavailable(
  items: ReadonlyArray<MenuItemDef | 'separator'>,
  commands: Pick<Commands, 'isEnabled'>,
): boolean {
  return allUnavailable(items, (item) =>
    item.heading || !item.command ? null : !commands.isEnabled(item.command),
  );
}
