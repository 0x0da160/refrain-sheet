// SPDX-License-Identifier: MIT
/**
 * The Markdown sheet's menu items (see ./menus.ts): View > Markdown (the
 * formatted view or the Markdown text, the display theme and its editor, the
 * line spacing, the width of the text and of its tables), Format > Markdown (the paragraph, code and a table's cells) and Insert >
 * Link… and Table. They run the `markdown.*` commands, which the Markdown
 * toolbar runs too (design system D-52, D-54).
 */
import type { CommandId } from '../../app/commands';
import { BUILT_IN_MARKDOWN_THEMES } from '../../core/markdown/theme';
import type { MenuChecks, MenuItemDef } from './menu-model';

type MarkdownState = ReturnType<NonNullable<MenuChecks['markdown']>>;

/** View > Markdown: how the Markdown sheet is shown. */
export function markdownViewItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  const state = (): MarkdownState => checks.markdown?.() ?? null;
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
    { labelKey: 'menu.markdown.theme', heading: true },
    ...BUILT_IN_MARKDOWN_THEMES.map((theme) => ({
      labelKey: `dialog.markdownEditor.theme.${theme}`,
      command: `markdown.theme.${theme}` as CommandId,
      checked: () => checks.markdownTheme?.() === theme,
    })),
    // These have icons, so they are a group of their own, apart from the themes with a check (D-58).
    'separator',
    { labelKey: 'menu.markdown.lineSpacing', command: 'markdown.lineSpacing' },
    { labelKey: 'menu.markdown.textWidth', command: 'markdown.textWidth' },
    { labelKey: 'menu.markdown.tableView', command: 'markdown.tableView' },
    { labelKey: 'menu.markdown.themeEditor', command: 'markdown.themeEditor' },
  ];
}

/** Format > Markdown: the kind of the paragraph, code, and the rows and columns of a table. */
export function markdownFormatItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  const state = (): MarkdownState => checks.markdown?.() ?? null;
  return [
    { labelKey: 'menu.markdown.blockKind', command: 'markdown.blockKind' },
    // The two with a check are a group of their own (D-58).
    'separator',
    {
      labelKey: 'menu.markdown.bulletList',
      command: 'markdown.bulletList',
      checked: () => state()?.blockKind === 'bullets',
    },
    { labelKey: 'menu.markdown.code', command: 'markdown.code', checked: () => state()?.code === true },
    'separator',
    { labelKey: 'menu.markdown.rowsAndColumns', command: 'markdown.rowsAndColumns' },
  ];
}

/** Insert > Markdown: Link… and Table. */
export function markdownInsertItems(): MenuItemDef[] {
  return [
    { labelKey: 'menu.markdown.link', command: 'markdown.link' },
    { labelKey: 'menu.markdown.table', command: 'markdown.table' },
  ];
}
