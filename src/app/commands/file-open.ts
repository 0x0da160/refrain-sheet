// SPDX-License-Identifier: MIT
/**
 * Opening files — picked, dropped, recent, and reopened with other options —
 * and turning each supported format (CSV-like text, JSON Lines, .rsf, .xlsx, and
 * the Markdown/JSON/YAML/text files that open in an editor) into a tab. A file whose
 * name and content do not say what it is is opened as the kind the user picks.
 * Validation problems are shown before anything opens; a file already open in
 * another tab is activated instead of opened twice. A document tab can also be
 * reopened as another kind (see `reopenAs`).
 */
import { isMinimalEdition } from '../edition';
import { isCsv, isDelimitedFile, isWorkbook, type EditorDocument } from '../../core/editor-document';
import { initCsvEngine } from '../../core/csv/engine';
import type { EncodingDetection } from '../../core/csv/encoding';
import {
  decodeTextFile,
  textFileKindOf,
  type TextFileFormat,
  type TextFileKind,
} from '../../core/interchange/text-file';
import {
  isJsonlName,
  sniffContentKind,
  sniffWorkbookKind,
  tableFileBaseName,
  type OpenAsKind,
} from '../../core/interchange/open-kind';
import { isRsfEncryptedContainer, type RsfEncryptionSession } from '../../core/rsf/encryption';
import { isValidSheetName } from '../../core/formula';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { memoryToOpen } from '../../core/csv/memory-use';
import { MAX_WORKSHEETS, RsfDocument, RSF_EXTENSION, RSF_LEGACY_EXTENSION } from '../../core/rsf/document';
import { validateDocument } from '../../core/csv/validation';
import { parseJsonWorkbook, type JsonImportError } from '../../core/interchange/json-import';
import type { Tab } from '../state';
import { defaultSheetName } from '../state/defaults';
import { isSameEntry, readFileObject, type OpenedFile } from '../file-access';
import { isOpenInAnotherTab } from '../open-elsewhere';
import { openFailedText } from '../open-failure';
import {
  clearRecentFiles,
  ensureReadPermission,
  listRecentFiles,
  recordRecentFile,
  removeRecentFile,
} from '../recent-files';
import { clearRecentDriveFiles, listRecentDriveFiles } from '../recent-drive-files';
import { getLocale, t } from '../i18n';
import { getAutoFitOnOpen, getMaxFileSize } from '../settings';
import {
  CSV_EXTENSION,
  TSV_EXTENSION,
  XLSX_EXTENSION,
  fromFile,
  isGridSurface,
  LARGE_OPEN_BYTES,
  warnProtectedAndOfferUnlock,
  withBusyIfLarge,
} from './shared';
import { mayOpenCsv } from './csv/large-open';
import { readCsvFile } from './csv/read-file';
import { loadRecords } from './jsonl-open';
import { betweenSaves } from './one-save';
import { csvRows, sheetNameBase } from './tab-as-sheet';
import { showXlsx } from './xlsx-open';
import { showRsfInvalid, unlockEncryptedRsf, type LoadedRsf } from './rsf-io';

import type { FileIoCommands } from './file-io';
import type { RecentFileChoice } from '../ports/ui-port';

const JSON_EXTENSION = '.json';

/** The kind a file opens as: the XLSX importer, or one of the kinds in {@link OpenAsKind}. */
export type OpenChoice = 'xlsx' | OpenAsKind;

/** A document made from a file's bytes as one kind, not yet in a tab. */
interface LoadedDocument {
  doc: EditorDocument;
  /** For a plain-text file, how its bytes are laid out (see `TextFileFormat`); null otherwise. */
  textFile: TextFileFormat | null;
  /** The keys of an encrypted `.rsf` file, so its saves stay encrypted; null otherwise. */
  encryption: RsfEncryptionSession | null;
}

/**
 * The kind a file opens as from its name alone, or null when the name does not
 * say (then its content, or the user, decides; see `FileOpening.choiceFor`).
 */
