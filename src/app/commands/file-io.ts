// SPDX-License-Identifier: MIT
import type { GridActionsPort } from '../ports/grid-actions-port';
import type { NotifyPort, FileDialogsPort } from '../ports/ui-port';
import { isCsv, isWorkbook, type EditorDocument } from '../../core/editor-document';
import { saveTextFile, textFileSource, type TextFileFormat } from '../../core/interchange/text-file';
import { forEachIndexSliced } from '../../core/scheduler';
import { RsfDocument, RSF_EXTENSION } from '../../core/rsf/document';
import type { EncodingId } from '../../core/csv/encoding';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import type { TableAfterSave } from '../../core/csv/saved-document';
import { KEEP_SAVE_OPTIONS, type SaveOptions } from '../../core/csv/serializer';
import type { AppState, Tab } from '../state';
import { defaultSheetName } from '../state/defaults';
import { hasSaveOptions, tableFormatOf } from '../table-format';
import { editsToSave } from '../state/saved-edits';
import { saveFilePickerAvailable, type OpenedFile } from '../file-access';
import { getLocale, t } from '../i18n';
import type { ConvertReason } from '../commands';
import { type Upload, XlsxSaving } from './xlsx-save';
import { LARGE_OP_CELLS, showProgress, warnProtectedAndOfferUnlock, withBusy } from './shared';
import { tableInput } from '../../core/interchange/xlsx/cell-input';
import type { XlsxExportOptions } from '../../core/interchange/xlsx/export';
import { FileOpening, type RecentDriveOpener } from './file-open';
import { NewDocuments } from './new-documents';
import { FileExporting } from './file-export';
import { encodeTable, type EncodedTable, type OnTableSaved } from './table-encoding';
import { readUnchanged } from './long-read';
import { betweenSaves, oneSave, unchangedFromNow, type SaveResult } from './one-save';
import { canEncrypt, encodeRsfTabBytes, promptAndStartEncryption } from './rsf-io';
import { saveAsRsf } from './save-as-rsf';
import { typingPaused, watchTyping } from './typing-pause';
import { needsFile, saveTarget, writeTabFile } from './save-file';
import type { WriteTarget } from './write-file';
import { chooseSaveAs, formatWritten } from './written-format';
import type { SavedContent } from './save-result';

type ToPng = NonNullable<XlsxExportOptions['toPng']>;

/**
 * File I/O and CSV/RSF conversion: opening, saving, exporting, closing tabs,
 * and converting a CSV document to the RSF spreadsheet format.
 */
export class FileIoCommands {
  /** File > New, and the samples. */
  readonly creating: NewDocuments;
  /** Opening files: picked, dropped, recent, reopened, and every supported format. */
  readonly opening: FileOpening;

  /** The explicit, confirmed lossy exports: CSV, TSV, XLSX, JSON, JSONL. */
  readonly exporting: FileExporting;

  /** Saving a tab back into the `.xlsx` file it was opened from. */
  readonly xlsx: XlsxSaving;

  /** The tabs whose CSV file is becoming a spreadsheet: a formula typed meanwhile is part of what it is made of. */
  readonly converting = new WeakSet<Tab>();

  /** Draws a picture of a type that `.xlsx` files do not have as one they do. */
  readonly toPng: ToPng = async (image) => this.objectImages()?.toPng(image) ?? null;

  constructor(
    readonly state: AppState,
    readonly ui: NotifyPort & FileDialogsPort,
    readonly dom: Document,
    readonly gridActions: () => Pick<GridActionsPort, 'autoFitAllColumns' | 'commitTyping'> | null,
    private readonly objectImages: () => { toPng: ToPng } | null,
    /** Saves a tab to where it came from, which may be Google Drive, as File > Save does. */
    readonly saveTab: (tab: Tab) => Promise<boolean>,
  ) {
    this.opening = new FileOpening(this);
    this.exporting = new FileExporting(this);
    this.creating = new NewDocuments(this);
    this.xlsx = new XlsxSaving(this);
  }

  /**
   * Show an opened file, or what was made from it, in a new tab. The user may
   * have gone on in another one meanwhile: what is typed there is taken first.
   */
  show(name: string, doc: EditorDocument, handle: FileSystemFileHandle | null, more: Partial<Tab>): Tab {
    this.gridActions()?.commitTyping();
    return this.state.addTab(name, doc, handle, true, more);
  }

  /** Open picked or dropped files. */
  openFiles(files: OpenedFile[]): Promise<void> {
    return this.opening.openFiles(files);
  }

