// SPDX-License-Identifier: MIT
/**
 * The menus are grouped by what a command acts on (design system D-54):
 * File (the whole file), Edit (the content of the selection), View (how it
 * looks now), Insert (what is added), Format, Data (sorting, filtering,
 * checking), Sheet (the sheets themselves) and Help. A menu holds at most 12
 * items (separators excluded) and nests at most one submenu deep, so every
 * command is at most two steps from the menu bar. The app's own settings
 * (language, theme, colors, editing tips, fitting columns on open) moved to
 * File > Settings; arranging, deleting and saving shapes and pictures is on
 * their right-click menu; moving a file tab is on the tab's right-click menu.
 *
 * Icons follow D-58: inside one group between separators, every item has an
 * icon or none does, and a group with a checkable item has none (the check
 * mark uses the icon's column).
 *
 * Every command keeps its id when it moves, so shortcuts, the right-click
 * menus and the toolbar need no change.
 */
import { describe, expect, it } from 'vitest';
import { ICON_BY_COMMAND } from '../../../src/ui/command-icons';
import {
  defaultMenus,
  type MenuChecks,
  type MenuDef,
  type MenuItemDef,
} from '../../../src/ui/menu-bar/menus';
import { stubMenuChecks } from '../../support/stub-menu-checks';

/** Every optional entry present: the longest each menu can be. */
const everything = (): MenuChecks => ({
  ...stubMenuChecks(),
  driveAvailable: () => true,
});

const items = (list: ReadonlyArray<MenuItemDef | 'separator'>): MenuItemDef[] =>
  list.filter((i): i is MenuItemDef => i !== 'separator');

const labelOf = (item: MenuItemDef): string =>
  typeof item.labelKey === 'function' ? item.labelKey() : item.labelKey;

function menu(labelKey: string, from: MenuChecks = stubMenuChecks()): MenuDef {
  const found = defaultMenus(from).find((m) => m.labelKey === labelKey);
  if (!found) throw new Error(`menu not found: ${labelKey}`);
  return found;
}

/** Every command under `list`, however deeply nested. */
function commandsIn(list: ReadonlyArray<MenuItemDef | 'separator'>): string[] {
  return list.flatMap((i) =>
    i === 'separator' ? [] : i.submenu ? commandsIn(i.submenu) : i.command ? [i.command] : [],
  );
}

/** How many submenu levels `list` holds below itself. */
function nesting(list: ReadonlyArray<MenuItemDef | 'separator'>): number {
  return Math.max(0, ...list.map((i) => (i !== 'separator' && i.submenu ? 1 + nesting(i.submenu) : 0)));
}

function submenuOf(list: ReadonlyArray<MenuItemDef | 'separator'>, labelKey: string): MenuItemDef[] {
  const parent = items(list).find((i) => labelOf(i) === labelKey);
  if (!parent?.submenu) throw new Error(`no submenu for ${labelKey}`);
  return items(parent.submenu);
}

/** Top-level commands and submenu labels of a menu, in order: `▸ label` for a submenu. */
function outline(menuDef: MenuDef): string[] {
  return items(menuDef.items).map((i) => (i.submenu ? `▸ ${labelOf(i)}` : (i.command ?? labelOf(i))));
}