export function kindOfName(name: string): Exclude<OpenAsKind, 'jsonTable'> | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(RSF_EXTENSION) || lower.endsWith(RSF_LEGACY_EXTENSION)) {
    return 'rsf';
  }
  if (lower.endsWith(CSV_EXTENSION) || lower.endsWith(TSV_EXTENSION)) {
    return 'csv';
  }
  return isJsonlName(name) ? 'jsonl' : textFileKindOf(name);
}

/** Opens a Drive file from File > Open Recent… again (`DriveIoCommands.reopen`). */
export interface RecentDriveOpener {
  reopen(fileId: string, name: string): Promise<void>;
}

/** Marks a Drive row's id in the recent list, apart from the ids of files on this device. */
const DRIVE_ID_PREFIX = 'drive:';

export class FileOpening {
  /** Settles once the files that are being opened are open, or could not be opened. */
  private opening: Promise<unknown> = Promise.resolve();

  constructor(private readonly core: FileIoCommands) {}

  /**
   * Auto-fit every column of a freshly opened tab, when the "auto-fit on
   * open" preference is enabled. Skipped when the tab already carries
   * column-width metadata (an RSF worksheet resized and saved by the user) —
   * an explicit prior choice always wins over the app default, matching
   * `getWrapCells` and the app zoom preference.
   */
  async autoFitOnOpen(tab: Tab): Promise<void> {
    if (!getAutoFitOnOpen() || tab.colWidths.length > 0 || !isGridSurface(tab)) {
      return;
    }
    await this.core.gridActions()?.autoFitAllColumns(tab);
  }

  /**
   * Open picked or dropped files. Every entry point (menu, shortcut, drop)
   * funnels through here. A large file takes a while: what is opened meanwhile
   * comes after it, and the same file again is then found in its tab.
   */
  openFiles(files: OpenedFile[]): Promise<void> {
    const opened = this.opening.then(() => this.openInTurn(files));
    this.opening = opened.catch(() => undefined);
    return opened;
  }

  private async openInTurn(files: OpenedFile[]): Promise<void> {
    for (const file of files) {
      await this.openFile(file);
      // Only a file opened through the File System Access API can be read
      // again later, so only those join File > Open Recent (#598).
      if (file.handle && !file.tooLarge) {
        await recordRecentFile(file.handle, file.name);
      }
    }
  }

  /**
   * File > Open Recent…: lists the recently opened files and opens the one
   * picked, asking the browser for read permission again first (a stored
   * handle loses it when the page reloads). A file that has since been
   * moved or deleted is reported and dropped from the list. The dialog can
   * also clear the whole list.
   *
   * `drive` (the hosted build with Google Drive) adds the Drive files this
   * browser opened or saved, listed apart from the files on this device and
   * opened again through it.
   */
  async openRecent(drive: RecentDriveOpener | null = null): Promise<void> {
    const choices = await this.recentChoices(drive !== null);
    if (choices.length === 0) {
      this.core.ui.notify(t(drive ? 'notify.recentEmptyDrive' : 'notify.recentEmpty'), 'info');
      return;
    }
    const choice = await this.core.ui.chooseRecentFile(choices);
    if (choice === null) {
      return;
    }
    if (choice === 'clear') {
      await clearRecentFiles();
      clearRecentDriveFiles();
      this.core.ui.notify(t('notify.recentCleared'), 'info');
      return;
    }
    await this.openRecentChoice(choice, drive);
  }

  /**
   * The recently opened files, newest first within each place: those on
   * this device, then (with `withDrive`) the Drive files this browser
   * opened or saved. The home screen lists the first few of these.
   */
  async recentChoices(withDrive: boolean): Promise<RecentFileChoice[]> {
    const entries = await listRecentFiles();
    const driveEntries = withDrive ? listRecentDriveFiles() : [];
    return [
      ...entries.map((entry) => ({
        id: entry.id,
        name: entry.name,
        openedAt: entry.openedAt,
        where: 'device' as const,
      })),
      ...driveEntries.map((entry) => ({
        id: `${DRIVE_ID_PREFIX}${entry.fileId}`,
        name: entry.name,
        openedAt: entry.openedAt,
        where: 'drive' as const,
      })),
    ];
  }

