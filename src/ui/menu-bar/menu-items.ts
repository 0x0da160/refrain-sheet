// SPDX-License-Identifier: MIT
/** What the menu bar, All Actions and the action search share about showing a menu item. */
import { el } from '../dom';
import type { MenuItemDef } from './menu-model';

/** Whether an item is listed now (see `MenuItemDef.offered`). */
export function isOffered(item: Pick<MenuItemDef, 'offered'>): boolean {
  return item.offered?.() !== false;
}

/** The items to list now, separators included. */
export function offeredItems(
  items: ReadonlyArray<MenuItemDef | 'separator'>,
): Array<MenuItemDef | 'separator'> {
  return items.filter((item) => item === 'separator' || isOffered(item));
}

/** An item's label, in its own font when it has one (see `MenuItemDef.labelFont`). */
export function itemLabel(text: string, font: string | undefined): HTMLElement {
  const label = el('span', { className: 'label', text });
  if (font) {
    label.style.fontFamily = font;
  }
  return label;
}
