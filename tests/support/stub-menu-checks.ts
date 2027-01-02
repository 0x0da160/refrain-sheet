// SPDX-License-Identifier: MIT
import type { MenuChecks } from '../../src/ui/menu-bar/menus';

/**
 * The menu state of a fresh window with nothing toggled: the View menu's
 * defaults (gridlines and the row highlight on, the toolbar shown, 100%
 * zoom, the BIZ UD font) and every other check off. Pass `overrides` for
 * the checks a test turns on.
 */
export function stubMenuChecks(overrides: Partial<MenuChecks> = {}): MenuChecks {
  return {
    wrap: () => false,
    stickyFirstRow: () => false,
    sheetTabsVertical: () => false,
    stickyFirstColumn: () => false,
    freezeAtSelection: () => false,
    sheetFont: () => 'biz-ud',
    bandedRows: () => false,
    gridlines: () => true,
    highlightRow: () => true,
    highlightCol: () => false,
    zeros: () => true,
    invisibles: () => false,
    typeColors: () => false,
    headingRow: () => true,
    alignedRight: () => true,
    rowSpacing: () => 'regular',
    zoom: () => 100,
    toolbar: () => true,
    fullscreen: () => false,
    formatActive: () => false,
    alignActive: () => false,
    driveAvailable: () => false,
    protectedDoc: () => false,
    sheetLocked: () => false,
    headerFilter: () => false,
    ...overrides,
  };
}
