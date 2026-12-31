// SPDX-License-Identifier: MIT
/**
 * The application menus as data: every top-level menu, its items and
 * submenus, their commands, shortcut labels, and checked states. `MenuBar`
 * (./index.ts) renders them; the command catalog decides what each runs.
 *
 * The menus follow design system D-54: eight menus, each about one kind of
 * thing the commands act on (the whole file, the selection's content, how
 * it looks now, what is added, formatting, data, sheets, help), at most 12
 * items each (separators and headings not counted) and at most one level of
 * submenus. Within a group between separators, either every plain item has
 * an icon or none does, and a group with check marks has none (D-58).
 * `tests/ui/menu-bar/menus.test.ts` holds them to it.
 */
import {
  AlignCenter,
  ArrowDownToLine,
  ArrowLeftRight,
  Braces,
  BrushCleaning,
  ClipboardCopy,
  ClipboardPaste,
  Cloud,
  EyeOff,
  FileCog,
  FileDown,
  FilePenLine,
  FilePlus2,
  FileStack,
  FileText,
  Folder,
  Grid3x3,
  Hash,
  History,
  Link2,
  Pin,
  Search,
  Shapes,
  ShieldCheck,
  SwatchBook,
  TextAlignJustify,
  Rows3,
  TextSelect,
  Type as TypeIcon,
  ZoomIn,
  Type,
} from 'lucide';
import { closeFileShortcut } from '../../app/app-window';
import type { CommandId } from '../../app/commands';
import { isCommandAvailable, isMinimalEdition } from '../../app/edition';
import { pruneItems } from './prune';
import { getShiftPasteMode, type ShiftPasteMode } from '../../app/settings';
import { displayShortcut, isMacPlatform } from '../../app/shortcuts';
import type { MenuChecks, MenuDef, MenuItemDef } from './menu-model';
import { markdownFormatItems, markdownInsertItems, markdownViewItems } from './markdown-items';
import { sourceFormatItems } from './source-items';
import {
  barItems,
  freezeItems,
  gridLookItems,
  hiddenLineItems,
  sheetFontItems,
  zoomItems,
} from './view-items';

/** Menu shortcut labels name Cmd instead of Ctrl on macOS. */
const IS_MAC = isMacPlatform();

export function shortcutLabel(shortcut: MenuItemDef['shortcut']): string {
  const keys = typeof shortcut === 'function' ? shortcut() : shortcut;
  return keys ? displayShortcut(keys, IS_MAC) : '';
}

/** Ctrl+Shift+V labels whichever Paste Special command the setting gives it. */
const shiftPasteShortcut = (mode: ShiftPasteMode) => (): string | undefined =>
  getShiftPasteMode() === mode ? 'Ctrl+Shift+V' : undefined;

export type { MenuChecks, MenuDef, MenuItemDef } from './menu-model';

/**
 * The Google Drive section of the File menu, present only in a build that has
 * Drive sync. Every entry is user-initiated; opening the menu contacts nothing.
 */
function driveMenuItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  if (!checks.driveAvailable()) return [];
  return [
    'separator',
    {
      labelKey: 'menu.file.drive',
      icon: Cloud,
      submenu: [
        { labelKey: 'menu.file.drive.open', command: 'drive.open' },
        { labelKey: 'menu.file.drive.save', command: 'drive.save' },
        { labelKey: 'menu.file.drive.saveAs', command: 'drive.saveAs' },
        'separator',
        { labelKey: 'menu.file.drive.signOut', command: 'drive.signOut' },
      ],
    },
  ];
}

/** The menus, without any command this edition leaves out (and any menu left empty). */
export function defaultMenus(checks: MenuChecks): MenuDef[] {
  return allMenus(checks)
    .map((menu) => ({ ...menu, items: pruneItems(menu.items, isCommandAvailable) }))
    .filter((menu) => menu.items.length > 0);
}

function allMenus(checks: MenuChecks): MenuDef[] {
  return [
    fileMenu(checks),
    editMenu(),
    viewMenu(checks),
    insertMenu(),
    formatMenu(checks),
    dataMenu(checks),
    sheetMenu(checks),
    helpMenu(),
  ];
}

