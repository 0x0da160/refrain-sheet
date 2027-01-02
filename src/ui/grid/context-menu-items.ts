// SPDX-License-Identifier: MIT
// What the grid's right-click menus offer: the command entries for a cell,
// a column header and a row header, and the quick-format toolbar above
// them. The grid opens the menu (see Grid).
import { hasHeadingButtons } from '../../app/state/heading-row';
import {
  ArrowDownToLine,
  BrushCleaning,
  ClipboardCopy,
  ClipboardList,
  ClipboardPaste,
  Group,
  Link2,
  ListFilter,
  Table,
  TextWrap,
  type IconNode,
} from 'lucide';
import type { Tab } from '../../app/state';
import type { CommandId, Commands } from '../../app/commands';
import { hasButtonsBefore } from '../../app/commands/groups';
import { t } from '../../app/i18n';
import { CHECKABLE_ICONS, ICON_BY_COMMAND } from '../command-icons';
import { isCommandAvailable } from '../../app/edition';
import { pruneItems } from '../menu-bar/prune';
import {
  linkItems,
  cleanUpValueItems,
  copyAsItems,
  longTextItems,
  type MenuItemDef,
} from '../menu-bar/menus';
import type { ContextMenuEntry, ContextMenuToolbarItem } from '../context-menu';

interface ContextMenuCommandDef {
  command: CommandId;
  labelKey: string;
  shortcut?: string;
  /** Renders a checkable item whose state this returns for the active tab. */
  checked?: (commands: Commands, tab: Tab) => boolean;
}

interface ContextMenuGroupDef {
  labelKey: string;
  icon: IconNode;
  submenu: ContextMenuDef[];
}

type ContextMenuDef = ContextMenuCommandDef | ContextMenuGroupDef | 'separator';

/** Menu-bar items (plain labels, no live checks) as right-click entries, so both menus share one list. */
function fromMenuItems(items: ReadonlyArray<MenuItemDef | 'separator'>): ContextMenuDef[] {
  return items.map((item): ContextMenuDef => {
    if (item === 'separator') {
      return item;
    }
    const labelKey = typeof item.labelKey === 'string' ? item.labelKey : item.labelKey();
    if (item.submenu) {
      return { labelKey, icon: item.icon ?? ClipboardCopy, submenu: fromMenuItems(item.submenu) };
    }
    return { command: item.command!, labelKey };
  });
}

/** Paste Special, the same submenu as Edit's, in the cell and header menus. */
const PASTE_SPECIAL: ContextMenuDef = {
  labelKey: 'menu.edit.pasteSpecial',
  icon: ClipboardPaste,
  submenu: [
    { command: 'edit.pasteValues', labelKey: 'menu.edit.pasteValues' },
    { command: 'edit.pasteFormats', labelKey: 'menu.edit.pasteFormats' },
  ],
};

/** What text too long for its cell does, for the selected cells, whole columns or whole rows. */
const LONG_TEXT: ContextMenuDef = {
  labelKey: 'menu.format.longText',
  icon: TextWrap,
  submenu: (['cut', 'ellipsis', 'wrap'] as const).map((long, index) => ({
    command: longTextItems()[index].command!,
    labelKey: longTextItems()[index].labelKey as string,
    checked: (commands, tab) => commands.isLongTextActive(tab, long),
  })),
};

/**
 * A cell's right-click menu, grouped the way the menu bar is (#396):
 * the clipboard actions first, with Copy As and Paste Special as the same
 * submenus as Edit's; then inserting and moving cells; then Rows & Columns
 * and Filter & Sort under the Sheet menu's group labels; then comments,
 * links and reverting. Each group is a submenu when it has more than a couple of
 * members, so the menu stays short enough to scan.
 */