  /**
   * Open one recent file by its {@link recentChoices} id, asking the browser
   * for read permission again first (a stored handle loses it when the page
   * reloads). A file that has since been moved or deleted is reported and
   * dropped from the list.
   */
  async openRecentChoice(id: string, drive: RecentDriveOpener | null): Promise<void> {
    if (id.startsWith(DRIVE_ID_PREFIX)) {
      const fileId = id.slice(DRIVE_ID_PREFIX.length);
      const driveEntry = drive ? listRecentDriveFiles().find((e) => e.fileId === fileId) : undefined;
      if (drive && driveEntry) {
        await drive.reopen(driveEntry.fileId, driveEntry.name);
      }
      return;
    }
    const entry = (await listRecentFiles()).find((e) => e.id === id);
    if (!entry) {
      return;
    }
    if (!(await ensureReadPermission(entry.handle))) {
      this.core.ui.notify(t('notify.recentPermissionDenied', { name: entry.name }), 'warn');
      return;
    }
    let file: File;
    try {
      file = await entry.handle.getFile();
    } catch {
      await removeRecentFile(entry.id);
      this.core.ui.notify(t('notify.recentMissing', { name: entry.name }), 'warn');
      return;
    }
    const opened = await readFileObject(file, entry.handle, getMaxFileSize());
    await this.openFiles([opened]);
  }

  async openDroppedFiles(fileList: File[], handles: Array<FileSystemFileHandle | null>): Promise<void> {
    const files: OpenedFile[] = [];
    const maxSize = getMaxFileSize();
    for (let i = 0; i < fileList.length; i++) {
      try {
        files.push(await readFileObject(fileList[i], handles[i] ?? null, maxSize));
      } catch (err) {
        this.core.ui.notify(openFailedText(fileList[i].name, err), 'error');
      }
    }
    await this.openFiles(files);
  }

  /** Report a file over the size limit; true when it must not be opened. */
  async refuseTooLarge(file: OpenedFile): Promise<boolean> {
    if (!file.tooLarge && file.size <= getMaxFileSize()) {
      return false;
    }
    await this.core.ui.showMessage(
      t('dialog.tooLarge.title'),
      t('dialog.tooLarge.message', {
        name: file.name,
        size: Math.ceil(file.size / (1024 * 1024)),
        limit: Math.round(getMaxFileSize() / (1024 * 1024)),
      }),
    );
    return true;
  }

  /**
   * The CSV-only edition opens CSV and plain text as a table and turns away
   * workbooks (`.rsf`, `.xlsx`) and Markdown, JSON, JSON Lines and YAML files,
   * saying so.
   * True when `file` was turned away.
   */
  private refuseInMinimal(file: OpenedFile): boolean {
    const lower = file.name.toLowerCase();
    const kind = textFileKindOf(file.name);
    const workbook = [RSF_EXTENSION, RSF_LEGACY_EXTENSION, XLSX_EXTENSION].some((ext) => lower.endsWith(ext));
    if (!workbook && !isJsonlName(lower) && (kind === null || kind === 'text')) {
      return false;
    }
    this.core.ui.notify(t('notify.minimalCsvOnly', { name: file.name }), 'error');
    return true;
  }

  private async openFile(file: OpenedFile): Promise<void> {
    if (await this.refuseTooLarge(file)) {
      return;
    }
    if (isMinimalEdition() && this.refuseInMinimal(file)) {
      return;
    }
    const choice = await this.choiceFor(file);
    if (choice === null || (await this.alreadyOpen(file))) {
      return;
    }
    if (choice === 'csv' && !(await mayOpenCsv(this.core, file))) {
      return;
    }
    try {
      await this.openAs(file, choice);
    } catch (err) {
      this.core.ui.notify(openFailedText(file.name, err), 'error');
    }
  }

