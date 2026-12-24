// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Characterization of the command surface: for every command id and a fixed
 * set of tab situations, what `isEnabled` and `disabledReason` answer. The
 * snapshot is the behaviour the command layer had before it was restructured
 * (docs/proposals/structural-refactoring-plan.md, R0); any change to it must
 * be a deliberate, reviewed behaviour change.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, COMMAND_IDS as CATALOG_IDS, type CommandId, type UiPort } from '../../src/app/commands';
import { setLocale } from '../../src/app/i18n';
import { utf8 } from '../helpers';
import type { RsfDocument } from '../../src/core/workbook/rsf-document';

const COMMAND_IDS: readonly CommandId[] = [
  'file.new',
  'file.newCsv',
  'file.newTsv',
  'file.newJsonl',
  'file.newMarkdown',
  'file.newJson',
  'file.newYaml',
  'file.newText',
  'file.open',
  'file.openRecent',
  'file.importJsonTable',
  'file.reopen',
  'file.reopenAs',
  'file.toggleProtect',
  'file.save',
  'file.saveOptions',
  'file.reviewChanges',
  'file.print',
  'file.setPrintArea',
  'file.clearPrintArea',
  'file.closeTab',
  'file.encrypt',
  'drive.open',
  'drive.save',
  'drive.saveAs',
  'drive.signOut',
  'edit.undo',
  'edit.redo',
  'edit.cut',
  'edit.copy',
  'edit.copyScreenshot',
  'edit.copyAsMarkdown',
  'edit.copyAsMarkdownNoHeader',
  'edit.copyAsBacklog',
  'edit.copyAsBacklogHeaderRow',
  'edit.copyAsBacklogHeaderCol',
  'edit.paste',
  'edit.pasteValues',
  'edit.pasteFormats',
  'edit.insertDate',
  'edit.insertTime',
  'edit.insertCopiedCells',
  'edit.insertCopiedRows',
  'edit.insertCopiedCols',
  'edit.selectAll',
  'edit.revertCell',
  'edit.revertAll',
  'edit.fillDown',
  'edit.flashFill',
  'edit.moveRange',
  'search.find',
  'search.replace',
  'search.findNext',
  'search.findPrev',
  'search.goToCell',
  'sheet.convert',
  'sheet.insertRowAbove',
  'sheet.insertRowBelow',
  'sheet.deleteRows',
  'sheet.insertColLeft',
  'sheet.insertColRight',
  'sheet.deleteCols',
  'sheet.addRow',
  'sheet.addColumn',
  'sheet.autoFitCols',
  'sheet.filter',
  'sheet.filterClear',
  'sheet.headerFilter',
  'sheet.filterReapply',
  'sheet.filterByCell',
  'sheet.filterExcludeCell',
  'sheet.sort',
  'sheet.sortClear',
  'sheet.hideRows',
  'sheet.hideCols',
  'sheet.showRows',
  'sheet.showCols',
  'sheet.showAllHidden',
  'sheet.removeDuplicateRows',
  'sheet.removeLeadingNotes',
  'format.bold',
  'format.italic',
  'format.underline',
  'format.alignLeft',
  'format.alignCenter',
  'format.alignRight',
  'format.alignTop',
  'format.alignMiddle',
  'format.alignBottom',
  'format.mergeCells',
  'format.unmergeCells',
  'format.rowHeight',
  'format.textColor',
  'format.backgroundColor',
  'format.borders',
  'format.numberFormat',
  'format.conditionalFormatting',
  'format.clear',
  'format.font',
  'format.presetNumber',
  'format.presetCurrency',
  'format.presetPercent',
  'sheet.recalculate',
  'sheet.timezone',
  'sheet.displayLanguage',
  'sheet.versionHistory',
  'sheet.clearVersionHistory',
  'sheet.exportCsv',
  'sheet.exportTsv',
  'sheet.exportXlsx',
  'sheet.exportJson',
  'sheet.exportJsonl',
  'sheet.exportSheetText',
  'data.trimSpaces',
  'data.convertWidth',
  'data.changeCase',
  'data.removeLineBreaks',
  'data.zeroPad',
  'data.replaceInColumn',
  'data.saveSteps',
  'data.runSteps',
  'data.runStepsOnFiles',
  'data.runSqlQuery',
  'data.compareDiff',
  'data.pivotTable',
  'data.validation',
  'data.checkValidation',
  'data.checkCharacters',
  'data.checkImport',
  'data.comment',
  'insert.rectangle',
  'insert.ellipse',
  'insert.line',
  'insert.arrow',
  'insert.textBox',
  'insert.image',
  'insert.chart',
  'insert.table',
  'insert.link',
  'insert.openLink',
  'insert.removeLink',
  'insert.objectList',
  'object.bringToFront',
  'object.bringForward',
  'object.sendBackward',
  'object.sendToBack',
  'object.group',
  'object.ungroup',
  'object.alignLeft',
  'object.alignCenter',
  'object.alignRight',
  'object.alignTop',
  'object.alignMiddle',
  'object.alignBottom',
  'object.distributeHorizontally',
  'object.distributeVertically',
  'object.saveAsPng',
  'object.saveAsSvg',
  'object.delete',
  'worksheet.add',
  'worksheet.addPaper',
  'worksheet.addMarkdown',
  'worksheet.addJson',
  'worksheet.addYaml',
  'worksheet.addText',
  'worksheet.addCsv',
  'worksheet.addFromCsv',
  'worksheet.rename',
  'worksheet.tabColor',
  'worksheet.createFolder',
  'worksheet.newFolder',
  'worksheet.moveToFolder',
  'worksheet.duplicate',
  'worksheet.delete',
  'worksheet.moveLeft',
  'worksheet.moveRight',
  'worksheet.moveFirst',
  'worksheet.moveLast',
  'worksheet.hide',
  'worksheet.showHidden',
  'worksheet.next',
  'worksheet.prev',
  'worksheet.toggleLock',
  'view.typeColors',
  'view.wrap',
  'view.stickyFirstRow',
  'view.stickyFirstColumn',
  'view.freezeAtSelection',
  'view.commentsPanel',
  'view.fullscreen',
  'view.zoom.in',
  'view.zoom.out',
  'view.zoom.50',
  'view.zoom.75',
  'view.zoom.90',
  'view.zoom.100',
  'view.zoom.110',
  'view.zoom.125',
  'view.zoom.150',
  'view.zoom.200',
  'view.zoom.reset',
  'view.toolbar',
  'view.customizeToolbar',
  'view.customizeStatusBar',
  'view.sheetTabsVertical',
  'view.bandedRows',
  'view.gridlines',
  'view.highlightRow',
  'view.highlightCol',
  'view.sheetFont.bizUd',
  'view.sheetFont.ms',
  'view.sheetFont.mono',
  'view.sheetFont.bizUdp',
  'view.sheetFont.msP',
  'view.sheetFont.msUi',
  'view.sheetFont.meiryoUi',
  'view.sheetFont.yuGothicUi',
  'view.sheetFont.hiragino',
  'view.sheetFont.notoSansJp',
  'view.sheetFont.system',
  'app.settings',
  'app.findAction',
  'help.gettingStarted',
  'help.sampleBudget',
  'help.sampleNotes',
  'help.formula',
  'help.terms',
  'help.shortcuts',
  'markdown.formatted',
  'markdown.source',
  'markdown.blockKind',
  'markdown.bulletList',
  'markdown.code',
  'markdown.link',
  'markdown.table',
  'markdown.theme.standard',
  'markdown.theme.compact',
  'markdown.theme.docs',
  'markdown.theme.book',
  'markdown.theme.contrast',
  'markdown.themeEditor',
  'markdown.exportTheme',
  'markdown.importTheme',
  'source.format',
  'source.checkSyntax',
  'source.autoFormat',
  'view.preview',
  'tab.moveLeft',
  'tab.moveRight',
  'tab.moveFirst',
  'tab.moveLast',
  'help.about',
];

