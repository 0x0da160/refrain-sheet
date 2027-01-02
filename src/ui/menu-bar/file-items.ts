// SPDX-License-Identifier: MIT
/** The submenus of the File menu (Import, Export and This File), and Sheet > Convert. */
import type { MenuChecks, MenuItemDef } from './menu-model';

/** Reading files into something: a table, the sheets of this workbook, or the columns of this table (File > Import). */
export function importItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.file.importJsonTable', command: 'file.importJsonTable' },
    { labelKey: 'menu.file.joinCsv', command: 'file.joinCsv' },
    'separator',
    { labelKey: 'menu.sheet.addSheetFromFile', command: 'worksheet.addFromFile' },
    { labelKey: 'menu.data.addColumnsFromFile', command: 'data.addColumnsFromFile' },
  ];
}

/** The sheet in front as another format, in a new tab (Sheet > Convert). */
export function convertItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.convert.table', command: 'convert.table' },
    'separator',
    { labelKey: 'menu.convert.toSheet', command: 'convert.toSheet' },
    { labelKey: 'menu.convert.toCsv', command: 'convert.toCsv' },
    { labelKey: 'menu.convert.toTsv', command: 'convert.toTsv' },
    'separator',
    { labelKey: 'menu.convert.toJson', command: 'convert.toJson' },
    { labelKey: 'menu.convert.toJsonl', command: 'convert.toJsonl' },
    { labelKey: 'menu.convert.toYaml', command: 'convert.toYaml' },
    { labelKey: 'menu.convert.toMarkdown', command: 'convert.toMarkdown' },
  ];
}

/**
 * Writing the document out in a different format (File > Export): choosing
 * options for the current format, or converting to one of the other
 * supported file types. Distinct from File > This File > Convert to RSF Spreadsheet…,
 * which changes the *document's* underlying kind rather than writing a copy.
 */
export function exportItems(): Array<MenuItemDef | 'separator'> {
  return [
    { labelKey: 'menu.file.saveOptions', command: 'file.saveOptions', shortcut: 'Ctrl+Shift+S' },
    { labelKey: 'menu.sheet.exportCsv', command: 'sheet.exportCsv' },
    { labelKey: 'menu.sheet.exportTsv', command: 'sheet.exportTsv' },
    { labelKey: 'menu.sheet.exportXlsx', command: 'sheet.exportXlsx' },
    { labelKey: 'menu.sheet.exportJson', command: 'sheet.exportJson' },
    { labelKey: 'menu.sheet.exportJsonl', command: 'sheet.exportJsonl' },
    'separator',
    { labelKey: 'menu.sheet.exportSheet', command: 'sheet.exportSheet' },
    { labelKey: 'menu.file.splitCsv', command: 'file.splitCsv' },
  ];
}

/**
 * This file's own actions and settings (File > This File): reopening it with
 * a different encoding or as another kind, protecting, encrypting and
 * converting it, its timezone and date language, its version history, and its
 * print area.
 */
export function documentItems(checks: MenuChecks): Array<MenuItemDef | 'separator'> {
  return [
    // How the file is read and stored: its encoding and its format.
    { labelKey: 'menu.file.reopen', command: 'file.reopen' },
    { labelKey: 'menu.file.reopenAs', command: 'file.reopenAs' },
    { labelKey: 'menu.file.writtenFormat', command: 'file.writtenFormat' },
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
    { labelKey: 'menu.sheet.versionHistory', command: 'sheet.versionHistory' },
    { labelKey: 'menu.sheet.clearVersionHistory', command: 'sheet.clearVersionHistory' },
    'separator',
    { labelKey: 'menu.file.setPrintArea', command: 'file.setPrintArea' },
    { labelKey: 'menu.file.clearPrintArea', command: 'file.clearPrintArea' },
  ];
}