  /**
   * The kind a file opens as. Its name decides when it names a kind the app
   * knows. Otherwise its content decides when the content says what the file
   * is (an RSF file, an XLSX workbook, a JSON document). Otherwise the user
   * picks, and null means the pick was cancelled. The CSV-only edition has one
   * kind to open as, so it never asks.
   */
  private async choiceFor(file: OpenedFile): Promise<OpenChoice | null> {
    if (file.name.toLowerCase().endsWith(XLSX_EXTENSION)) {
      return 'xlsx';
    }
    if (isMinimalEdition()) {
      return 'csv';
    }
    const named = kindOfName(file.name);
    if (named !== null) {
      return named;
    }
    const content = sniffContentKind(file.bytes);
    if (content !== null) {
      return content;
    }
    return this.core.ui.chooseFileType(file.name, 'open');
  }

  /** Open `file` as `kind` in a new tab, even when a tab already shows it. */
  async openAs(file: OpenedFile, kind: OpenChoice): Promise<void> {
    switch (kind) {
      case 'xlsx':
        await showXlsx(this.core, file);
        return;
      case 'csv':
        await this.openCsvFile(file);
        return;
      case 'jsonl':
      case 'jsonTable':
        await this.openRecordsFile(file, kind);
        return;
      case 'rsf':
        await this.openRsfFile(file);
        return;
      default:
        await this.openTextFile(file, kind);
    }
  }

  private async openCsvFile(file: OpenedFile): Promise<void> {
    const doc = await this.loadCsv(file);
    if (doc) {
      await this.openTable(file, doc);
    }
  }

  private async openTable(file: OpenedFile, doc: LosslessDocument): Promise<void> {
    await this.autoFitOnOpen(this.core.show(file.name, doc, file.handle, fromFile(file)));
  }

  /** Open a JSON Lines file or a JSON array as a table, or as text, saying why, when a part of it cannot be a row. */
  private async openRecordsFile(file: OpenedFile, kind: 'jsonl' | 'jsonTable'): Promise<void> {
    const read = await loadRecords(this.core.ui, file, kind === 'jsonl' ? 'jsonl' : 'json');
    if (read.ok) {
      await this.openTable(file, read.doc);
      return;
    }
    await this.openTextFile(file, kind === 'jsonl' ? 'text' : 'json');
    this.core.ui.notify(t('notify.jsonlOpenedAsText', { name: file.name, reason: read.reason }), 'warn');
  }

  /**
   * A CSV document from `file`'s bytes, or null when they could not be read, or the user stopped that or
   * declines the problems found in them (the reason is shown first).
   */
  private async loadCsv(file: OpenedFile): Promise<LosslessDocument | null> {
    const doc = await this.readCsv(file);
    if (doc && doc.diagnostics.length > 0) {
      const openAnyway = await this.core.ui.confirmValidation(file.name, validateDocument(doc));
      if (!openAnyway) {
        return null;
      }
    }
    return doc;
  }

  /** {@link loadCsv} without the question about the problems in the file. */
  private async readCsv(file: OpenedFile): Promise<LosslessDocument | null> {
    let read: Awaited<ReturnType<typeof readCsvFile>>;
    try {
      read = await readCsvFile(this.core.ui, file);
    } catch (err) {
      const text = openFailedText(file.name, err, () => memoryToOpen(file.bytes));
      this.core.ui.notify(text, 'error');
      return null;
    }
    if (read) {
      await this.warnAboutEncoding(file, read.detection);
    }
    return read?.doc ?? null;
  }