describe('menus by what they act on (design system D-54)', () => {
  it('has eight menus in order: File, Edit, View, Insert, Format, Data, Sheet, Help', () => {
    expect(defaultMenus(everything()).map((m) => m.labelKey)).toEqual([
      'menu.file',
      'menu.edit',
      'menu.view',
      'menu.insert',
      'menu.format',
      'menu.data',
      'menu.sheet',
      'menu.help',
    ]);
  });

  it('keeps every menu and submenu to at most 12 items, not counting separators', () => {
    const visit = (label: string, list: ReadonlyArray<MenuItemDef | 'separator'>): void => {
      const real = items(list).filter((i) => !i.heading);
      expect(real.length, label).toBeLessThanOrEqual(12);
      for (const item of items(list)) if (item.submenu) visit(`${label} > ${labelOf(item)}`, item.submenu);
    };
    for (const m of defaultMenus(everything())) visit(m.labelKey, m.items);
  });

  it('nests no deeper than a menu and its submenus', () => {
    for (const m of defaultMenus(everything())) {
      expect(nesting(m.items), m.labelKey).toBeLessThanOrEqual(1);
    }
  });

  it('File holds the whole file: new, open, save, check, export, this file, print, settings, close', () => {
    expect(outline(menu('menu.file', everything()))).toEqual([
      '▸ menu.file.newFile',
      'file.open',
      'file.openRecent',
      '▸ menu.file.import',
      'file.save',
      'file.check',
      '▸ menu.file.export',
      '▸ menu.file.document',
      'file.print',
      '▸ menu.file.drive',
      'app.settings',
      'file.closeTab',
    ]);
    expect(commandsIn(submenuOf(menu('menu.file').items, 'menu.file.newFile'))).toEqual([
      'file.new',
      'file.newCsv',
      'file.newTsv',
      'file.newJsonl',
      'file.newMarkdown',
      'file.newJson',
      'file.newYaml',
      'file.newText',
    ]);
    expect(commandsIn(submenuOf(menu('menu.file').items, 'menu.file.import'))).toEqual([
      'file.importJsonTable',
      'file.joinCsv',
      'worksheet.addFromFile',
      'data.addColumnsFromFile',
    ]);
    expect(commandsIn(submenuOf(menu('menu.file').items, 'menu.file.export'))).toEqual([
      'file.saveOptions',
      'sheet.exportCsv',
      'sheet.exportTsv',
      'sheet.exportXlsx',
      'sheet.exportJson',
      'sheet.exportJsonl',
      'sheet.exportSheet',
      'file.splitCsv',
    ]);
  });

  it("puts this file's own settings in File > This File: format, protection, dates, versions, print area", () => {
    expect(commandsIn(submenuOf(menu('menu.file').items, 'menu.file.document'))).toEqual([
      'file.reopen',
      'file.reopenAs',
      'file.writtenFormat',
      'sheet.convert',
      'file.toggleProtect',
      'file.encrypt',
      'sheet.timezone',
      'sheet.displayLanguage',
      'sheet.versionHistory',
      'sheet.clearVersionHistory',
      'file.setPrintArea',
      'file.clearPrintArea',
    ]);
  });

  it('Edit holds the content of the selection: undo, the clipboard, filling, finding', () => {
    expect(outline(menu('menu.edit'))).toEqual([
      'edit.undo',
      'edit.redo',
      'edit.cut',
      'edit.copy',
      '▸ menu.edit.copyAs',
      'edit.paste',
      '▸ menu.edit.pasteSpecial',
      '▸ menu.edit.select',
      '▸ menu.edit.fillAndMove',
      '▸ menu.lines',
      '▸ menu.edit.findReplace',
      '▸ menu.edit.revert',
    ]);
    const edit = menu('menu.edit').items;
    expect(commandsIn(submenuOf(edit, 'menu.edit.copyAs'))).toEqual([
      'edit.copyScreenshot',
      'edit.copyAsMarkdown',
      'edit.copyAsMarkdownNoHeader',
      'edit.copyAsBacklog',
      'edit.copyAsBacklogHeaderRow',
      'edit.copyAsBacklogHeaderCol',
      'markdown.copyAs',
    ]);
    expect(commandsIn(submenuOf(edit, 'menu.edit.pasteSpecial'))).toEqual([
      'edit.pasteValues',
      'edit.pasteFormats',
      'edit.insertCopiedCells',
      'edit.insertCopiedRows',
      'edit.insertCopiedCols',
    ]);
    expect(commandsIn(submenuOf(edit, 'menu.edit.select'))).toEqual([
      'edit.selectAll',
      'cursors.nextSame',
      'cursors.allSame',
      'cursors.above',
      'cursors.below',
      'cursors.lineEnds',
      'cursors.rectangle',
    ]);
    expect(commandsIn(submenuOf(edit, 'menu.edit.fillAndMove'))).toEqual([
      'edit.fillDown',
      'edit.flashFill',
      'edit.insertDate',
      'edit.insertTime',
      'edit.moveRange',
    ]);
    expect(commandsIn(submenuOf(edit, 'menu.lines'))).toEqual([
      'lines.moveUp',
      'lines.moveDown',
      'lines.duplicate',
      'lines.delete',
      'lines.toggleComment',
      'lines.sortAscending',
      'lines.sortDescending',
      'lines.removeDuplicates',
      'lines.trimEnds',
      'lines.indentation',
      'lines.numbers',
    ]);
    expect(commandsIn(submenuOf(edit, 'menu.edit.findReplace'))).toEqual([
      'search.find',
      'search.replace',
      'search.findNext',
      'search.findPrev',
      'search.goToCell',
      'search.goToLine',
    ]);
    expect(commandsIn(submenuOf(edit, 'menu.edit.revert'))).toEqual([
      'file.compareSaved',
      'edit.revertCell',
      'edit.revertAll',
    ]);
  });

  it('View holds how the document looks now, and one Preview for Markdown, JSON and YAML', () => {
    expect(outline(menu('menu.view'))).toEqual([
      '▸ menu.view.zoom',
      '▸ menu.view.sheetFont',
      '▸ menu.view.gridLook',
      '▸ menu.view.plainFile',
      '▸ menu.view.freeze',
      '▸ menu.view.hiddenLines',
      'view.wrap',
      'view.invisibles',
      '▸ menu.markdown',
      'view.preview',
      '▸ menu.view.bars',
      'view.fullscreen',
    ]);
    const view = menu('menu.view').items;
    expect(commandsIn(submenuOf(view, 'menu.view.freeze'))).toEqual([
      'view.stickyFirstRow',
      'view.stickyFirstColumn',
      'view.freezeAtSelection',
    ]);
    expect(commandsIn(submenuOf(view, 'menu.view.hiddenLines'))).toEqual([
      'sheet.hideRows',
      'sheet.showRows',
      'sheet.hideCols',
      'sheet.showCols',
      'sheet.showAllHidden',
      'sheet.groupRows',
      'sheet.ungroupRows',
      'sheet.groupCols',
      'sheet.ungroupCols',
      'sheet.toggleGroup',
      'sheet.foldGroups',
      'sheet.openGroups',
    ]);
    expect(commandsIn(submenuOf(view, 'menu.view.gridLook'))).toEqual([
      'view.bandedRows',
      'view.gridlines',
      'view.zeros',
      'view.highlightRow',
      'view.highlightCol',
      'view.typeColors',
      'view.background',
      'view.removeBackground',
    ]);
    expect(commandsIn(submenuOf(view, 'menu.view.plainFile'))).toEqual([
      'view.headingRow',
      'view.alignNumbers',
      'view.alignDates',
      'view.alignHeadings',
      'view.rowSpacing.narrow',
      'view.rowSpacing.regular',
      'view.rowSpacing.wide',
    ]);
    expect(commandsIn(submenuOf(view, 'menu.view.bars'))).toEqual([
      'view.toolbar',
      'view.sheetTabsVertical',
      'view.customizeToolbar',
      'view.customizeStatusBar',
      'view.commentsPanel',
    ]);
  });

  it('Insert holds what is added: rows and columns, tables, shapes, pictures, charts, comments, links, names', () => {
    expect(outline(menu('menu.insert'))).toEqual([
      '▸ menu.sheet.rowsAndColumns',
      'insert.table',
      '▸ menu.insert.shape',
      'insert.textBox',
      'insert.image',
      'insert.chart',
      'insert.sparklines',
      'insert.objectList',
      'data.comment',
      '▸ menu.insert.cellLink',
      'insert.names',
      '▸ menu.markdown',
    ]);
    expect(commandsIn(submenuOf(menu('menu.insert').items, 'menu.markdown'))).toEqual([
      'markdown.link',
      'markdown.table',
    ]);
    expect(commandsIn(submenuOf(menu('menu.insert').items, 'menu.insert.cellLink'))).toEqual([
      'insert.link',
      'insert.openLink',
      'insert.removeLink',
    ]);
    expect(commandsIn(submenuOf(menu('menu.insert').items, 'menu.sheet.rowsAndColumns'))).toEqual([
      'sheet.insertRowAbove',
      'sheet.insertRowBelow',
      'sheet.deleteRows',
      'sheet.insertColLeft',
      'sheet.insertColRight',
      'sheet.deleteCols',
      'sheet.autoFitCols',
    ]);
  });

  it('Format holds how the selection looks, with Markdown and JSON/YAML each in one submenu', () => {
    expect(outline(menu('menu.format'))).toEqual([
      'format.bold',
      'format.italic',
      'format.underline',
      '▸ menu.format.fontAndText',
      '▸ menu.format.alignment',
      'format.rowHeight',
      '▸ menu.format.colorAndBorders',
      '▸ menu.format.numbers',
      '▸ menu.markdown',
      '▸ menu.source',
      'format.conditionalFormatting',
      'format.clear',
    ]);
    const format = menu('menu.format').items;
    expect(commandsIn(submenuOf(format, 'menu.format.fontAndText'))).toEqual([
      'format.font',
      'format.strikethrough',
      'format.doubleUnderline',
      'format.superscript',
      'format.subscript',
    ]);
    expect(commandsIn(submenuOf(format, 'menu.format.alignment'))).toEqual([
      'format.alignLeft',
      'format.alignCenter',
      'format.alignRight',
      'format.alignTop',
      'format.alignMiddle',
      'format.alignBottom',
      'format.textOverflow',
      'format.textEllipsis',
      'format.textWrap',
      'format.textLayout',
      'format.mergeCells',
      'format.unmergeCells',
    ]);
    expect(commandsIn(submenuOf(format, 'menu.format.numbers'))).toEqual([
      'format.numberFormat',
      'format.presetNumber',
      'format.presetCurrency',
      'format.presetPercent',
    ]);
    expect(commandsIn(submenuOf(format, 'menu.source'))).toEqual([
      'source.format',
      'source.checkSyntax',
      'source.editAsTable',
      'source.autoFormat',
    ]);
  });

  it('Data holds sorting, filtering, the column list, cleaning up values, checking, pivot tables, queries and comparing', () => {
    expect(outline(menu('menu.data'))).toEqual([
      'sheet.sort',
      'sheet.sortClear',
      'sheet.filter',
      'sheet.filterClear',
      'sheet.headerFilter',
      'data.columns',
      '▸ menu.data.cleanUp',
      '▸ menu.data.validationGroup',
      'data.pivotTable',
      'data.runSqlQuery',
      'data.compareDiff',
      'sheet.recalculate',
    ]);
    const data = menu('menu.data').items;
    expect(commandsIn(submenuOf(data, 'menu.data.cleanUp'))).toEqual([
      'data.trimSpaces',
      'data.convertWidth',
      'data.changeCase',
      'data.removeLineBreaks',
      'data.zeroPad',
      'data.replaceInColumn',
      'data.splitColumn',
      'sheet.removeDuplicateRows',
      'sheet.removeLeadingNotes',
      'data.saveSteps',
      'data.runSteps',
      'data.runStepsOnFiles',
    ]);
    expect(commandsIn(submenuOf(data, 'menu.data.validationGroup'))).toEqual([
      'data.validation',
      'data.checkValidation',
      'data.checkCharacters',
      'data.checkValueChanges',
      'data.checkImport',
      'data.unlockCells',
    ]);
  });

  it('Sheet holds the sheets of the file: adding, naming, folders, moving, locking', () => {
    expect(outline(menu('menu.sheet'))).toEqual([
      '▸ menu.sheet.newSheet',
      'worksheet.rename',
      'worksheet.tabColor',
      'worksheet.duplicate',
      'worksheet.delete',
      '▸ menu.sheet.folders',
      '▸ menu.sheet.moveSheet',
      'worksheet.hide',
      'worksheet.showHidden',
      '▸ menu.sheet.convertTo',
      'worksheet.toggleLock',
    ]);
    expect(commandsIn(submenuOf(menu('menu.sheet').items, 'menu.sheet.newSheet'))).toEqual([
      'worksheet.add',
      'worksheet.addPaper',
      'worksheet.addMarkdown',
      'worksheet.addJson',
      'worksheet.addYaml',
      'worksheet.addText',
    ]);
  });

  it('Help offers the action search', () => {
    expect(outline(menu('menu.help'))).toEqual([
      'app.findAction',
      'help.gettingStarted',
      '▸ menu.help.samples',
      'help.formula',
      'help.jsonTable',
      'help.terms',
      'help.shortcuts',
      'help.releaseNotes',
      'help.about',
    ]);
  });

  it('Help ▸ Open a Sample has one for each kind of file New makes', () => {
    expect(commandsIn(submenuOf(menu('menu.help').items, 'menu.help.samples'))).toEqual([
      'help.sampleSales',
      'help.sampleRegulars',
      'help.sampleStock',
      'help.sampleDiary',
      'help.sampleNotes',
      'help.sampleBooks',
      'help.sampleRecipe',
      'help.sampleNotice',
    ]);
  });

  it("leaves the app's settings, shape arranging and file-tab moves to Settings and right-click menus", () => {
    const all = defaultMenus(everything()).flatMap((m) => commandsIn(m.items));
    expect(all.filter((c) => c.startsWith('object.') || c.startsWith('tab.move'))).toEqual([]);
    expect(new Set(all).size, 'each command appears in one place').toBe(all.length);
  });
});