  /**
   * File > Open Recent…: lists the recently opened files and opens the one
   * picked, asking the browser for read permission again first (a stored
   * handle loses it when the page reloads). A file that has since been
   * moved or deleted is reported and dropped from the list. The dialog can
   * also clear the whole list. `drive` adds the recent Google Drive files.
   */
  openRecent(drive: RecentDriveOpener | null = null): Promise<void> {
    return this.opening.openRecent(drive);
  }

  openDroppedFiles(fileList: File[], handles: Array<FileSystemFileHandle | null>): Promise<void> {
    return this.opening.openDroppedFiles(fileList, handles);
  }

  reopen(tab: Tab): Promise<void> {
    return this.opening.reopen(tab);
  }

  /** File > This File > Encoding & Line Endings…: what the next save writes, chosen without saving now. */
  async chooseWrittenFormat(tab: Tab): Promise<void> {
    if (!hasSaveOptions(tab)) {
      return;
    }
    const chosen = await this.ui.chooseWrittenFormat(tab);
    if (chosen) {
      chooseSaveAs(tab, chosen);
      this.state.emit('doc');
    }
  }

  /** File > Save with Options…: for the files that have options to choose (`hasSaveOptions`). */
  async saveWithOptions(tab: Tab): Promise<void> {
    if (!hasSaveOptions(tab)) {
      return;
    }
    // A table in no file and a text file are named in the Save dialog; any other tab without a file downloads.
    const namesFileInDialog = (needsFile(tab) || tab.textFile !== null) && saveFilePickerAvailable();
    const willDownload = tab.handle || namesFileInDialog ? null : t('save.downloadNote', { name: tab.name });
    const options = await this.ui.chooseSaveOptions(tab, willDownload);
    if (!options) {
      return;
    }
    await this.save(tab, options);
  }

  /**
   * Save a tab. CSV: a normal save (all options "keep") with no edits writes
   * the originally loaded bytes verbatim; with edits, only edited field
   * ranges are reserialized, and in a JSONL file only the edited values. A new
   * CSV, TSV or JSONL file names its file in the Save dialog on its first save. RSF: the document is saved in the versioned .rsf JSON format
   * (never silently into the original .csv).
   * Returns true when the file was actually saved, with all the tab holds. `onSaved` is for a change record of
   * the save, which begins once an ordinary one has ended, instead of being the same.
   */
  save(tab: Tab, options: SaveOptions, onSaved?: OnTableSaved): Promise<boolean> {
    const kind = onSaved ? 'record' : options === KEEP_SAVE_OPTIONS ? 'save' : 'withOptions';
    return oneSave(tab, kind, async () => (await this.saveNow(tab, options, onSaved)) === 'saved');
  }

  private async saveNow(tab: Tab, asked: SaveOptions, onSaved?: OnTableSaved): Promise<SaveResult> {
    const options = asked === KEEP_SAVE_OPTIONS ? (tab.saveAs ?? asked) : asked;
    if (tab.xlsx) {
      return this.xlsx.save(tab, tab.xlsx);
    }
    if (tab.textFile) {
      const text = textFileSource(tab.doc, tab.textFile);
      if (text !== null) {
        return this.saveTextFile(tab, tab.textFile, text, options);
      }
      // A second worksheet (or a different kind) no longer fits the text file.
      return saveAsRsf(this, tab, () => this.saveRsf(tab));
    }
    if (isWorkbook(tab.doc)) {
      return this.saveRsf(tab);
    }
    if (tab.doc.isDirty) {
      const undecodableEdits = tab.doc.listEditedUndecodable();
      if (undecodableEdits.length > 0) {
        const proceed = await this.ui.confirmUndecodableEdit(undecodableEdits);
        if (!proceed) {
          return 'stopped';
        }
      }
    }

    const isUnchanged = unchangedFromNow(tab);
    const goesOnWith = this.goesOnWithTable(tab, tab.doc, options);
    const encoding = encodeTable(this.ui, tab, tab.doc, options);
    const encoded = encoding instanceof Promise ? await encoding : encoding;
    if (encoded === null) {
      return 'stopped';
    }

    // A table in no file (File > New > CSV) opens the Save dialog here on its first save, so
    // this stays before any await that is not the user's click.
    const kind = tableFormatOf(tab) ?? 'csv';
    const target = needsFile(tab) ? await saveTarget(tab, kind) : { handle: tab.handle, kind };
    if (!target) {
      return 'stopped';
    }
    return writeTabFile(this, tab, target, {
      bytes: encoded.bytes,
      isUnchanged,
      replaced: encoded.ncrReports,
      ...goesOnWith(encoded),
      onWritten: onSaved && ((to) => onSaved(to, encoded)),
    });
  }