  private async openRsfFile(file: OpenedFile): Promise<void> {
    const loaded = await this.loadRsf(file);
    if (!loaded) {
      return;
    }
    this.core.show(file.name, loaded.doc, file.handle, {
      ...fromFile(file),
      rsfSaveExplained: true, // opened as a spreadsheet file; no explanation needed
      encryption: loaded.encryption, // an encrypted file's saves stay encrypted
    });
    // No auto-fit: an RSF workbook's worksheets keep the widths they were
    // saved with, and fitting them to content gave unintended widths.
  }

  /**
   * A workbook from `file`'s `.rsf` bytes, or null when they are not a valid RSF
   * file, or an encrypted file is not unlocked (the reason is shown). Its keys
   * come back too, so a later save seals the file under them.
   */
  async loadRsf(file: OpenedFile): Promise<LoadedRsf | null> {
    if (isRsfEncryptedContainer(file.bytes)) {
      return unlockEncryptedRsf(this.core.ui, file);
    }
    const result = await withBusyIfLarge(
      file.size > LARGE_OPEN_BYTES,
      this.core.ui,
      t('loading.opening', { name: file.name }),
      async () => {
        await initCsvEngine(); // reading a compressed Zstandard frame needs the WASM codec
        return RsfDocument.fromBytes(file.bytes, file.name);
      },
    );
    if (!result.ok) {
      await showRsfInvalid(this.core.ui, file.name, result.error);
      return null;
    }
    if (result.doc.filterDropped) {
      // The container carried filter metadata that failed validation; it was
      // ignored (never guessed at) and the sheet itself loaded normally.
      this.core.ui.notify(t('notify.filterDropped', { name: file.name }), 'warn');
    }
    return { doc: result.doc, encryption: null };
  }

  /**
   * Tell the user when a text file's encoding is outside the supported range
   * or could not be told apart with confidence (the file still opens).
   */
  private async warnAboutEncoding(file: OpenedFile, detection: EncodingDetection): Promise<void> {
    if (detection.unsupportedCandidate) {
      await this.core.ui.showMessage(
        t('dialog.unsupported.title'),
        t('dialog.unsupported.message', {
          name: file.name,
          candidate: detection.unsupportedCandidate,
          encoding: t(`encoding.${detection.encoding}`),
        }),
      );
    } else if (detection.uncertain) {
      await this.core.ui.showMessage(
        t('dialog.unsupported.title'),
        t('dialog.uncertain.message', { name: file.name }),
      );
    }
  }

  /**
   * Open a Markdown, JSON, YAML, or text file in its editor: one worksheet of
   * that kind holding the file's text. The tab keeps the file's handle and
   * name, and remembers its encoding, BOM, and line endings, so Save writes
   * the text back into the same file (see `FileIoCommands.save`).
   */
  private async openTextFile(file: OpenedFile, kind: TextFileKind): Promise<void> {
    const { doc, textFile } = await this.loadText(file, kind);
    this.core.show(file.name, doc, file.handle, { ...fromFile(file), textFile });
  }

  /** A plain-text file's document (one worksheet of `kind`), and how its bytes are laid out. */
  private async loadText(
    file: OpenedFile,
    kind: TextFileKind,
  ): Promise<{ doc: RsfDocument; textFile: TextFileFormat }> {
    const { text, format, detection } = decodeTextFile(file.bytes, kind);
    await this.warnAboutEncoding(file, detection);
    const base = sheetNameBase(file.name);
    const sheetName = base && isValidSheetName(base) ? base : defaultSheetName();
    const doc = RsfDocument.fromSourceText(file.name, kind, text, sheetName, getLocale());
    return { doc, textFile: format };
  }

  /**
   * File > Import JSON as Table…: pick `.json` files and import each as a
   * table (a `.json` file opened the ordinary way opens in the JSON editor).
   */
  async importJsonTables(files: OpenedFile[]): Promise<void> {
    for (const file of files) {
      if (!(await this.refuseTooLarge(file))) {
        await this.importJsonTable(file);
      }
    }
  }