/** File: the whole file — new, open, save, export, print, and this file's own settings. */
function fileMenu(checks: MenuChecks): MenuDef {
  return {
    labelKey: 'menu.file',
    items: [
      { labelKey: 'menu.file.new', command: 'file.new' },
      { labelKey: 'menu.file.newCsv', command: 'file.newCsv' },
      // The CSV-only edition has no other new file, so its New TSV needs no submenu.
      ...(isMinimalEdition() ? [{ labelKey: 'menu.file.newTsv', command: 'file.newTsv' } as const] : []),
      {
        labelKey: 'menu.file.newOther',
        icon: FileText,
        submenu: [
          ...(isMinimalEdition()
            ? []
            : [{ labelKey: 'menu.file.newOther.tsv', command: 'file.newTsv' } as const]),
          { labelKey: 'menu.file.newJsonl', command: 'file.newJsonl' },
          { labelKey: 'menu.file.newMarkdown', command: 'file.newMarkdown' },
          { labelKey: 'menu.file.newJson', command: 'file.newJson' },
          { labelKey: 'menu.file.newYaml', command: 'file.newYaml' },
          { labelKey: 'menu.file.newText', command: 'file.newText' },
          'separator',
          // Not a blank file, but a new one all the same: files that are only read, as one table.
          { labelKey: 'menu.file.joinCsv', command: 'file.joinCsv' },
        ],
      },
      { labelKey: 'menu.file.open', command: 'file.open', shortcut: 'Ctrl+O' },
      { labelKey: 'menu.file.openRecent', command: 'file.openRecent' },
      'separator',
      { labelKey: 'menu.file.save', command: 'file.save', shortcut: 'Ctrl+S' },
      { labelKey: 'menu.file.export', icon: FileDown, submenu: exportItems() },
      'separator',
      { labelKey: 'menu.file.document', icon: FileCog, submenu: documentItems(checks) },
      { labelKey: 'menu.file.print', command: 'file.print' },
      ...driveMenuItems(checks),
      'separator',
      { labelKey: 'menu.file.settings', command: 'app.settings' },
      'separator',
      { labelKey: 'menu.file.closeTab', command: 'file.closeTab', shortcut: closeFileShortcut },
    ],
  };
}

/** Edit: the content of the selection — undo, the clipboard, filling, finding. */
function editMenu(): MenuDef {
  return {
    labelKey: 'menu.edit',
    items: [
      { labelKey: 'menu.edit.undo', command: 'edit.undo', shortcut: 'Ctrl+Z' },
      { labelKey: 'menu.edit.redo', command: 'edit.redo', shortcut: 'Ctrl+Y' },
      'separator',
      { labelKey: 'menu.edit.cut', command: 'edit.cut', shortcut: 'Ctrl+X' },
      { labelKey: 'menu.edit.copy', command: 'edit.copy', shortcut: 'Ctrl+C' },
      // Copy Image and the text-table formats are alternate copy formats,
      // not the everyday Copy, so they have their own submenu.
      {
        labelKey: 'menu.edit.copyAs',
        icon: ClipboardCopy,
        // The last one is a Markdown document's, which has no cells to right-click.
        submenu: [
          ...copyAsItems(),
          'separator',
          { labelKey: 'menu.markdown.copyAs', command: 'markdown.copyAs' },
        ],
      },
      { labelKey: 'menu.edit.paste', command: 'edit.paste', shortcut: 'Ctrl+V' },
      { labelKey: 'menu.edit.pasteSpecial', icon: ClipboardPaste, submenu: pasteSpecialItems() },
      // The CSV-only edition has no text sheets, so its Select All Cells needs no submenu.
      ...(isMinimalEdition()
        ? [SELECT_ALL]
        : [{ labelKey: 'menu.edit.select', icon: TextSelect, submenu: selectItems() }]),
      'separator',
      {
        labelKey: 'menu.edit.fillAndMove',
        icon: ArrowDownToLine,
        submenu: [
          { labelKey: 'menu.edit.fillDown', command: 'edit.fillDown', shortcut: 'Ctrl+D' },
          { labelKey: 'menu.edit.flashFill', command: 'edit.flashFill', shortcut: 'Ctrl+E' },
          'separator',
          { labelKey: 'menu.edit.insertDate', command: 'edit.insertDate', shortcut: 'Ctrl+;' },
          { labelKey: 'menu.edit.insertTime', command: 'edit.insertTime', shortcut: 'Ctrl+Shift+;' },
          'separator',
          // Move Selected Cells is the keyboard-accessible equivalent of dragging
          // the selection border; RSF-only (the command explains the required
          // conversion on a CSV tab). No shortcut by design — it opens a
          // target-entry dialog rather than acting in place.
          { labelKey: 'menu.edit.moveRange', command: 'edit.moveRange' },
        ],
      },
      { labelKey: 'menu.lines', icon: TextAlignJustify, submenu: lineItems() },
      { labelKey: 'menu.edit.findReplace', icon: Search, submenu: findItems() },
      { labelKey: 'menu.edit.revert', icon: History, submenu: revertItems() },
    ],
  };
}

