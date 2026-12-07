// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's menu items (see `formatMenu` and `insertMenu` in
 * ./menus.ts): Format > Markdown (the view, the paragraph, the display
 * theme) and Insert > Link… and Table. They run the `markdown.*` commands,
 * which the Markdown toolbar runs too (design system D-52).
 */
import type { CommandId } from '../../app/commands';
import { MARKDOWN_THEMES } from '../../app/markdown-theme';
import type { MenuChecks, MenuItemDef } from './menu-model';

/** Format > Markdown. */
export function markdownFormatItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  const state = (): ReturnType<NonNullable<MenuChecks['markdown']>> => checks.markdown?.() ?? null;
  return [
    {
      labelKey: 'menu.markdown.formatted',
      command: 'markdown.formatted',
      checked: () => state()?.formatted === true,
    },
    {
      labelKey: 'menu.markdown.source',
      command: 'markdown.source',
      checked: () => state()?.formatted === false,
    },
    'separator',
    { labelKey: 'menu.markdown.blockKind', command: 'markdown.blockKind' },
    {
      labelKey: 'menu.markdown.bulletList',
      command: 'markdown.bulletList',
      checked: () => state()?.blockKind === 'bullets',
    },
    { labelKey: 'menu.markdown.code', command: 'markdown.code', checked: () => state()?.code === true },
    'separator',
    {
      labelKey: 'menu.markdown.preview',
      command: 'markdown.preview',
      checked: () => state()?.preview === true,
    },
    'separator',
    { labelKey: 'menu.markdown.theme', heading: true },
    ...MARKDOWN_THEMES.map((theme) => ({
      labelKey: `dialog.markdownEditor.theme.${theme}`,
      command: `markdown.theme.${theme}` as CommandId,
      checked: () => checks.markdownTheme?.() === theme,
    })),
  ];
}

/** Insert > Link… and Table, for a Markdown sheet. */
export function markdownInsertItems(): MenuItemDef[] {
  return [
    { labelKey: 'menu.markdown.link', command: 'markdown.link' },
    { labelKey: 'menu.markdown.table', command: 'markdown.table' },
  ];
}