  /**
   * Import a `.json` file as a table: always a new `.rsf` tab, never a
   * matching handle, since a `.json` file is never the save target for the
   * resulting document. Only a top-level array
   * of flat (non-nested) objects is supported (see `parseJsonWorkbook`);
   * row 1 holds the keys, and columns are the union of every object's keys,
   * in first-seen order.
   */
  private async importJsonTable(file: OpenedFile): Promise<void> {
    const result = await withBusyIfLarge(
      file.size > LARGE_OPEN_BYTES,
      this.core.ui,
      t('loading.opening', { name: file.name }),
      () => parseJsonWorkbook(file.bytes),
    );
    if (!result.ok) {
      const reasonKey: Record<JsonImportError, string> = {
        'invalid-json': 'dialog.jsonInvalid.invalidJson',
        'not-an-array': 'dialog.jsonInvalid.notAnArray',
        'empty-array': 'dialog.jsonInvalid.emptyArray',
        'not-flat-object': 'dialog.jsonInvalid.notFlatObject',
        'too-large': 'dialog.jsonInvalid.tooLarge',
      };
      await this.core.ui.showMessage(
        t('dialog.jsonInvalid.title'),
        t('dialog.jsonInvalid.message', { name: file.name, reason: t(reasonKey[result.error]) }),
        'jsonTable',
      );
      return;
    }
    const base = file.name.toLowerCase().endsWith(JSON_EXTENSION)
      ? file.name.slice(0, -JSON_EXTENSION.length)
      : file.name;
    const name = `${base}${RSF_EXTENSION}`;
    const doc = RsfDocument.fromValues(
      name,
      ',',
      result.rows,
      result.columnCount,
      defaultSheetName(),
      getLocale(),
    );
    doc.markUnsaved();
    // Opened as a spreadsheet file; what saving it means needs no explanation.
    const tab = this.core.show(name, doc, null, { rsfSaveExplained: true });
    this.core.ui.notify(t('notify.jsonImported', { name }), 'info');
    await this.autoFitOnOpen(tab);
  }

  /**
   * Sheet > Add Sheet from CSV File…: add each picked CSV file to `tab`'s
   * workbook as a new sheet after the active one, named after the file, also
   * when the user goes to another tab meanwhile. The file is read with the
   * same encoding detection as opening it; the file itself is only read,
   * never linked to the workbook.
   */
  async addCsvSheets(tab: Tab, files: OpenedFile[]): Promise<void> {
    const { doc } = tab;
    if (!isWorkbook(doc)) {
      return;
    }
    for (const file of files) {
      if (doc.sheetCount >= MAX_WORKSHEETS) {
        this.core.ui.notify(t('notify.sheetLimit', { max: MAX_WORKSHEETS }), 'warn');
        return;
      }
      if (await this.refuseTooLarge(file)) {
        continue;
      }
      const csv = await this.readCsv(file);
      if (!csv) {
        continue;
      }
      if (tab.doc !== doc || !this.core.state.tabs.includes(tab)) {
        return; // closed, or replaced by another document, while the file was read
      }
      if (this.core.state.activeTab === tab) {
        this.core.gridActions()?.commitTyping();
      }
      const base = tableFileBaseName(file.name).trim();
      const name = doc.uniqueSheetName(base && isValidSheetName(base) ? base : defaultSheetName());
      const sheet = this.core.state.addSheetFromValues(tab, name, csvRows(csv));
      if (sheet) {
        this.core.ui.notify(t('notify.csvSheetAdded', { name: sheet.name, file: file.name }), 'info');
      }
    }
  }