const CONTEXT_MENU_ITEMS: ContextMenuDef[] = [
  { command: 'edit.cut', labelKey: 'menu.edit.cut', shortcut: 'Ctrl+X' },
  { command: 'edit.copy', labelKey: 'menu.edit.copy', shortcut: 'Ctrl+C' },
  { labelKey: 'menu.edit.copyAs', icon: ClipboardCopy, submenu: fromMenuItems(copyAsItems()) },
  { command: 'edit.paste', labelKey: 'menu.edit.paste', shortcut: 'Ctrl+V' },
  PASTE_SPECIAL,
  { command: 'edit.selectAll', labelKey: 'menu.edit.selectAll', shortcut: 'Ctrl+A' },
  'separator',
  {
    labelKey: 'menu.edit.insertCopied',
    icon: ClipboardList,
    submenu: [
      { command: 'edit.insertCopiedCells', labelKey: 'menu.edit.insertCopiedCells' },
      { command: 'edit.insertCopiedRows', labelKey: 'menu.edit.insertCopiedRows' },
      { command: 'edit.insertCopiedCols', labelKey: 'menu.edit.insertCopiedCols' },
    ],
  },
  {
    labelKey: 'menu.edit.fill',
    icon: ArrowDownToLine,
    submenu: [
      { command: 'edit.fillDown', labelKey: 'menu.edit.fillDown', shortcut: 'Ctrl+D' },
      { command: 'edit.flashFill', labelKey: 'menu.edit.flashFill', shortcut: 'Ctrl+E' },
    ],
  },
  { command: 'edit.moveRange', labelKey: 'menu.edit.moveRange' },
  'separator',
  {
    labelKey: 'menu.sheet.rowsAndColumns',
    icon: Table,
    submenu: [
      { command: 'sheet.insertRowAbove', labelKey: 'menu.sheet.insertRowAbove' },
      { command: 'sheet.insertRowBelow', labelKey: 'menu.sheet.insertRowBelow' },
      { command: 'sheet.deleteRows', labelKey: 'menu.sheet.deleteRows' },
      'separator',
      { command: 'sheet.insertColLeft', labelKey: 'menu.sheet.insertColLeft' },
      { command: 'sheet.insertColRight', labelKey: 'menu.sheet.insertColRight' },
      { command: 'sheet.deleteCols', labelKey: 'menu.sheet.deleteCols' },
      'separator',
      { command: 'sheet.autoFitCols', labelKey: 'menu.sheet.autoFitCols' },
      'separator',
      { command: 'sheet.hideRows', labelKey: 'menu.hidden.hideRows' },
      { command: 'sheet.hideCols', labelKey: 'menu.hidden.hideCols' },
      { command: 'sheet.showRows', labelKey: 'menu.hidden.showRows' },
      { command: 'sheet.showCols', labelKey: 'menu.hidden.showCols' },
    ],
  },
  {
    labelKey: 'menu.sheet.filterSort',
    icon: ListFilter,
    submenu: [
      {
        command: 'sheet.headerFilter',
        labelKey: 'menu.sheet.headerFilter',
        checked: (_, tab) => hasHeadingButtons(tab),
      },
      { command: 'sheet.filterByCell', labelKey: 'menu.sheet.filterByCell' },
      { command: 'sheet.filterExcludeCell', labelKey: 'menu.sheet.filterExcludeCell' },
      { command: 'sheet.filter', labelKey: 'menu.sheet.filter' },
      { command: 'sheet.filterReapply', labelKey: 'menu.sheet.filterReapply' },
      { command: 'sheet.filterClear', labelKey: 'menu.sheet.filterClear' },
      'separator',
      { command: 'sheet.sort', labelKey: 'menu.sheet.sort' },
      { command: 'sheet.sortClear', labelKey: 'menu.sheet.sortClear' },
    ],
  },
  LONG_TEXT,
  'separator',
  { command: 'data.comment', labelKey: 'menu.data.comment' },
  { labelKey: 'menu.insert.link', icon: Link2, submenu: fromMenuItems(linkItems()) },
  { command: 'edit.revertCell', labelKey: 'menu.edit.revertCell' },
];