/** View: how the document looks now — zoom, font, the grid, sticky rows, the bars and panels. */
function viewMenu(checks: MenuChecks): MenuDef {
  return {
    labelKey: 'menu.view',
    items: [
      // Each family of choices is a submenu, so the View menu has one line
      // per family. They run the same commands as the shortcuts and
      // Ctrl/Cmd + wheel.
      { labelKey: 'menu.view.zoom', icon: ZoomIn, submenu: zoomItems(checks) },
      { labelKey: 'menu.view.sheetFont', icon: TypeIcon, submenu: sheetFontItems(checks) },
      { labelKey: 'menu.view.gridLook', icon: Grid3x3, submenu: gridLookItems(checks) },
      { labelKey: 'menu.view.freeze', icon: Pin, submenu: freezeItems(checks) },
      { labelKey: 'menu.view.hiddenLines', icon: EyeOff, submenu: hiddenLineItems() },
      'separator',
      {
        // On a Markdown/JSON/YAML/text worksheet it wraps the editor's long lines.
        labelKey: () => (checks.textSheet?.() ? 'menu.view.wrapLines' : 'menu.view.wrap'),
        command: 'view.wrap',
        shortcut: 'Alt+Z',
        checked: checks.wrap,
      },
      { labelKey: 'menu.view.invisibles', command: 'view.invisibles', checked: checks.invisibles },
      'separator',
      { labelKey: 'menu.markdown', submenu: markdownViewItems(checks) },
      { labelKey: 'menu.view.preview', command: 'view.preview', checked: () => checks.preview?.() ?? false },
      'separator',
      { labelKey: 'menu.view.bars', submenu: barItems(checks) },
      { labelKey: 'menu.view.commentsPanel', command: 'view.commentsPanel' },
      // Menu only: F11 stays the browser's own full screen, which a page
      // cannot reliably take over in every browser.
      { labelKey: 'menu.view.fullscreen', command: 'view.fullscreen', checked: checks.fullscreen },
    ],
  };
}

/** Insert > Cell or Object Link, and the same in a cell's right-click menu. */
export function linkItems(): MenuItemDef[] {
  return [
    { labelKey: 'menu.insert.setLink', command: 'insert.link' },
    { labelKey: 'menu.insert.openLink', command: 'insert.openLink' },
    { labelKey: 'menu.insert.removeLink', command: 'insert.removeLink' },
  ];
}

/** Insert: what is added to the sheet — rows and columns, tables, shapes, pictures, charts, comments, links, names. */
function insertMenu(): MenuDef {
  return {
    labelKey: 'menu.insert',
    items: [
      { labelKey: 'menu.sheet.rowsAndColumns', icon: Rows3, submenu: rowsAndColumnsItems() },
      { labelKey: 'menu.insert.table', command: 'insert.table' },
      'separator',
      // Shapes, pictures and charts go on a spreadsheet sheet of an RSF
      // file, at the selected cell. Arranging, deleting and saving them as
      // pictures is on their right-click menu (D-54).
      {
        labelKey: 'menu.insert.shape',
        icon: Shapes,
        submenu: [
          { labelKey: 'menu.insert.rectangle', command: 'insert.rectangle' },
          { labelKey: 'menu.insert.roundedRectangle', command: 'insert.roundedRectangle' },
          { labelKey: 'menu.insert.ellipse', command: 'insert.ellipse' },
          { labelKey: 'menu.insert.blockArrow', command: 'insert.blockArrow' },
          { labelKey: 'menu.insert.balloon', command: 'insert.balloon' },
          { labelKey: 'menu.insert.line', command: 'insert.line' },
          { labelKey: 'menu.insert.arrow', command: 'insert.arrow' },
        ],
      },
      { labelKey: 'menu.insert.textBox', command: 'insert.textBox' },
      { labelKey: 'menu.insert.image', command: 'insert.image' },
      { labelKey: 'menu.insert.chart', command: 'insert.chart' },
      { labelKey: 'menu.insert.sparklines', command: 'insert.sparklines' },
      { labelKey: 'menu.insert.objectList', command: 'insert.objectList' },
      'separator',
      { labelKey: 'menu.data.comment', command: 'data.comment' },
      { labelKey: 'menu.insert.cellLink', icon: Link2, submenu: linkItems() },
      { labelKey: 'menu.insert.names', command: 'insert.names' },
      { labelKey: 'menu.markdown', icon: FilePenLine, submenu: markdownInsertItems() },
    ],
  };
}