  /** For a save of the table `doc` that begins now: makes the file it writes what the tab is compared with. */
  private goesOnWithTable(
    tab: Tab,
    doc: LosslessDocument,
    options: SaveOptions,
  ): (encoded: EncodedTable) => Required<Pick<SavedContent, 'prepare' | 'goOn' | 'goOnEdited'>> {
    const done = [...tab.history.entries];
    const { saveAs } = tab;
    return ({ written, reread }) => {
      let afterSave: TableAfterSave;
      return {
        prepare: async () => {
          afterSave = await reread();
        },
        goOn: (isRewritten) => {
          formatWritten(tab, saveAs);
          this.state.tableSaved(tab, afterSave(null), isRewritten ? editsToSave(written, options) : null);
        },
        goOnEdited: () => {
          // Rows or columns inserted into a new table make another document, which nothing leads to from the file.
          const next = tab.doc === doc ? afterSave(doc) : null;
          const goesOn = (to: NonNullable<typeof next>): void => {
            formatWritten(tab, saveAs);
            this.state.tableSaved(tab, to, null, done);
          };
          return next?.goesOn ? () => goesOn(next) : null;
        },
      };
    };
  }

  /**
   * Save a tab opened from a Markdown, JSON, YAML, or text file back into
   * that file, copying the bytes of every line that was not edited, or in the
   * encoding and line endings `options` ask for. Characters a legacy encoding
   * cannot hold are confirmed first, then written as numeric
   * character references, as a CSV save does.
   *
   * A tab with no file handle — above all a new Markdown, JSON, YAML, or text
   * document, which has no file yet — opens the browser's Save dialog, where
   * the user names the file, and keeps the file it picked: later saves
   * overwrite it directly, as they do for a file that was opened. Only when
   * the browser has no such dialog is the file downloaded under the tab's name.
   */
  private async saveTextFile(
    tab: Tab,
    format: TextFileFormat,
    text: string,
    options: SaveOptions,
  ): Promise<SaveResult> {
    const { encoding, unrepresentable, encode, written } = saveTextFile(text, format, options);
    if (unrepresentable.length > 0 && !(await this.confirmTextLoss(encoding, unrepresentable))) {
      return 'stopped';
    }
    const isUnchanged = unchangedFromNow(tab);
    const bytes = encode();
    // A new document has nothing to confirm above (it is UTF-8), so nothing
    // has been awaited yet and the Save dialog opens inside the click or key
    // press that started the save, as the browser requires.
    const target = await saveTarget(tab, format.kind);
    if (!target) {
      return 'stopped';
    }
    return writeTabFile(this, tab, target, {
      bytes,
      isUnchanged,
      ...this.goesOnWithText(tab, () => written(bytes)),
    });
  }

  /** Makes the text file `written` what the tab is compared with. */
  private goesOnWithText(tab: Tab, written: () => TextFileFormat): Pick<SavedContent, 'goOn' | 'goOnEdited'> {
    const { saveAs } = tab;
    const goOnEdited = (): void => {
      tab.textFile = written();
      formatWritten(tab, saveAs);
      this.state.emit('doc');
    };
    const goOn = (): void => {
      tab.textFile = written();
      formatWritten(tab, saveAs);
      this.state.markTabSaved(tab);
    };
    return { goOn, goOnEdited: () => goOnEdited };
  }

  /** Asks before characters the encoding cannot hold are written as references. */
  private confirmTextLoss(encoding: EncodingId, chars: string[]): Promise<boolean> {
    return this.ui.confirmUnrepresentable(t(`encoding.${encoding}`), { chars });
  }

