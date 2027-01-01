// SPDX-License-Identifier: MIT
/**
 * Comparing two files: from files dropped together, from the file chooser, or
 * from open tabs. The comparison stands in a tab of its own (`Comparison`) and
 * changes neither file.
 */
import { decideOrder, type OrderReason } from '../../../core/compare/file-order';
import { isCsv, isWorkbook } from '../../../core/editor-document';
import { DEFAULT_CSV_EXPORT_OPTIONS, encodeCsvExport } from '../../../core/interchange/csv-export';
import { tableFileBaseName, workbookFileBaseName } from '../../../core/interchange/open-kind';
import { textFileBaseName } from '../../../core/interchange/text-file';
import { writeClipboard } from '../../clipboard-write';
import { readFileObject, type OpenedFile } from '../../file-access';
import { t } from '../../i18n';
import { openFailedText } from '../../open-failure';
import type { CompareFileChoice } from '../../ports/compare-port';
import type { GridActionsPort } from '../../ports/grid-actions-port';
import type { UiPort } from '../../ports/ui-port';
import { getMaxFileSize } from '../../settings';
import type { AppState, Tab } from '../../state';
import {
  comparedDocument,
  comparedName,
  type ComparedFile,
  type CompareSide,
  type Comparison,
} from '../../state/comparisons';
import type { FileIoCommands } from '../file-io';
import { pickToOpen } from '../shared';
import { writeCopy } from '../write-file';

import { sharedWays } from './content';
import { differenceRows } from './export';
import { loadToCompare, readAsText } from './load';
import { makeComparisonRecord } from './record';
import type { CompareRequest, CompareResult } from './run';
import { comparisonText } from './wording';

function fromTab(tab: Tab): ComparedFile {
  return { tab, loaded: null, sheetId: isWorkbook(tab.doc) ? tab.doc.activeSheetId : null, read: null };
}

/** When the file was last changed on the device, or null when that is not known. */
function lastModified(file: ComparedFile): number | null {
  const stamp = file.tab ? file.tab.diskStamp : file.loaded?.file.stamp;
  return stamp?.lastModified ?? null;
}