  /**
   * A file that is already open is never opened a second time, so two
   * copies cannot overwrite each other's saves. Open in this window: switch
   * to its tab. Open in another browser tab of the app: say so and stop.
   * (JSON tables are imported into new, unsaved files and never hold the
   * original, so they are not checked.)
   */
  private async alreadyOpen(file: OpenedFile): Promise<boolean> {
    const existing = await this.findExistingTab(file);
    if (existing) {
      existing.drive = file.drive ?? existing.drive; // Drive may count the same content as a newer version
      this.core.gridActions()?.commitTyping();
      this.core.state.activateTab(existing.id);
      this.core.ui.notify(t('notify.sameFile', { name: file.name }), 'info');
      return true;
    }
    if (file.handle && (await isOpenInAnotherTab(file.handle))) {
      this.core.ui.notify(t('notify.openInAnotherTab', { name: file.name }), 'warn');
      return true;
    }
    return false;
  }

  /**
   * The tab that shows `file`. Where a file is decides when that is known of
   * both; otherwise the same name and content do. A file on Google Drive that
   * has other content by now opens in a second tab.
   */
  async findExistingTab(file: OpenedFile): Promise<Tab | null> {
    const { state } = this.core;
    const others = new Set<Tab>();
    for (const tab of state.tabs) {
      const isSame = file.handle && tab.handle ? await isSameEntry(file.handle, tab.handle) : null;
      if (isSame) {
        return tab;
      }
      if (isSame === false || file.drive?.fileId !== tab.drive?.fileId) {
        others.add(tab);
      }
    }
    return state.findTabForFile(file.name, file.bytes, others);
  }

  async reopen(tab: Tab): Promise<void> {
    if (!isDelimitedFile(tab.doc)) {
      return;
    }
    // The reopen dialog itself warns that unsaved edits are discarded and
    // deleted rows come back: the original bytes are read again.
    const choice = await this.core.ui.chooseReopen(tab);
    if (!choice) {
      return;
    }
    const doc = await betweenSaves(this.core.ui, tab, async () => {
      const read = isDelimitedFile(tab.doc) ? tab.doc.reinterpret(choice) : null;
      if (read) {
        this.core.state.setBaseline(tab, read);
      }
      return read;
    });
    if (doc && doc.diagnostics.length > 0) {
      await this.core.ui.confirmValidation(tab.name, validateDocument(doc));
    }
  }

  /**
   * File > Reopen as…: read the tab's file again as a kind the user picks, as
   * Reopen with Encoding does for a CSV. The file itself is not changed, and
   * unsaved edits are discarded. A spreadsheet file (an RSF, or an XLSX by its
   * content) has no text or table reading, so it is refused with a message.
   */
  async reopenAs(tab: Tab): Promise<void> {
    // A protected tab is not changed without the user first unlocking it.
    if (tab.readOnly && !(await warnProtectedAndOfferUnlock(this.core.ui, this.core.state, tab, 'book'))) {
      return;
    }
    // The dialog itself warns that unsaved edits are discarded. A save asked
    // for while it is open is not held back, so that it saves those edits.
    const kind = (await this.sourceToRead(tab)) && (await this.core.ui.chooseFileType(tab.name, 'reopen'));
    if (kind) {
      await this.readAgain(tab, kind);
    }
  }

  /**
   * Format > JSON and YAML > Edit as Table: show the JSON file of a text tab
   * as a table, in the same tab and over the same file. The table is read
   * from the file, so text that is not saved yet is saved first, which the
   * dialog says; `save` saves it to where it came from, as File > Save does.
   * Reopen as… brings the text back.
   */
  async editJsonAsTable(tab: Tab, save: () => Promise<boolean>): Promise<void> {
    if (tab.readOnly && !(await warnProtectedAndOfferUnlock(this.core.ui, this.core.state, tab, 'book'))) {
      return;
    }
    if (tab.doc.isDirty) {
      const isAgreed = await this.core.ui.confirm(
        t('dialog.editJsonAsTable.title'),
        t('dialog.editJsonAsTable.message', { name: tab.name }),
        t('dialog.editJsonAsTable.save'),
        t('dialog.editJsonAsTable.cancel'),
      );
      if (!isAgreed || !(await save())) {
        return;
      }
    }
    if (await this.readAgain(tab, 'jsonTable')) {
      await this.autoFitOnOpen(tab);
      this.core.ui.notify(t('notify.jsonAsTable', { name: tab.name }), 'info');
    }
  }