  /**
   * Save a spreadsheet document as .rsf (with a one-time explanation).
   *
   * The save picker MUST be opened synchronously from the triggering user
   * gesture: `showSaveFilePicker` requires a live user activation, which is
   * lost across the `await`ed explanation dialog and the `await`ed
   * compression. So the destination handle is acquired first (before any
   * await), and only then does the async explanation + compression + write
   * run. An existing associated handle overwrites directly with no picker; a
   * new/Save-As document opens the picker; a build without the File System
   * Access API downloads the finished bytes.
   */
  async saveRsf(tab: Tab, encrypt = false): Promise<SaveResult> {
    if (!isWorkbook(tab.doc)) {
      return 'stopped';
    }
    // Named first, so that the picker suggests the right name.
    if (!tab.name.toLowerCase().endsWith(RSF_EXTENSION)) {
      tab.name = `${tab.name}${RSF_EXTENSION}`;
    }
    // Acquire the destination up front, inside the user gesture: the picker
    // call itself must precede every await. Picker cancelled: nothing is saved,
    // the file association is untouched, the document stays dirty, and no
    // success is reported.
    const target = await saveTarget(tab, 'rsf');
    if (!target) {
      return 'stopped';
    }
    if (!encrypt) {
      return this.explainAndWriteRsf(tab, target);
    }
    // The new password is asked for after the destination, so the picker still
    // opens inside the gesture. The keys reach the tab for the write only: a
    // refusal, or a write that does not happen, leaves the file plain.
    const session = await promptAndStartEncryption(this.ui, tab.name);
    if (!session) {
      return 'stopped';
    }
    tab.encryption = session;
    const result = await this.explainAndWriteRsf(tab, target);
    if (result === 'stopped') {
      tab.encryption = null;
    } else if (result === 'downloaded') {
      // Only the downloaded copy is encrypted. The file is still plain, even
      // when nothing else changed, so the tab has that left to save.
      tab.doc.markUnsaved();
      this.state.emit('doc');
    }
    return result;
  }

  /**
   * Turn encryption on for a spreadsheet file and save it encrypted. The
   * destination is picked first, then the new password is asked for. A cancel
   * at either step leaves the file and the tab as they were.
   */
  encryptAndSave(tab: Tab): Promise<boolean> {
    return oneSave(
      tab,
      'encrypt',
      async () => canEncrypt(tab) && (await this.saveRsf(tab, true)) === 'saved',
    );
  }

  /** The one-time explanation, then the encode and write to the acquired destination. */
  private async explainAndWriteRsf(tab: Tab, target: WriteTarget): Promise<SaveResult> {
    // One-time explanation that a spreadsheet is written in the .rsf format.
    if (!tab.rsfSaveExplained) {
      const proceed = await this.ui.explainRsfSave(tab.name);
      if (!proceed) {
        return 'stopped';
      }
      tab.rsfSaveExplained = true;
    }
    return this.encodeAndWriteRsf(tab, target);
  }

  /**
   * Serialize + compress the RSF document behind the busy indicator, then
   * write the completed bytes to `target` (an already-acquired destination:
   * an existing association or a freshly-picked file).
   *
   * Serialization compresses the body and computes the checksum; the busy
   * indicator is shown so a large sheet never appears to freeze. Large sheets
   * collect their cells in cooperative time slices (phase 1, with a
   * percentage) before the compression phase (phase 2, labeled — compression
   * happens inside the codec, so no honest percentage exists for it). A
   * cancelled encode (the tab changed while yielding) writes nothing, leaves
   * the in-memory document intact, and returns `stopped`. The write is atomic
   * (createWritable → write → close); a download never reports an overwrite.
   */
  private async encodeAndWriteRsf(tab: Tab, target: WriteTarget): Promise<SaveResult> {
    const isUnchanged = unchangedFromNow(tab);
    const bytes = await encodeRsfTabBytes(this.ui, tab);
    if (bytes === null) {
      return 'stopped';
    }
    const goOn = (): void => this.state.markTabSaved(tab);
    return writeTabFile(this, tab, target, { bytes, isUnchanged, goOn });
  }