describe('menu item labels that carry state', () => {
  it('flips the Lock Sheet item label between its two states, distinct from file protection', () => {
    const lockOf = (from: MenuChecks): MenuItemDef =>
      items(menu('menu.sheet', from).items).find((i) => i.command === 'worksheet.toggleLock')!;
    expect(labelOf(lockOf(stubMenuChecks()))).toBe('menu.sheet.lockSheet');
    expect(labelOf(lockOf({ ...stubMenuChecks(), sheetLocked: () => true }))).toBe('menu.sheet.unlockSheet');
  });

  it('flips the Protect File item label between its two states, distinct from the sheet lock', () => {
    const protectOf = (from: MenuChecks): MenuItemDef =>
      submenuOf(menu('menu.file', from).items, 'menu.file.document').find(
        (i) => i.command === 'file.toggleProtect',
      )!;
    expect(labelOf(protectOf(stubMenuChecks()))).toBe('menu.file.protectBook');
    expect(labelOf(protectOf({ ...stubMenuChecks(), protectedDoc: () => true }))).toBe(
      'menu.file.unprotectBook',
    );
  });

  it('shows Alt+Z on Wrap, worded for long lines on a text worksheet', () => {
    const wrapOf = (from: MenuChecks): MenuItemDef =>
      items(menu('menu.view', from).items).find((i) => i.command === 'view.wrap')!;
    expect(wrapOf(stubMenuChecks()).shortcut).toBe('Alt+Z');
    expect(labelOf(wrapOf(stubMenuChecks()))).toBe('menu.view.wrap');
    expect(labelOf(wrapOf({ ...stubMenuChecks(), textSheet: () => true }))).toBe('menu.view.wrapLines');
  });

  it('checks the chosen sheet font, grouped into monospace and proportional', () => {
    const fonts = submenuOf(menu('menu.view').items, 'menu.view.sheetFont');
    expect(fonts.map((i) => (i.heading ? `# ${labelOf(i)}` : i.command))).toEqual([
      '# font.group.monospace',
      'view.sheetFont.bizUd',
      'view.sheetFont.ms',
      'view.sheetFont.mono',
      '# font.group.proportional',
      'view.sheetFont.bizUdp',
      'view.sheetFont.msP',
      'view.sheetFont.msUi',
      'view.sheetFont.meiryoUi',
      'view.sheetFont.yuGothicUi',
      'view.sheetFont.hiragino',
      'view.sheetFont.notoSansJp',
      'view.sheetFont.system',
    ]);
    expect(fonts.filter((i) => i.checked?.()).map((i) => i.command)).toEqual(['view.sheetFont.bizUd']);
  });

  it('offers Banded Rows as a View toggle, off by default', () => {
    const banded = submenuOf(menu('menu.view').items, 'menu.view.gridLook').find(
      (i) => i.command === 'view.bandedRows',
    );
    expect(banded?.checked?.()).toBe(false);
  });
});