function inertUi(): UiPort {
  return new Proxy({} as UiPort, { get: () => vi.fn(async () => null) });
}

type Situation = 'none' | 'csv' | 'csvReadOnly' | 'rsf' | 'rsfMarkdown' | 'rsfPaper' | 'rsfShapePicked';

async function build(situation: Situation): Promise<Commands> {
  const state = new AppState();
  const commands = new Commands(state, inertUi(), document);
  if (situation === 'csv' || situation === 'csvReadOnly') {
    const bytes = utf8('a,b\n1,2\n');
    await commands.openFiles([{ name: 'a.csv', bytes, handle: null, size: bytes.length }]);
    if (situation === 'csvReadOnly') state.setReadOnly(state.activeTab!, true);
  } else if (situation !== 'none') {
    await commands.run('file.new');
    const tab = state.activeTab!;
    if (situation === 'rsfMarkdown') state.addMarkdownSheet(tab, 'Notes');
    if (situation === 'rsfPaper') state.addPaperSheet(tab, 'Paper');
    if (situation === 'rsfShapePicked') {
      await commands.run('insert.rectangle');
      const doc = tab.doc as RsfDocument;
      state.objectSelection.select(tab, [doc.objects[0].id]);
    }
  }
  return commands;
}

describe('command surface (characterization)', () => {
  it('lists every CommandId exactly once', () => {
    expect([...COMMAND_IDS].sort()).toEqual([...CATALOG_IDS].sort());
  });

  for (const situation of [
    'none',
    'csv',
    'csvReadOnly',
    'rsf',
    'rsfMarkdown',
    'rsfPaper',
    'rsfShapePicked',
  ] as const) {
    it(`enablement and disabled reasons: ${situation}`, async () => {
      setLocale('en');
      const commands = await build(situation);
      const table: Record<string, string> = {};
      for (const id of COMMAND_IDS) {
        const reason = commands.disabledReason(id);
        table[id] = commands.isEnabled(id) ? 'enabled' : `disabled${reason === null ? '' : `: ${reason}`}`;
      }
      expect(table).toMatchSnapshot();
    });
  }
});