/** Format: how the selection looks — text, alignment, colours, number formats, Markdown and JSON/YAML. */
function formatMenu(checks: MenuChecks): MenuDef {
  return {
    labelKey: 'menu.format',
    items: [
      // Cell/range visual formatting, RSF-only, disabled outright on a
      // plain CSV document rather than explaining the required conversion —
      // see `Commands.isEnabled`.
      {
        labelKey: 'menu.format.bold',
        command: 'format.bold',
        shortcut: 'Ctrl+B',
        checked: () => checks.formatActive('bold'),
      },
      {
        labelKey: 'menu.format.italic',
        command: 'format.italic',
        shortcut: 'Ctrl+I',
        checked: () => checks.formatActive('italic'),
      },
      {
        labelKey: 'menu.format.underline',
        command: 'format.underline',
        shortcut: 'Ctrl+U',
        checked: () => checks.formatActive('underline'),
      },
      'separator',
      { labelKey: 'menu.format.fontAndText', icon: Type, submenu: fontItems(checks) },
      { labelKey: 'menu.format.alignment', icon: AlignCenter, submenu: alignmentItems(checks) },
      { labelKey: 'menu.format.rowHeight', command: 'format.rowHeight' },
      'separator',
      { labelKey: 'menu.format.colorAndBorders', icon: SwatchBook, submenu: colorAndBordersItems() },
      { labelKey: 'menu.format.numbers', icon: Hash, submenu: numberFormatItems() },
      { labelKey: 'menu.markdown', icon: FilePenLine, submenu: markdownFormatItems(checks) },
      { labelKey: 'menu.source', icon: Braces, submenu: sourceFormatItems(checks) },
      'separator',
      { labelKey: 'menu.format.conditionalFormatting', command: 'format.conditionalFormatting' },
      { labelKey: 'menu.format.clear', command: 'format.clear', shortcut: 'Ctrl+\\' },
    ],
  };
}

/**
 * Data: what the rows say — sorting, filtering, cleaning up values,
 * validation, pivot tables, queries, comparing. Filtering and sorting only
 * change how rows are shown: sort never reorders, deletes, or rewrites cell
 * data (see knowledge/architecture/index.md), so it combines cleanly with a
 * filter. Cleaning up values does change them, as one undoable edit each.
 */
function dataMenu(checks: MenuChecks): MenuDef {
  return {
    labelKey: 'menu.data',
    items: [
      { labelKey: 'menu.sheet.sort', command: 'sheet.sort' },
      { labelKey: 'menu.sheet.sortClear', command: 'sheet.sortClear' },
      { labelKey: 'menu.sheet.filter', command: 'sheet.filter' },
      { labelKey: 'menu.sheet.filterClear', command: 'sheet.filterClear' },
      'separator',
      // A toggle with a check: a group of its own (D-58).
      {
        labelKey: 'menu.sheet.headerFilter',
        command: 'sheet.headerFilter',
        checked: checks.headerFilter,
        shortcut: 'Ctrl+Shift+L',
      },
      'separator',
      // The clean-up tools and the checks each share a submenu, so the
      // menu stays within its 12 items (D-54).
      { labelKey: 'menu.data.cleanUp', icon: BrushCleaning, submenu: cleanUpItems() },
      {
        labelKey: 'menu.data.validationGroup',
        icon: ShieldCheck,
        submenu: [
          { labelKey: 'menu.data.validation', command: 'data.validation' },
          { labelKey: 'menu.data.checkValidation', command: 'data.checkValidation' },
          { labelKey: 'menu.data.checkCharacters', command: 'data.checkCharacters' },
          { labelKey: 'menu.data.checkValueChanges', command: 'data.checkValueChanges' },
          { labelKey: 'menu.data.checkImport', command: 'data.checkImport' },
          'separator',
          {
            labelKey: 'menu.data.unlockCells',
            command: 'data.unlockCells',
            checked: () => checks.formatActive('unlocked'),
          },
        ],
      },
      'separator',
      { labelKey: 'menu.data.pivot', command: 'data.pivotTable' },
      { labelKey: 'menu.data.runQuery', command: 'data.runSqlQuery' },
      { labelKey: 'menu.data.compareDiff', command: 'data.compareDiff' },
      'separator',
      // The only way a volatile formula (TODAY, NOW) updates without an
      // edit: there is deliberately no background recalculation timer.
      { labelKey: 'menu.sheet.recalculate', command: 'sheet.recalculate', shortcut: 'F9' },
      { labelKey: 'menu.file.importJsonTable', command: 'file.importJsonTable' },
    ],
  };
}

/**
 * Sheet: the sheets of the file — adding, naming, colouring, moving and
 * locking them. These are the same commands the sheet tabs and their
 * right-click menu run, so every one is reachable without a pointer.
 */