/** Cut, Copy and Paste for whole columns or rows, and inserting copied ones (`copied`) between them. */
function headerClipboard(copied: CommandId, copiedKey: string): ContextMenuDef[] {
  return [
    { command: 'edit.cut', labelKey: 'menu.edit.cut', shortcut: 'Ctrl+X' },
    { command: 'edit.copy', labelKey: 'menu.edit.copy', shortcut: 'Ctrl+C' },
    { command: 'edit.paste', labelKey: 'menu.edit.paste', shortcut: 'Ctrl+V' },
    PASTE_SPECIAL,
    { command: copied, labelKey: copiedKey },
  ];
}

/** The groups of the rows, or columns, in the menu of a header. */
const groupMenu = (axis: 'row' | 'col'): ContextMenuDef => ({
  labelKey: 'menu.groups',
  icon: Group,
  submenu: [
    axis === 'row'
      ? { command: 'sheet.groupRows', labelKey: 'menu.groups.groupRows' }
      : { command: 'sheet.groupCols', labelKey: 'menu.groups.groupCols' },
    axis === 'row'
      ? { command: 'sheet.ungroupRows', labelKey: 'menu.groups.ungroupRows' }
      : { command: 'sheet.ungroupCols', labelKey: 'menu.groups.ungroupCols' },
    'separator',
    { command: 'sheet.toggleGroup', labelKey: 'menu.groups.toggle' },
    { command: 'sheet.foldGroups', labelKey: 'menu.groups.foldAll' },
    { command: 'sheet.openGroups', labelKey: 'menu.groups.openAll' },
    'separator',
    {
      command: axis === 'row' ? 'sheet.groupButtonsAbove' : 'sheet.groupButtonsLeft',
      labelKey: axis === 'row' ? 'menu.groups.buttonsAbove' : 'menu.groups.buttonsLeft',
      checked: (_, tab) => hasButtonsBefore(tab, axis),
    },
  ],
});

/**
 * A column header's right-click menu: what is done to whole columns comes
 * first (insert, delete, fit the width, sort and filter by them, clean up
 * their values), then the clipboard. The cell menu keeps the first two
 * groups in its Rows & Columns and Filter & Sort submenus. Clean Up Values
 * holds the value tools of Data > Clean Up Values, which change a CSV
 * file's cells without turning it into a spreadsheet, where inserting and
 * deleting columns would.
 */
const COLUMN_HEADER_ITEMS: ContextMenuDef[] = [
  { command: 'sheet.insertColLeft', labelKey: 'menu.sheet.insertColLeft' },
  { command: 'sheet.insertColRight', labelKey: 'menu.sheet.insertColRight' },
  { command: 'sheet.deleteCols', labelKey: 'menu.sheet.deleteCols' },
  { command: 'sheet.autoFitCols', labelKey: 'menu.sheet.autoFitCols' },
  { command: 'sheet.hideCols', labelKey: 'menu.hidden.hideCols' },
  { command: 'sheet.showCols', labelKey: 'menu.hidden.showCols' },
  groupMenu('col'),
  LONG_TEXT,
  'separator',
  { command: 'sheet.sort', labelKey: 'menu.sheet.sort' },
  { command: 'sheet.filter', labelKey: 'menu.sheet.filter' },
  {
    command: 'sheet.headerFilter',
    labelKey: 'menu.sheet.headerFilter',
    checked: (_, tab) => hasHeadingButtons(tab),
  },
  'separator',
  { labelKey: 'menu.data.cleanUp', icon: BrushCleaning, submenu: fromMenuItems(cleanUpValueItems()) },
  'separator',
  ...headerClipboard('edit.insertCopiedCols', 'menu.edit.insertCopiedCols'),
];