  /**
   * Encode the tab for upload to an external destination (Google Drive),
   * returning the bytes, the MIME type to send, and what the tab goes on with
   * once they have arrived. Uses exactly the same
   * encoders as a local save — an RSF document keeps its container, a CSV
   * document keeps its original encoding, delimiter, and quoting — so a
   * round-trip through Drive preserves the same bytes a local save would
   * produce. Returns null when the user declined an unrepresentable-character
   * prompt or the encode was cancelled, and `'rsf'` when the tab becomes a new
   * `.rsf` file (`saveAsRsf`): the user chose one for the changes an `.xlsx`
   * file cannot hold, or a text file cannot hold the worksheets there are now.
   */
  async encodeForUpload(tab: Tab, onSaved?: OnTableSaved): Promise<Upload | 'rsf' | null> {
    const options = tab.saveAs ?? KEEP_SAVE_OPTIONS;
    if (tab.xlsx) {
      return this.xlsx.encodeForUpload(tab, tab.xlsx);
    }
    if (tab.textFile) {
      const text = textFileSource(tab.doc, tab.textFile);
      if (text === null) {
        return 'rsf';
      }
      const { encoding, unrepresentable, encode, written } = saveTextFile(text, tab.textFile, options);
      if (unrepresentable.length > 0 && !(await this.confirmTextLoss(encoding, unrepresentable))) {
        return null;
      }
      const bytes = encode();
      return { bytes, mimeType: 'text/plain', ...this.goesOnWithText(tab, () => written(bytes)) };
    }
    if (isWorkbook(tab.doc)) {
      const bytes = await encodeRsfTabBytes(this.ui, tab);
      const goOn = (): void => this.state.markTabSaved(tab);
      return bytes === null ? null : { bytes, mimeType: 'application/octet-stream', goOn };
    }
    const goesOnWith = this.goesOnWithTable(tab, tab.doc, options);
    const encoded = await encodeTable(this.ui, tab, tab.doc, options);
    return (
      encoded && {
        bytes: encoded.bytes,
        mimeType: encoded.mimeType ?? 'text/csv',
        ...goesOnWith(encoded),
        onWritten: onSaved && ((to) => onSaved(to, encoded)),
      }
    );
  }

  /**
   * Explicit, confirmed lossy CSV export of an RSF document. The options
   * dialog (encoding, line endings, BOM) doubles as the confirmation; the
   * displayed values are then validated against the chosen encoding in a
   * time-sliced scan behind the progress indicator. Unrepresentable
   * characters cancel the export by default — continuing uses the documented
   * numeric-character-reference replacement and reports the affected cells.
   * Nothing in this flow ever mutates the source document or marks it saved.
   */
  exportCsv(tab: Tab): Promise<boolean> {
    return this.exporting.exportCsv(tab);
  }

  /**
   * Explicit, confirmed lossy XLSX export. Unlike CSV (which holds only one
   * worksheet, forcing `chooseExportSheet`), XLSX natively holds several, so
   * an RSF workbook exports every worksheet, in tab order; a CSV-kind tab —
   * which always has exactly one sheet — exports as a single-sheet workbook.
   * Cells carry only their calculated/display values, matching CSV export's
   * documented conversion. Nothing in this flow ever mutates the source
   * document or marks it saved.
   */
  exportXlsx(tab: Tab): Promise<boolean> {
    return this.exporting.exportXlsx(tab);
  }

  /**
   * Explicit, confirmed lossy JSON export. Unlike XLSX (which natively holds
   * every worksheet), a plain JSON document has no worksheet concept, so —
   * like CSV export — an RSF workbook with more than one worksheet requires
   * an explicit choice (`chooseExportSheet`) rather than exporting every
   * worksheet. The chosen worksheet's first row supplies the JSON object
   * field names; every following row becomes one record (see
   * `buildJsonExport`). Cells carry only their calculated/display values.
   * Nothing in this flow ever mutates the source document or marks it saved.
   */
  exportJson(tab: Tab): Promise<boolean> {
    return this.exporting.exportJson(tab);
  }

  /** The active text sheet as a file of its own. See `FileExporting.exportSheet`. */
  exportSheet(tab: Tab): Promise<boolean> {
    return this.exporting.exportSheet(tab);
  }

  /**
   * Ensure the tab holds an RSF spreadsheet document, asking for the
   * explicit conversion when it is still CSV. Never converts silently. What
   * needs the spreadsheet goes on at the cells that were selected when it was
   * asked for, also when others were selected while a large file was read.
   */
  async ensureRsf(tab: Tab, reason: ConvertReason): Promise<RsfDocument | null> {
    if (isWorkbook(tab.doc)) {
      return tab.doc;
    }
    // Unprotecting here goes straight on to the conversion prompt, so the
    // action that needed RSF is not lost.
    if (tab.readOnly && !(await warnProtectedAndOfferUnlock(this.ui, this.state, tab, 'book'))) {
      return null;
    }
    if (!(await this.ui.confirmConvert(reason, tab.name))) {
      return null;
    }
    const { selection, anchor, selectionKind } = tab;
    this.converting.add(tab);
    try {
      const doc = await betweenSaves(this.ui, tab, () => this.convertToRsf(tab));
      if (doc) {
        this.state.setSelection(tab, selection, anchor, selectionKind, true);
        this.state.clampSelection(tab);
      }
      return doc;
    } finally {
      this.converting.delete(tab);
    }
  }