function sheetMenu(checks: MenuChecks): MenuDef {
  return {
    labelKey: 'menu.sheet',
    items: [
      { labelKey: 'menu.sheet.newSheet', icon: FilePlus2, submenu: addSheetItems() },
      { labelKey: 'menu.sheet.renameSheet', command: 'worksheet.rename' },
      { labelKey: 'menu.sheet.tabColor', command: 'worksheet.tabColor' },
      { labelKey: 'menu.sheet.duplicateSheet', command: 'worksheet.duplicate' },
      { labelKey: 'menu.sheet.deleteSheet', command: 'worksheet.delete' },
      'separator',
      {
        labelKey: 'menu.sheet.folders',
        icon: Folder,
        submenu: [
          { labelKey: 'menu.sheet.createFolder', command: 'worksheet.createFolder' },
          { labelKey: 'menu.sheet.newFolder', command: 'worksheet.newFolder' },
          { labelKey: 'menu.sheet.moveToFolder', command: 'worksheet.moveToFolder' },
        ],
      },
      {
        labelKey: 'menu.sheet.moveSheet',
        icon: ArrowLeftRight,
        submenu: [
          { labelKey: 'menu.sheet.moveSheetFirst', command: 'worksheet.moveFirst' },
          { labelKey: 'menu.sheet.moveSheetLeft', command: 'worksheet.moveLeft' },
          { labelKey: 'menu.sheet.moveSheetRight', command: 'worksheet.moveRight' },
          { labelKey: 'menu.sheet.moveSheetLast', command: 'worksheet.moveLast' },
        ],
      },
      'separator',
      { labelKey: 'menu.sheet.hideSheet', command: 'worksheet.hide' },
      { labelKey: 'menu.sheet.showHiddenSheets', command: 'worksheet.showHidden' },
      'separator',
      { labelKey: 'menu.sheet.nextSheet', command: 'worksheet.next', shortcut: 'Ctrl+Alt+PageDown' },
      { labelKey: 'menu.sheet.prevSheet', command: 'worksheet.prev', shortcut: 'Ctrl+Alt+PageUp' },
      'separator',
      {
        // The label itself carries the Lock/Unlock distinction (not just the
        // checkmark) so the state reads clearly even where the checkmark
        // alone might be missed — see the sheet-tab context menu (#541), and
        // "sheet lock" is worded distinctly from "protect file" so the two
        // concepts are never confused with each other.
        labelKey: () => (checks.sheetLocked() ? 'menu.sheet.unlockSheet' : 'menu.sheet.lockSheet'),
        command: 'worksheet.toggleLock',
        checked: checks.sheetLocked,
      },
    ],
  };
}

function helpMenu(): MenuDef {
  return {
    labelKey: 'menu.help',
    items: [
      // Finding a command by its name, wherever the menus put it (D-54).
      { labelKey: 'menu.help.findAction', command: 'app.findAction', shortcut: 'Alt+/' },
      'separator',
      { labelKey: 'menu.help.gettingStarted', command: 'help.gettingStarted' },
      {
        labelKey: 'menu.help.samples',
        icon: FileStack,
        submenu: [
          { labelKey: 'menu.help.sampleSales', command: 'help.sampleSales' },
          { labelKey: 'menu.help.sampleRegulars', command: 'help.sampleRegulars' },
          { labelKey: 'menu.help.sampleStock', command: 'help.sampleStock' },
          { labelKey: 'menu.help.sampleDiary', command: 'help.sampleDiary' },
          { labelKey: 'menu.help.sampleNotes', command: 'help.sampleNotes' },
          { labelKey: 'menu.help.sampleBooks', command: 'help.sampleBooks' },
          { labelKey: 'menu.help.sampleRecipe', command: 'help.sampleRecipe' },
          { labelKey: 'menu.help.sampleNotice', command: 'help.sampleNotice' },
        ],
      },
      { labelKey: 'menu.help.formula', command: 'help.formula' },
      { labelKey: 'menu.help.jsonTable', command: 'help.jsonTable' },
      { labelKey: 'menu.help.terms', command: 'help.terms' },
      { labelKey: 'menu.help.shortcuts', command: 'help.shortcuts', shortcut: 'Ctrl+/' },
      { labelKey: 'menu.help.releaseNotes', command: 'help.releaseNotes' },
      { labelKey: 'menu.help.about', command: 'help.about' },
    ],
  };
}

/**
 * Data > Clean Up Values: tools that rewrite the values of the selection, or
 * of the whole column of a single selected cell, each after showing how many
 * cells it would change (`src/app/commands/clean-up.ts`), and Remove
 * Duplicate Rows on a CSV file (`src/app/commands/remove-duplicates.ts`),
 * then saving those steps and running them on another CSV file
 * (`src/app/commands/csv/steps.ts`).
 */
function cleanUpItems(): Array<MenuItemDef | 'separator'> {
  return [
    ...cleanUpValueItems(),
    'separator',
    // Whole rows rather than values, but the same kind of tidying; a CSV file only:
    // repeated rows, and the notes above a table (lines starting with #).
    { labelKey: 'menu.data.removeDuplicateRows', command: 'sheet.removeDuplicateRows' },
    { labelKey: 'menu.data.removeLeadingNotes', command: 'sheet.removeLeadingNotes' },
    'separator',
    // The tools above, done to one CSV file, saved and run again on the next (knowledge/formats/csv-steps.md).
    { labelKey: 'menu.data.saveSteps', command: 'data.saveSteps' },
    { labelKey: 'menu.data.runSteps', command: 'data.runSteps' },
    // The same steps on several files picked from disk, each result a new file.
    { labelKey: 'menu.data.runStepsOnFiles', command: 'data.runStepsOnFiles' },
  ];
}