/** A row header's right-click menu: whole-row work first (insert, delete, height), then the clipboard. */
const ROW_HEADER_ITEMS: ContextMenuDef[] = [
  { command: 'sheet.insertRowAbove', labelKey: 'menu.sheet.insertRowAbove' },
  { command: 'sheet.insertRowBelow', labelKey: 'menu.sheet.insertRowBelow' },
  { command: 'sheet.deleteRows', labelKey: 'menu.sheet.deleteRows' },
  { command: 'format.rowHeight', labelKey: 'menu.format.rowHeight' },
  { command: 'sheet.hideRows', labelKey: 'menu.hidden.hideRows' },
  { command: 'sheet.showRows', labelKey: 'menu.hidden.showRows' },
  groupMenu('row'),
  LONG_TEXT,
  'separator',
  ...headerClipboard('edit.insertCopiedRows', 'menu.edit.insertCopiedRows'),
];

/** Where the right-click landed: a cell, a column header or a row header. */
export type ContextMenuTarget = 'cell' | 'column' | 'row';

const ITEMS_BY_TARGET: Record<ContextMenuTarget, ContextMenuDef[]> = {
  cell: CONTEXT_MENU_ITEMS,
  column: COLUMN_HEADER_ITEMS,
  row: ROW_HEADER_ITEMS,
};

/**
 * Quick-access formatting toolbar shown above the right-click context menu
 * (#240): Bold/Italic/Underline plus the color and Borders dialogs, reusing
 * the same `format.*` commands the menu bar's Format menu already dispatches.
 * Buttons are disabled (never hidden) exactly when their command is, matching
 * the app's existing convention for RSF-only commands on a plain CSV tab.
 */
/** Entries the grid adds at the end of a submenu, by the submenu's label key (not commands, such as Fill by Dragging). */
export type ContextMenuExtras = Partial<Record<string, ContextMenuEntry[]>>;

/** One menu definition as a live context-menu entry, enabled per the command's current state. */
function buildContextEntry(
  commands: Commands,
  tab: Tab,
  item: ContextMenuDef,
  extras: ContextMenuExtras,
): ContextMenuEntry {
  if (item === 'separator') {
    return 'separator';
  }
  if ('submenu' in item) {
    return {
      label: t(item.labelKey),
      icon: item.icon,
      submenu: [
        ...item.submenu.map((sub) => buildContextEntry(commands, tab, sub, extras)),
        ...(extras[item.labelKey] ?? []),
      ],
    };
  }
  return {
    label: t(item.labelKey),
    icon: ICON_BY_COMMAND[item.command],
    shortcut: item.shortcut,
    checked: item.checked?.(commands, tab),
    disabled: !commands.isEnabled(item.command),
    onSelect: () => void commands.run(item.command),
  };
}

/** The right-click menu's entries for `target`, for the current command state. */
export function contextMenuEntries(
  commands: Commands,
  tab: Tab,
  target: ContextMenuTarget = 'cell',
  extras: ContextMenuExtras = {},
): ContextMenuEntry[] {
  return pruneItems(ITEMS_BY_TARGET[target], isCommandAvailable).map((item) =>
    buildContextEntry(commands, tab, item, extras),
  );
}

/** The quick-format toolbar above the right-click menu; none in an edition without formatting. */
export function formatToolbarItems(commands: Commands, tab: Tab): ContextMenuToolbarItem[] {
  if (!isCommandAvailable('format.bold')) {
    return [];
  }
  const item = (command: CommandId, labelKey: string): ContextMenuToolbarItem => ({
    icon: (ICON_BY_COMMAND[command] ?? CHECKABLE_ICONS[command])!,
    label: t(labelKey),
    disabled: !commands.isEnabled(command),
    disabledReason: commands.disabledReason(command),
    onSelect: () => void commands.run(command),
  });
  const toggle = (
    command: CommandId,
    labelKey: string,
    key: 'bold' | 'italic' | 'underline',
  ): ContextMenuToolbarItem => ({ ...item(command, labelKey), checked: commands.isFormatActive(tab, key) });
  return [
    toggle('format.bold', 'menu.format.bold', 'bold'),
    toggle('format.italic', 'menu.format.italic', 'italic'),
    toggle('format.underline', 'menu.format.underline', 'underline'),
    item('format.textColor', 'menu.format.textColor'),
    item('format.backgroundColor', 'menu.format.backgroundColor'),
    item('format.borders', 'menu.format.borders'),
  ];
}