  private async convertToRsf(tab: Tab): Promise<RsfDocument | null> {
    if (isWorkbook(tab.doc)) {
      return tab.doc; // converted for something else, which this waited for
    }
    // Large documents build the converted copy in cooperative time slices
    // behind a percentage progress label; the in-place swap is then atomic.
    let prebuilt: RsfDocument | undefined;
    if (tab.doc.rowCount * Math.max(1, tab.doc.columnCount) > LARGE_OP_CELLS) {
      const label = t('loading.converting', { name: tab.name });
      const built = await withBusy(this.ui, label, () => this.buildRsfSliced(tab, label));
      if (!built) {
        return null;
      }
      prebuilt = built;
    } else {
      this.takeTyping(tab);
    }
    const doc = this.state.convertToRsf(tab, prebuilt);
    if (doc) {
      this.ui.notify(t('notify.converted', { name: tab.name }), 'info');
    }
    return doc;
  }

  /**
   * Collect a CSV document's current values and build the equivalent RSF
   * document. Large documents are scanned in cooperative time slices with a
   * percentage progress label so the conversion never blocks the main thread,
   * and scanned again when they are edited meanwhile, so that no edit is left
   * out; small ones convert synchronously. Null when the tab holds no CSV any
   * more: nothing has been created or modified in that case.
   */
  private buildRsfSliced(tab: Tab, label: string): Promise<RsfDocument | null> {
    return readUnchanged(tab, async (isChanged) => {
      const built = await this.buildRsf(tab, label, isChanged);
      if (built) {
        this.takeTyping(tab);
      }
      return built;
    });
  }

  /** Enters what is being typed in `tab`, which the spreadsheet that takes its place would take away. */
  private takeTyping(tab: Tab): void {
    if (this.state.activeTab === tab) {
      this.gridActions()?.commitTyping();
    }
  }

  private async buildRsf(tab: Tab, label: string, isChanged: () => boolean): Promise<RsfDocument | null> {
    const doc = tab.doc;
    if (!isCsv(doc)) {
      return null;
    }
    const columnCount = Math.max(1, doc.columnCount);
    if (doc.rowCount * columnCount <= LARGE_OP_CELLS) {
      return RsfDocument.fromLossless(doc, tab.name, defaultSheetName(), getLocale());
    }
    watchTyping(this.dom);
    const rows: string[][] = [];
    const completed = await forEachIndexSliced(
      doc.rowCount,
      (r) => {
        const row = new Array<string>(columnCount).fill('');
        const fieldCount = doc.fieldCount(r);
        for (let c = 0; c < fieldCount; c++) {
          row[c] = tableInput(doc.getValue(r, c));
        }
        rows.push(row);
      },
      {
        onProgress: (done, total) =>
          showProgress(this.ui, label, done, total, {
            detail: t('loading.rowsOf', {
              done: done.toLocaleString('en-US'),
              total: total.toLocaleString('en-US'),
            }),
          }),
        shouldStop: isChanged,
      },
    );
    if (!completed) {
      return null;
    }
    await typingPaused(this.dom); // the caller enters what is being typed
    return RsfDocument.fromValues(
      tab.name,
      doc.delimiter,
      rows,
      columnCount,
      defaultSheetName(),
      getLocale(),
    );
  }

  /**
   * The explicit `Convert to RSF…` command. Unlike the implicit conversions
   * (which convert the current tab in place when an edit requires it), this
   * creates a *new* RSF tab from the CSV's current (edited) values and leaves
   * the source CSV tab — and the original file on disk — untouched. The heavy
   * conversion runs behind the loading indicator.
   */
  async convertCommand(tab: Tab): Promise<void> {
    if (tab.xlsx) {
      return this.xlsx.copyAsRsf(tab);
    }
    if (!isCsv(tab.doc)) {
      return;
    }
    const ok = await this.ui.confirmConvert('command', tab.name);
    if (!ok) {
      return;
    }
    // The value collection runs in time slices with percentage progress for
    // large documents; small ones build synchronously behind the indicator.
    const label = t('loading.converting', { name: tab.name });
    const built = await withBusy(this.ui, label, () => this.buildRsfSliced(tab, label));
    if (!built) {
      return;
    }
    const doc = this.state.convertToRsfNewTab(tab, built);
    if (doc) {
      this.ui.notify(t('notify.convertedNewTab', { name: doc.name }), 'info');
    }
  }
}