/**
 * The tools of Clean Up Values that rewrite or divide the values of a
 * column: the first part of Data > Clean Up Values, and the whole of the
 * submenu of the same name on a column header's right-click menu.
 */
export function cleanUpValueItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.data.trimSpaces', command: 'data.trimSpaces' },
    { labelKey: 'menu.data.convertWidth', command: 'data.convertWidth' },
    { labelKey: 'menu.data.changeCase', command: 'data.changeCase' },
    { labelKey: 'menu.data.removeLineBreaks', command: 'data.removeLineBreaks' },
    { labelKey: 'menu.data.zeroPad', command: 'data.zeroPad' },
    'separator',
    { labelKey: 'menu.data.replaceInColumn', command: 'data.replaceInColumn' },
    { labelKey: 'menu.data.splitColumn', command: 'data.splitColumn' },
  ];
}

/** Insert > Rows & Columns: inserting, deleting and fitting rows and columns. */
function rowsAndColumnsItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.sheet.insertRowAbove', command: 'sheet.insertRowAbove' },
    { labelKey: 'menu.sheet.insertRowBelow', command: 'sheet.insertRowBelow' },
    { labelKey: 'menu.sheet.deleteRows', command: 'sheet.deleteRows' },
    'separator',
    { labelKey: 'menu.sheet.insertColLeft', command: 'sheet.insertColLeft' },
    { labelKey: 'menu.sheet.insertColRight', command: 'sheet.insertColRight' },
    { labelKey: 'menu.sheet.deleteCols', command: 'sheet.deleteCols' },
    { labelKey: 'menu.data.addColumnsFromFile', command: 'data.addColumnsFromFile' },
    'separator',
    { labelKey: 'menu.sheet.autoFitCols', command: 'sheet.autoFitCols' },
  ];
}

/** Sheet > New Sheet: one entry per kind of sheet, plus sheets read from CSV files. */
function addSheetItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.sheet.addSheet', command: 'worksheet.add', shortcut: 'Shift+F11' },
    { labelKey: 'menu.sheet.addPaperSheet', command: 'worksheet.addPaper' },
    { labelKey: 'menu.sheet.addMarkdownSheet', command: 'worksheet.addMarkdown' },
    { labelKey: 'menu.sheet.addJsonSheet', command: 'worksheet.addJson' },
    { labelKey: 'menu.sheet.addYamlSheet', command: 'worksheet.addYaml' },
    { labelKey: 'menu.sheet.addTextSheet', command: 'worksheet.addText' },
    'separator',
    { labelKey: 'menu.sheet.addEmptyCsvSheet', command: 'worksheet.addCsv' },
    { labelKey: 'menu.sheet.addCsvSheet', command: 'worksheet.addFromCsv' },
  ];
}

/**
 * Writing the document out in a different format (File > Export): choosing
 * options for the current format, or converting to one of the other
 * supported file types. Distinct from File > This File > Convert to RSF Spreadsheet…,
 * which changes the *document's* underlying kind rather than writing a copy.
 */
function exportItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.file.saveOptions', command: 'file.saveOptions', shortcut: 'Ctrl+Shift+S' },
    { labelKey: 'menu.sheet.exportCsv', command: 'sheet.exportCsv' },
    { labelKey: 'menu.sheet.exportTsv', command: 'sheet.exportTsv' },
    { labelKey: 'menu.sheet.exportXlsx', command: 'sheet.exportXlsx' },
    { labelKey: 'menu.sheet.exportJson', command: 'sheet.exportJson' },
    { labelKey: 'menu.sheet.exportJsonl', command: 'sheet.exportJsonl' },
    'separator',
    { labelKey: 'menu.sheet.exportSheetText', command: 'sheet.exportSheetText' },
    { labelKey: 'menu.file.splitCsv', command: 'file.splitCsv' },
  ];
}

/**
 * This file's own actions and settings (File > This File): reopening it with
 * a different encoding or as another kind, protecting, encrypting and
 * converting it, its timezone and date language, what changed since it was
 * saved, its version history, and its print area.
 */
function documentItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  return [
    // How the file is read and stored: its encoding and its format.
    { labelKey: 'menu.file.reopen', command: 'file.reopen' },
    { labelKey: 'menu.file.reopenAs', command: 'file.reopenAs' },
    { labelKey: 'menu.sheet.convert', command: 'sheet.convert' },
    'separator',
    {
      // "File" protection, worded distinctly from the worksheet-level "Lock
      // Sheet" — the two are different scopes and were easy to conflate.
      labelKey: () => (checks.protectedDoc() ? 'menu.file.unprotectBook' : 'menu.file.protectBook'),
      command: 'file.toggleProtect',
      checked: checks.protectedDoc,
    },
    { labelKey: 'menu.file.encrypt', command: 'file.encrypt' },
    'separator',
    { labelKey: 'menu.sheet.timezone', command: 'sheet.timezone' },
    { labelKey: 'menu.sheet.displayLanguage', command: 'sheet.displayLanguage' },
    'separator',
    { labelKey: 'menu.file.compareSaved', command: 'file.compareSaved' },
    { labelKey: 'menu.sheet.versionHistory', command: 'sheet.versionHistory' },
    { labelKey: 'menu.sheet.clearVersionHistory', command: 'sheet.clearVersionHistory' },
    'separator',
    { labelKey: 'menu.file.setPrintArea', command: 'file.setPrintArea' },
    { labelKey: 'menu.file.clearPrintArea', command: 'file.clearPrintArea' },
  ];
}

/**
 * Alternate copy formats (Edit > Copy As), distinct from the everyday Copy:
 * an image, or a text table with or without a header. The right-click menu
 * offers the same list (see `context-menu-items.ts`).
 */
export function copyAsItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.edit.copyScreenshot', command: 'edit.copyScreenshot' },
    'separator',
    { labelKey: 'menu.edit.copyAsMarkdownHeaderRow', command: 'edit.copyAsMarkdown' },
    { labelKey: 'menu.edit.copyAsMarkdownNoHeader', command: 'edit.copyAsMarkdownNoHeader' },
    'separator',
    { labelKey: 'menu.edit.copyAsBacklogNoHeader', command: 'edit.copyAsBacklog' },
    { labelKey: 'menu.edit.copyAsBacklogHeaderRow', command: 'edit.copyAsBacklogHeaderRow' },
    { labelKey: 'menu.edit.copyAsBacklogHeaderCol', command: 'edit.copyAsBacklogHeaderCol' },
  ];
}

/** Edit > Paste Special: pasting part of what was copied, or inserting it as new cells, rows or columns. */
function pasteSpecialItems(): Array<MenuItemDef | 'separator'> {
  return [
    {
      labelKey: 'menu.edit.pasteValues',
      command: 'edit.pasteValues',
      shortcut: shiftPasteShortcut('values'),
    },
    {
      labelKey: 'menu.edit.pasteFormats',
      command: 'edit.pasteFormats',
      shortcut: shiftPasteShortcut('formats'),
    },
    'separator',
    { labelKey: 'menu.edit.insertCopiedCells', command: 'edit.insertCopiedCells' },
    { labelKey: 'menu.edit.insertCopiedRows', command: 'edit.insertCopiedRows' },
    { labelKey: 'menu.edit.insertCopiedCols', command: 'edit.insertCopiedCols' },
  ];
}

/** Edit > Find and Replace, Go to Cell, and Go to Line (one key: the sheet in front has cells or lines). */
function findItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.search.find', command: 'search.find', shortcut: 'Ctrl+F' },
    { labelKey: 'menu.search.replace', command: 'search.replace', shortcut: 'Ctrl+H' },
    'separator',
    { labelKey: 'menu.search.findNext', command: 'search.findNext', shortcut: 'F3' },
    { labelKey: 'menu.search.findPrev', command: 'search.findPrev', shortcut: 'Shift+F3' },
    'separator',
    { labelKey: 'menu.search.goToCell', command: 'search.goToCell', shortcut: 'Ctrl+G' },
    { labelKey: 'menu.search.goToLine', command: 'search.goToLine', shortcut: 'Ctrl+G' },
  ];
}

/**
 * Ctrl+A is owned only while the grid itself has focus (never inside text
 * fields or the rest of the page: the browser keeps it there).
 */
const SELECT_ALL: MenuItemDef = {
  labelKey: 'menu.edit.selectAll',
  command: 'edit.selectAll',
  shortcut: 'Ctrl+A',
};

/** Edit > Select: all the cells, and more cursors in a text. */
function selectItems(): Array<MenuItemDef | 'separator'> {
  return [
    SELECT_ALL,
    'separator',
    { labelKey: 'menu.cursors.nextSame', command: 'cursors.nextSame', shortcut: 'Ctrl+D' },
    { labelKey: 'menu.cursors.allSame', command: 'cursors.allSame', shortcut: 'Ctrl+Shift+L' },
    { labelKey: 'menu.cursors.above', command: 'cursors.above', shortcut: 'Ctrl+Alt+Up' },
    { labelKey: 'menu.cursors.below', command: 'cursors.below', shortcut: 'Ctrl+Alt+Down' },
    { labelKey: 'menu.cursors.lineEnds', command: 'cursors.lineEnds' },
    { labelKey: 'menu.cursors.rectangle', command: 'cursors.rectangle' },
  ];
}

