// SPDX-License-Identifier: MIT
/**
 * The View menu's submenus (see `viewMenu` in ./menus.ts): each a family of
 * checkable choices or related toggles, kept here so the menu data file
 * stays readable.
 */
import type { CommandId } from '../../app/commands';
import { SHEET_ZOOM_LEVELS } from '../../app/settings';
import {
  isMonospaceSheetFont,
  SHEET_FONTS,
  sheetFontCss,
  sheetFontLabelKey,
  type SheetFontId,
} from '../../app/sheet-font';
import { deviceHasSheetFont, sheetFontName } from '../device-fonts';
import type { MenuChecks, MenuItemDef } from './menus';

/** View > Sticky Rows & Columns: which rows and columns stay put while scrolling. */
export function freezeItems(checks: MenuChecks): MenuItemDef[] {
  return [
    { labelKey: 'menu.view.stickyFirstRow', command: 'view.stickyFirstRow', checked: checks.stickyFirstRow },
    {
      labelKey: 'menu.view.stickyFirstColumn',
      command: 'view.stickyFirstColumn',
      checked: checks.stickyFirstColumn,
    },
    {
      labelKey: 'menu.view.freezeAtSelection',
      command: 'view.freezeAtSelection',
      checked: checks.freezeAtSelection,
    },
  ];
}

/** View > Hide & Group Rows and Columns: leaving the selected ones out and showing them again, and their groups. */
export function hiddenLineItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.hidden.hideRows', command: 'sheet.hideRows' },
    { labelKey: 'menu.hidden.showRows', command: 'sheet.showRows' },
    'separator',
    { labelKey: 'menu.hidden.hideCols', command: 'sheet.hideCols' },
    { labelKey: 'menu.hidden.showCols', command: 'sheet.showCols' },
    'separator',
    { labelKey: 'menu.hidden.showAll', command: 'sheet.showAllHidden' },
    'separator',
    { labelKey: 'menu.groups.groupRows', command: 'sheet.groupRows' },
    { labelKey: 'menu.groups.ungroupRows', command: 'sheet.ungroupRows' },
    'separator',
    { labelKey: 'menu.groups.groupCols', command: 'sheet.groupCols' },
    { labelKey: 'menu.groups.ungroupCols', command: 'sheet.ungroupCols' },
    'separator',
    { labelKey: 'menu.groups.toggle', command: 'sheet.toggleGroup' },
    { labelKey: 'menu.groups.foldAll', command: 'sheet.foldGroups' },
    { labelKey: 'menu.groups.openAll', command: 'sheet.openGroups' },
  ];
}

/** How far apart the rows of a file without formats are. */
const rowSpacingItems = (checks: MenuChecks): MenuItemDef[] =>
  (['narrow', 'regular', 'wide'] as const).map((spacing) => ({
    labelKey: `menu.view.rowSpacing.${spacing}`,
    command: `view.rowSpacing.${spacing}` as const,
    checked: () => checks.rowSpacing() === spacing,
  }));

/** View > Files Opened as CSV: the heading, what is at the right, and how far apart the rows are. */
export const plainFileItems = (checks: MenuChecks): Array<MenuItemDef | 'separator'> => [
  { labelKey: 'menu.view.headingRow', command: 'view.headingRow', checked: checks.headingRow },
  'separator',
  { labelKey: 'menu.view.alignRight', heading: true },
  ...(
    [
      ['numbers', 'alignNumbers'],
      ['dates', 'alignDates'],
      ['headings', 'alignHeadings'],
    ] as const
  ).map(([what, name]) => ({
    labelKey: `menu.view.${name}`,
    command: `view.${name}` as const,
    checked: () => checks.alignedRight(what),
  })),
  'separator',
  { labelKey: 'menu.view.rowSpacing', heading: true },
  ...rowSpacingItems(checks),
];

/** View > Grid Look: bands, lines, the selected row/column tint, and the picture behind the cells. */
export function gridLookItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.view.bandedRows', command: 'view.bandedRows', checked: checks.bandedRows },
    { labelKey: 'menu.view.gridlines', command: 'view.gridlines', checked: checks.gridlines },
    { labelKey: 'menu.view.zeros', command: 'view.zeros', checked: checks.zeros },
    { labelKey: 'menu.view.highlightRow', command: 'view.highlightRow', checked: checks.highlightRow },
    { labelKey: 'menu.view.highlightCol', command: 'view.highlightCol', checked: checks.highlightCol },
    'separator',
    { labelKey: 'menu.view.typeColors', command: 'view.typeColors', checked: checks.typeColors },
    'separator',
    { labelKey: 'menu.view.background', command: 'view.background' },
    { labelKey: 'menu.view.removeBackground', command: 'view.removeBackground' },
  ];
}

