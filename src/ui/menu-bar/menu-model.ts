// SPDX-License-Identifier: MIT
/**
 * The data model of the application menus: one menu item, one menu, and the
 * checked states the menus read from the app. `menus.ts` declares every menu
 * with these types and re-exports them, so importers are unchanged. They live
 * here only to keep `menus.ts` within the layout line budget. Type-only: this
 * module has no runtime code.
 */
import type { IconNode } from 'lucide';
import type { CommandId } from '../../app/commands';
import type { TextLook } from '../../app/commands/format';
import type { MarkdownBlockKind } from '../../core/markdown/block-kinds';
import type { SheetFontId } from '../../app/sheet-font';
import type { LongText } from '../../app/ports/format-port';
import type { RightAligned, RowSpacing } from '../../app/table-view';

export interface MenuItemDef {
  /**
   * Usually a fixed i18n key. Some items' wording depends on live state
   * (e.g. "Protect Book" flips to "Unprotect Book" once protected) rather
   * than just their checkmark — those pass a getter instead, evaluated fresh
   * on every render exactly like `checked` below (this whole tree is built
   * once, in the constructor, not rebuilt per render).
   */
  labelKey: string | (() => string);
  /** Omitted for a non-interactive group heading (see `heading`). */
  command?: CommandId;
  /** Written the Windows/Linux way; a getter when it depends on a setting. */
  shortcut?: string | (() => string | undefined);
  checked?: () => boolean;
  /** Whether it is listed now; a font this device lacks is not. Listed when absent. */
  offered?: () => boolean;
  /** The CSS font its label is in: a font's own name. The menu's font when absent. */
  labelFont?: string;
  /** Render as a non-interactive group heading instead of a command item. */
  heading?: boolean;
  /**
   * A decorative leading icon (see `ICON_BY_COMMAND` for plain command
   * items — this is only needed to give a *submenu-parent* entry an icon,
   * since those have no `command` to key off of).
   */
  icon?: IconNode;
  /**
   * Nested items. An entry with a submenu opens a second list beside itself
   * instead of running a command, keeping a long menu (View) short enough to
   * fit any viewport. The nested items are ordinary definitions dispatching
   * the same shared commands — nothing is duplicated.
   */
  submenu?: Array<MenuItemDef | 'separator'>;
}

export interface MenuDef {
  labelKey: string;
  items: Array<MenuItemDef | 'separator'>;
}

export interface MenuChecks {
  wrap: () => boolean;
  stickyFirstRow: () => boolean;
  stickyFirstColumn: () => boolean;
  /** Whether the active tab is frozen at a selected cell. */
  freezeAtSelection: () => boolean;
  /** The font the active worksheet shows; null when a text worksheet shows the interface font. */
  sheetFont: () => SheetFontId | null;
  /** Whether the active worksheet is a Markdown/JSON/YAML/text sheet (its source shows instead of the grid). */
  textSheet?: () => boolean;
  /** The active tab's spreadsheet zoom percent (app default when no tab). */
  zoom: () => number;
  /** Whether the toolbar is shown (View menu). */
  toolbar: () => boolean;
  /** Whether sheet tabs are listed down the left side (View menu). */
  sheetTabsVertical: () => boolean;
  /** Whether the row that names the columns of a CSV looks like a heading (View > Grid Look). */
  headingRow: () => boolean;
  /** Whether numbers, dates or column names stand at the right in a file without formats. */
  alignedRight: (what: RightAligned) => boolean;
  /** How far apart the rows of a CSV are (View > Grid Look). */
  rowSpacing: () => RowSpacing;
  /** Whether every other grid row is tinted (View > Banded Rows). */
  bandedRows: () => boolean;
  /** Whether lines are drawn between data cells (View > Gridlines). */
  gridlines: () => boolean;
  /** Whether cells with a 0 show it (View > Zeros). */
  zeros: () => boolean;
  /** Whether the selected cell's row is tinted. */
  highlightRow: () => boolean;
  /** Whether the selected cell's column is tinted. */
  highlightCol: () => boolean;
  /** Whether the invisible characters of a text are marked (View > Show Invisible Characters). */
  invisibles: () => boolean;
  /** Whether cells have the color of their type (View > Color by Type). */
  typeColors: () => boolean;
  /** Whether the app is shown full screen (View > Full Screen). */
  fullscreen: () => boolean;
  /** Whether a look of the text (bold, struck through) is "on" for the whole current selection. */
  formatActive: (key: TextLook) => boolean;
  /** Whether the whole current selection sits at `align`. */
  alignActive: (align: 'left' | 'center' | 'right') => boolean;
  /** Whether the whole current selection sits at `align` up and down. */
  /** Whether text too long for its cell does this in the whole selection. */
  longTextActive?: (choice: LongText) => boolean;
  verticalAlignActive?: (align: 'top' | 'middle' | 'bottom') => boolean;
  /**
   * The active Markdown sheet's view and caret (View > Markdown's and Format
   * > Markdown's check marks), or null when no Markdown sheet is active.
   */
  markdown?: () => {
    formatted: boolean;
    blockKind: MarkdownBlockKind | null;
    code: boolean;
  } | null;
  /** The id of the Markdown display theme (View > Markdown > Display Theme): a built-in one or the user's own. */
  markdownTheme?: () => string;
  /**
   * The active JSON or YAML sheet's settings (Format > JSON and YAML's check
   * marks), or null when neither is active.
   */
  source?: () => { autoFormat: boolean } | null;
  /** Whether the active Markdown, JSON or YAML sheet's preview is open (View > Preview). */
  preview?: () => boolean;
  /** Whether the active tab is read-only protected (see `Tab.readOnly`). */
  protectedDoc: () => boolean;
  /** Whether the active worksheet is locked (see `Worksheet.locked`). */
  sheetLocked: () => boolean;
  /** Whether the active sheet has a filter range (its header filter buttons are shown). */
  headerFilter: () => boolean;
  /**
   * Whether Google Drive sync exists in this build. False for the offline
   * build, which omits the whole Drive submenu rather than showing it disabled
   * — there is nothing the user could do to enable it there.
   */
  driveAvailable: () => boolean;
}