/** Edit > Lines: the lines of a text, Markdown, JSON or YAML sheet. The editor has the keys (`src/ui/source/code-editor.ts`). */
function lineItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.lines.moveUp', command: 'lines.moveUp', shortcut: 'Alt+Up' },
    { labelKey: 'menu.lines.moveDown', command: 'lines.moveDown', shortcut: 'Alt+Down' },
    { labelKey: 'menu.lines.duplicate', command: 'lines.duplicate', shortcut: 'Alt+Shift+Down' },
    { labelKey: 'menu.lines.delete', command: 'lines.delete', shortcut: 'Ctrl+Shift+K' },
    { labelKey: 'menu.lines.toggleComment', command: 'lines.toggleComment', shortcut: 'Ctrl+/' },
    'separator',
    { labelKey: 'menu.lines.sortAscending', command: 'lines.sortAscending' },
    { labelKey: 'menu.lines.sortDescending', command: 'lines.sortDescending' },
    'separator',
    { labelKey: 'menu.lines.removeDuplicates', command: 'lines.removeDuplicates' },
    { labelKey: 'menu.lines.trimEnds', command: 'lines.trimEnds' },
    { labelKey: 'menu.lines.indentation', command: 'lines.indentation' },
    { labelKey: 'menu.lines.numbers', command: 'lines.numbers' },
  ];
}

/** Discarding edits back to the original value (Edit > Discard Edits), one cell or the whole document. */
function revertItems(): MenuItemDef[] {
  return [
    { labelKey: 'menu.edit.revertCell', command: 'edit.revertCell' },
    { labelKey: 'menu.edit.revertAll', command: 'edit.revertAll' },
  ];
}

/** Format > Font & Text Style: the font, then the lines and places of text that the menu itself has no room for. */
function fontItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.format.font', command: 'format.font' },
    'separator',
    {
      labelKey: 'menu.format.strikethrough',
      command: 'format.strikethrough',
      checked: () => checks.formatActive('strike'),
    },
    {
      labelKey: 'menu.format.doubleUnderline',
      command: 'format.doubleUnderline',
      checked: () => checks.formatActive('doubleUnderline'),
    },
    {
      labelKey: 'menu.format.superscript',
      command: 'format.superscript',
      checked: () => checks.formatActive('super'),
    },
    {
      labelKey: 'menu.format.subscript',
      command: 'format.subscript',
      checked: () => checks.formatActive('sub'),
    },
  ];
}

/** Format > Alignment & Merging: across, up and down, how the text is laid out, then cells shown as one. */
function alignmentItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  return [
    {
      labelKey: 'menu.format.alignLeft',
      command: 'format.alignLeft',
      checked: () => checks.alignActive('left'),
    },
    {
      labelKey: 'menu.format.alignCenter',
      command: 'format.alignCenter',
      checked: () => checks.alignActive('center'),
    },
    {
      labelKey: 'menu.format.alignRight',
      command: 'format.alignRight',
      checked: () => checks.alignActive('right'),
    },
    'separator',
    ...(['top', 'middle', 'bottom'] as const).map((align) => ({
      labelKey: `menu.format.align${align[0]!.toUpperCase()}${align.slice(1)}`,
      command: `format.align${align[0]!.toUpperCase()}${align.slice(1)}` as CommandId,
      checked: () => checks.verticalAlignActive?.(align) ?? false,
    })),
    'separator',
    { labelKey: 'menu.format.textLayout', command: 'format.textLayout' },
    'separator',
    { labelKey: 'menu.format.mergeCells', command: 'format.mergeCells' },
    { labelKey: 'menu.format.unmergeCells', command: 'format.unmergeCells' },
  ];
}

/** How numbers show (Format > Number Format): the full dialog, then the one-key presets. */
function numberFormatItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.format.numberFormat', command: 'format.numberFormat' },
    'separator',
    { labelKey: 'menu.format.presetNumber', command: 'format.presetNumber', shortcut: 'Ctrl+Shift+1' },
    { labelKey: 'menu.format.presetCurrency', command: 'format.presetCurrency', shortcut: 'Ctrl+Shift+4' },
    { labelKey: 'menu.format.presetPercent', command: 'format.presetPercent', shortcut: 'Ctrl+Shift+5' },
  ];
}

/** Cell/range color and border formatting (Format > Color & Borders), RSF-only like the rest of Format. */
function colorAndBordersItems(): MenuItemDef[] {
  return [
    { labelKey: 'menu.format.textColor', command: 'format.textColor' },
    { labelKey: 'menu.format.backgroundColor', command: 'format.backgroundColor' },
    { labelKey: 'menu.format.borders', command: 'format.borders' },
  ];
}