/** View > Bars & Panels: whether the toolbar shows, where the sheet tabs are, what both bars hold, and the comments. */
export function barItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.view.toolbar', command: 'view.toolbar', checked: checks.toolbar },
    {
      labelKey: 'menu.view.sheetTabsVertical',
      command: 'view.sheetTabsVertical',
      checked: checks.sheetTabsVertical,
    },
    // The toggles have a check, so they are a group of their own (D-58).
    'separator',
    { labelKey: 'menu.view.customizeToolbar', command: 'view.customizeToolbar' },
    { labelKey: 'menu.view.customizeStatusBar', command: 'view.customizeStatusBar' },
    'separator',
    { labelKey: 'menu.view.commentsPanel', command: 'view.commentsPanel' },
  ];
}

/**
 * The spreadsheet-zoom presets plus Reset Zoom (View > Spreadsheet Zoom).
 * This is application-level zoom for the spreadsheet area only — browser
 * zoom and its keyboard shortcuts are never touched or intercepted.
 */
export function zoomItems(checks: MenuChecks): MenuItemDef[] {
  const levels: Array<{ level: (typeof SHEET_ZOOM_LEVELS)[number]; command: CommandId }> =
    SHEET_ZOOM_LEVELS.map((level) => ({ level, command: `view.zoom.${level}` as CommandId }));
  return [
    // Zoom In/Out step through the presets; their shortcuts (and Ctrl/Cmd +
    // mouse wheel) drive the same shared commands, so the menu remains a
    // complete alternative. Browser zoom keys are never intercepted.
    { labelKey: 'menu.view.zoomIn', command: 'view.zoom.in', shortcut: 'Ctrl+Shift+.' },
    { labelKey: 'menu.view.zoomOut', command: 'view.zoom.out', shortcut: 'Ctrl+Shift+,' },
    ...levels.map(({ level, command }) => ({
      labelKey: `${level}%`,
      command,
      checked: () => checks.zoom() === level,
    })),
    { labelKey: 'menu.view.zoomReset', command: 'view.zoom.reset' as CommandId, shortcut: 'Ctrl+Shift+0' },
  ];
}

/**
 * The spreadsheet fonts as checkable menu items, grouped by whether they line
 * characters up in columns, each in its own letters (View > Spreadsheet
 * Font). Only those this device has, and the one in use.
 */
export function sheetFontItems(checks: MenuChecks): MenuItemDef[] {
  const font2command: Record<SheetFontId, CommandId> = {
    'biz-ud': 'view.sheetFont.bizUd',
    ms: 'view.sheetFont.ms',
    mono: 'view.sheetFont.mono',
    'biz-udp': 'view.sheetFont.bizUdp',
    'ms-p': 'view.sheetFont.msP',
    'ms-ui': 'view.sheetFont.msUi',
    'meiryo-ui': 'view.sheetFont.meiryoUi',
    'yu-gothic-ui': 'view.sheetFont.yuGothicUi',
    hiragino: 'view.sheetFont.hiragino',
    'noto-sans-jp': 'view.sheetFont.notoSansJp',
    system: 'view.sheetFont.system',
  };
  const item = (id: SheetFontId): MenuItemDef => ({
    // In use without the device having it: the name says that another font shows.
    labelKey: () => (deviceHasSheetFont(id) ? sheetFontLabelKey(id) : sheetFontName(id)),
    command: font2command[id],
    checked: () => checks.sheetFont() === id,
    offered: () => checks.sheetFont() === id || deviceHasSheetFont(id),
    labelFont: sheetFontCss(id),
  });
  // Grouped so it is clear which fonts line characters up in columns.
  return [
    { labelKey: 'font.group.monospace', heading: true },
    ...SHEET_FONTS.filter(isMonospaceSheetFont).map(item),
    { labelKey: 'font.group.proportional', heading: true },
    ...SHEET_FONTS.filter((id) => !isMonospaceSheetFont(id)).map(item),
  ];
}