describe('menu icons (design system D-58)', () => {
  /** What the menu bar draws in the icon column: see `MenuBar.buildList`. */
  function iconOf(item: MenuItemDef): unknown {
    if (item.checked) return undefined;
    if (item.submenu) return item.icon;
    return item.icon ?? (item.command ? ICON_BY_COMMAND[item.command] : undefined);
  }

  /** The groups of a list: runs of items between separators or headings. */
  function groupsOf(list: ReadonlyArray<MenuItemDef | 'separator'>): MenuItemDef[][] {
    const groups: MenuItemDef[][] = [[]];
    for (const item of list) {
      if (item === 'separator' || item.heading) groups.push([]);
      else groups[groups.length - 1].push(item);
    }
    return groups.filter((g) => g.length > 0);
  }

  it('gives every item in a group an icon or none, and none in a group with a check', () => {
    const offenders: string[] = [];
    const visit = (label: string, list: ReadonlyArray<MenuItemDef | 'separator'>): void => {
      for (const group of groupsOf(list)) {
        const names = group.map(labelOf);
        const withIcon = group.filter((i) => iconOf(i) !== undefined).map(labelOf);
        const checkable = group.some((i) => i.checked);
        if (checkable ? withIcon.length > 0 : withIcon.length > 0 && withIcon.length < group.length) {
          offenders.push(`${label}: [${names.join(', ')}] icons on [${withIcon.join(', ')}]`);
        }
      }
      for (const item of items(list)) if (item.submenu) visit(`${label} > ${labelOf(item)}`, item.submenu);
    };
    for (const m of defaultMenus(everything())) visit(m.labelKey, m.items);
    expect(offenders).toEqual([]);
  });
});