export class CompareCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: UiPort,
    private readonly dom: Document,
    private readonly fileIo: FileIoCommands,
    /** The grid, which shows the row of a change in its file, and takes what is typed before the comparison is shown. */
    private readonly grid: () => GridActionsPort | null,
    /** Save a file as File > Save does. */
    private readonly save: (tab: Tab) => Promise<unknown>,
  ) {}

  /** Data > Compare Two Files…: pick an open file or one from the device for each side. */
  async choose(): Promise<void> {
    const { tabs, activeTab } = this.state;
    const other = tabs.filter((tab) => tab !== activeTab).pop();
    const chosen = await this.ui.chooseFilesToCompare({
      tabs: tabs.map(({ id, name }) => ({ id, name })),
      left: other?.id ?? null,
      right: activeTab?.id ?? null,
      pickFiles: () => pickToOpen(this.dom, this.ui),
    });
    if (!chosen) {
      return;
    }
    const left = await this.resolve(chosen.left);
    const right = left && (await this.resolve(chosen.right));
    if (left && right) {
      this.open(left, right);
    }
  }

  /**
   * Compare two files dropped on the window, the earlier one on the left. Not
   * every browser tells how many there are before the drop, so another number
   * can come: those are opened, and a single one is told what is missing.
   */
  async compareDropped(files: File[], handles: Array<FileSystemFileHandle | null>): Promise<void> {
    if (files.length !== 2) {
      await this.fileIo.openDroppedFiles(files, handles);
      if (files.length === 1) {
        this.ui.notify(t('notify.compareOneFile', { name: files[0].name }), 'info');
      }
      return;
    }
    const [a, b] = await this.read(files, handles);
    const first = a && (await this.resolve({ file: a }));
    const second = first && b && (await this.resolve({ file: b }));
    if (first && second) {
      this.openInOrder(first, second);
    }
  }

  /** Compare a file dropped on the window with the file in front. */
  async compareWithActive(file: File, handle: FileSystemFileHandle | null): Promise<void> {
    const tab = this.state.activeTab;
    const [read] = await this.read([file], [handle]);
    const dropped = read && (await this.resolve({ file: read }));
    if (tab && dropped) {
      this.openInOrder(fromTab(tab), dropped);
    }
  }

  /** Compare a text file as it was last opened or saved with what its tab holds now. */
  compareWithSaved(tab: Tab): void {
    if (!tab.textFile) {
      return;
    }
    const { kind, savedBytes: bytes } = tab.textFile;
    const base = textFileBaseName(tab.name);
    const name = `${t('compare.savedCopy', { name: base })}${tab.name.slice(base.length)}`;
    const loaded = readAsText({ name, bytes, handle: null, size: bytes.length }, kind);
    this.open({ tab: null, loaded, sheetId: loaded.doc.activeSheetId, read: null }, fromTab(tab));
  }

  /**
   * Show one of the compared files in its own tab, at `row` where it has one.
   * A file that was only read to be compared is opened now, as File > Open does.
   */
  async showFile(comparison: Comparison, side: CompareSide, row: number | null): Promise<void> {
    const file = comparison[side];
    if (file.tab) {
      this.state.closedTab.restore(file.tab);
    } else if (file.loaded) {
      const before = new Set(this.state.tabs);
      await this.fileIo.openFiles([file.loaded.file]);
      // Not the tab in front: the user may have turned to another file, or chosen not to open this one.
      const tab =
        (await this.fileIo.opening.findExistingTab(file.loaded.file)) ??
        this.state.tabs.find((candidate) => !before.has(candidate));
      if (!tab) {
        return;
      }
      const sheet = isWorkbook(file.loaded.doc) ? file.loaded.doc.sheetById(file.sheetId ?? '') : null;
      file.tab = tab;
      file.loaded = null;
      // The same content under another document: nothing to compare again.
      file.read = tab.doc.isDirty ? file.read : { doc: tab.doc, revision: tab.doc.revisionCounter };
      file.sheetId = isWorkbook(tab.doc) ? (tab.doc.sheetByName(sheet?.name ?? '')?.id ?? null) : null;
    }
    const tab = file.tab;
    if (tab && isWorkbook(tab.doc) && file.sheetId !== null) {
      this.state.setActiveSheet(tab, file.sheetId);
    }
    const isTable = tab !== null && (isCsv(tab.doc) || tab.doc.activeSheet.kind === 'grid');
    if (row !== null && isTable) {
      this.grid()?.goToCell(row, 0);
    }
  }

  /** Save the differences as a CSV file (never the compared files). */
  async exportCsv(comparison: Comparison, result: CompareResult): Promise<void> {
    const encoded = encodeCsvExport(differenceRows(result), ',', DEFAULT_CSV_EXPORT_OPTIONS);
    if (!encoded.ok) {
      return; // unreachable for UTF-8, kept for type-safety with encodeCsvExport's signature
    }
    const name = `${tableFileBaseName(workbookFileBaseName(comparedName(comparison.right)))}-diff.csv`;
    const written = await writeCopy(
      { dom: this.dom, ui: this.ui },
      { name, bytes: encoded.bytes, of: 'export' },
      'csv',
    );
    if (written) {
      const key = written.mode === 'overwrite' ? 'compare.exported' : 'compare.exportedDownload';
      this.ui.notify(t(key, { name: written.name }), 'info');
    }
  }

  /** Put the result on the clipboard as text for a mail or a chat, without any value of the files. */
  async copyAsText(comparison: Comparison, result: CompareResult): Promise<void> {
    try {
      await writeClipboard(this.dom, comparisonText(comparison, result));
      this.ui.notify(t('compare.copied'), 'info');
    } catch {
      this.ui.notify(t('compare.copyFailed'), 'error');
    }
  }

  /** Make a change record of two compared tables: their differences and the hash of each file, in one HTML file. */
  async makeRecord(comparison: Comparison, request: CompareRequest): Promise<void> {
    this.grid()?.commitTyping();
    await makeComparisonRecord({ ui: this.ui, dom: this.dom, save: this.save }, comparison, request);
  }

  private async read(files: File[], handles: Array<FileSystemFileHandle | null>): Promise<OpenedFile[]> {
    const read: OpenedFile[] = [];
    for (const [i, file] of files.entries()) {
      try {
        read.push(await readFileObject(file, handles[i] ?? null, getMaxFileSize()));
      } catch (err) {
        this.ui.notify(openFailedText(file.name, err), 'error');
      }
    }
    return read;
  }

  private async resolve(choice: CompareFileChoice): Promise<ComparedFile | null> {
    if ('tabId' in choice) {
      const tab = this.state.tabs.find((candidate) => candidate.id === choice.tabId);
      return tab ? fromTab(tab) : null;
    }
    const loaded = await loadToCompare(this.fileIo, choice.file);
    return loaded
      ? {
          tab: null,
          loaded,
          sheetId: isWorkbook(loaded.doc) ? loaded.doc.activeSheetId : null,
          read: null,
        }
      : null;
  }

  private openInOrder(a: ComparedFile, b: ComparedFile): void {
    const { swap, reason } = decideOrder(
      { name: comparedName(a), lastModified: lastModified(a) },
      { name: comparedName(b), lastModified: lastModified(b) },
    );
    const [left, right] = swap ? [b, a] : [a, b];
    this.open(left, right, reason);
  }

  /** Open the comparison, unless one file is a table and the other a text. */
  private open(left: ComparedFile, right: ComparedFile, orderedBy: OrderReason | null = null): void {
    pairSheets(left, right);
    if (sharedWays(left, right).length === 0) {
      const names = { left: comparedName(left), right: comparedName(right) };
      this.ui.notify(t('notify.compareTableAndText', names), 'warn');
      return;
    }
    this.grid()?.commitTyping(); // reading the files may have taken a while
    this.state.comparisons.open(left, right, orderedBy);
  }
}

/** Compare worksheets of the same name, when the right workbook has one like the left's. */
function pairSheets(left: ComparedFile, right: ComparedFile): void {
  const a = comparedDocument(left);
  const b = comparedDocument(right);
  if (isWorkbook(a) && isWorkbook(b)) {
    const twin = b.sheetByName(a.sheetById(left.sheetId ?? '')?.name ?? '');
    if (twin) right.sheetId = twin.id;
  }
}