  /** Read the tab's file again as `kind`, between its saves, and show it so. True when that was done. */
  private readAgain(tab: Tab, kind: OpenAsKind): Promise<boolean> {
    return betweenSaves(this.core.ui, tab, async () => {
      const source = await this.sourceToRead(tab);
      const loaded = source && (await this.loadAs(source, kind));
      if (loaded) {
        this.replaceDocument(tab, loaded, source);
      }
      return !!loaded;
    });
  }

  /** The tab's file to read as another kind, or null, with the reason shown, when that cannot be done. */
  private async sourceToRead(tab: Tab): Promise<OpenedFile | null> {
    const source = await this.tabSource(tab);
    if (!source || sniffWorkbookKind(source.bytes)) {
      const reason = source ? 'notify.reopenWorkbook' : 'notify.reopenUnavailable';
      this.core.ui.notify(t(reason, { name: tab.name }), 'warn');
      return null;
    }
    return (await this.refuseTooLarge(source)) ? null : source;
  }

  /**
   * Put a document read again from the tab's file in place of the tab's,
   * which clears its undo history, as a reopen with another encoding does.
   * The view (zoom, widths, selection) stays where it was.
   */
  private replaceDocument(tab: Tab, { doc, textFile }: LoadedDocument, source: OpenedFile): void {
    if (!source.handle && isCsv(tab.doc) && tab.doc.isInNoFile) {
      doc.markUnsaved(); // read again from what the tab holds, not from a file
    }
    this.core.state.setBaseline(tab, doc);
    tab.textFile = textFile;
    tab.fileSize = source.bytes.length;
    tab.diskStamp = source.handle ? (source.stamp ?? null) : null;
    this.core.state.emit('doc');
  }

  /** The document `file` holds as `kind`, or null when it could not be loaded (the reason is shown). */
  private async loadAs(file: OpenedFile, kind: OpenAsKind): Promise<LoadedDocument | null> {
    if (kind === 'csv') {
      const doc = await this.loadCsv(file);
      return doc ? { doc, textFile: null, encryption: null } : null;
    }
    if (kind === 'jsonl' || kind === 'jsonTable') {
      const lines = kind === 'jsonl';
      const read = await loadRecords(this.core.ui, file, lines ? 'jsonl' : 'json');
      if (!read.ok) {
        await this.core.ui.showMessage(
          t(lines ? 'dialog.jsonlInvalid.title' : 'dialog.jsonArrayInvalid.title'),
          t('dialog.jsonlInvalid.message', { name: file.name, reason: read.reason }),
          ...(lines ? [] : (['jsonTable'] as const)),
        );
        return null;
      }
      return { doc: read.doc, textFile: null, encryption: null };
    }
    if (kind === 'rsf') {
      const loaded = await this.loadRsf(file);
      return loaded ? { doc: loaded.doc, textFile: null, encryption: loaded.encryption } : null;
    }
    const text = await this.loadText(file, kind);
    return { ...text, encryption: null };
  }

  /**
   * The bytes to read a tab's file again from: the file on disk through the
   * tab's handle when it has one, else the bytes the tab still holds (a CSV's
   * original bytes, a text file's last read or written bytes). Null when
   * neither is available, as for a workbook with no file behind it.
   */
  private async tabSource(tab: Tab): Promise<OpenedFile | null> {
    if (tab.handle) {
      try {
        return await readFileObject(await tab.handle.getFile(), tab.handle, getMaxFileSize());
      } catch {
        return null;
      }
    }
    if (isCsv(tab.doc)) {
      return { name: tab.name, bytes: tab.doc.bytes, handle: null, size: tab.doc.bytes.length };
    }
    if (tab.textFile) {
      const bytes = tab.textFile.savedBytes;
      return { name: tab.name, bytes, handle: null, size: bytes.length };
    }
    return null;
  }
}
