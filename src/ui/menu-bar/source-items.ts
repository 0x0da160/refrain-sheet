// SPDX-License-Identifier: MIT
/**
 * The JSON and YAML sheets' menu items (Format > JSON and YAML, see
 * `formatMenu` in ./menus.ts). They run the `source.*` commands, which the
 * data toolbar runs too (design system D-52).
 */
import type { MenuChecks, MenuItemDef } from './menu-model';

/** Format > JSON and YAML. */
export function sourceFormatItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.source.format', command: 'source.format' },
    { labelKey: 'menu.source.checkSyntax', command: 'source.checkSyntax' },
    { labelKey: 'menu.source.editAsTable', command: 'source.editAsTable' },
    // The setting has a check, so it is a group of its own (D-58).
    'separator',
    {
      labelKey: 'menu.source.autoFormat',
      command: 'source.autoFormat',
      checked: () => checks.source?.()?.autoFormat === true,
    },
  ];
}
