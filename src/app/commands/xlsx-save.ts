// SPDX-License-Identifier: MIT
/**
 * Saving a tab back into the `.xlsx` file it was opened from. Only what was
 * changed is written; changes the file cannot be given are listed first, with
 * saving everything as a new `.rsf` file as the way out.
 */
import { isWorkbook } from '../../core/editor-document';
import { initCsvEngine } from '../../core/csv/csv-engine';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import {
  blocksXlsxEdit,
  planXlsxEdit,
  type XlsxEdit,
  type XlsxOriginal,
} from '../../core/interchange/xlsx-edit';
import { workbookFileBaseName } from '../../core/interchange/open-kind';
import type { XlsxEditLossKind } from '../../core/interchange/xlsx/losses';
import { RsfDocument, RSF_EXTENSION } from '../../core/workbook/rsf-document';
import { t } from '../i18n';
import { ensureWritePermission } from '../recent-files';
import type { Tab, XlsxLink } from '../state';
import type { FileIoCommands } from './file-io';
import { encodeRsfTabBytes, showRsfInvalid } from './rsf-io';
import { LARGE_OPEN_BYTES, withBusyIfLarge } from './shared';
import { xlsxShown } from './xlsx-look';
import { editLossRows, movedLossRows } from './xlsx-report';

/**
 * What only looks other than the user made it: once accepted, it is not asked
 * about again. What a cell holds is asked about each time.
 */
const LOOKS: ReadonlySet<XlsxEditLossKind> = new Set([
  'style',
  'conditionalFormat',
  'validation',
  'filter',
  'object',
  'printArea',
  'lock',
  'folder',
]);

/** The name of the `.rsf` file made of the spreadsheet file `name`. */
export function rsfNameOf(name: string): string {
  return `${workbookFileBaseName(name)}${RSF_EXTENSION}`;
}

/** The media type of the `.xlsx` file `name`; a file of another extension is only said to be a file. */
export function xlsxMimeType(name: string): string {
  return /\.xlsx$/i.test(name)
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'application/octet-stream';
}

/** A tab's bytes on their way out of the browser. */
export interface Upload {
  bytes: Uint8Array;
  mimeType: string;
  /** The document the bytes are, for a tab with a table to go on with. */
  reread?: () => LosslessDocument;
  /** To be called once the bytes have arrived. */
  saved?: () => unknown;
}

export class XlsxSaving {
  constructor(private readonly core: FileIoCommands) {
    core.state.subscribe((event) => {
      if (event === 'doc') {
        this.tellWhenBlocked(core.state.activeTab);
      }
    });
  }

  /** Save `tab` into its `.xlsx` file, or as an `.rsf` file when the user chooses that. True when it was saved. */
  async save(tab: Tab, link: XlsxLink): Promise<boolean> {
    const { doc, handle } = tab;
    // The browser asks whether the file may be changed, which it allows only
    // shortly after a click or key press: before the file is written, which may take long.
    const made = await this.encode(tab, link, () => (handle ? ensureWritePermission(handle) : null));
    if (made === 'rsf') {
      return this.asRsf(tab, () => this.core.saveRsf(tab));
    }
    const revision = doc.revisionCounter;
    if (!made || !(await this.core.writeTabBytes(tab, made.bytes, handle))) {
      return false;
    }
    if (tab.doc !== doc || doc.revisionCounter !== revision) {
      // Changed while the file was written: the next save writes all of it again.
      return false;
    }
    link.original = made;
    this.core.state.markTabSaved(tab);
    this.core.state.emit('tabs');
    return true;
  }

  /**
   * The file with the changes of `tab`, `'rsf'` when the user would rather
   * save everything as an `.rsf` file, or null when the save was cancelled.
   * `ready` runs once it is settled that the file is written.
   */
  async encode(
    tab: Tab,
    link: XlsxLink,
    ready: () => unknown = () => null,
  ): Promise<XlsxOriginal | 'rsf' | null> {
    const { doc } = tab;
    if (!isWorkbook(doc)) {
      return null;
    }
    const revision = doc.revisionCounter;
    const unchanged = (): boolean => tab.doc === doc && doc.revisionCounter === revision;
    const busy = <T>(work: () => Promise<T>): Promise<T> =>
      withBusyIfLarge(
        link.original.bytes.length > LARGE_OPEN_BYTES,
        this.core.ui,
        t('loading.savingRsf', { name: tab.name }),
        work,
      );
    const edit = await busy(async () => {
      await initCsvEngine(); // reading and writing compressed ZIP entries needs the WASM codec
      return planXlsxEdit(link.original, doc, tab.history.entries, xlsxShown(doc, tab));
    });
    const choice = await this.agree(tab.name, link, edit);
    if (choice !== 'xlsx' || !unchanged()) {
      return choice === 'rsf' ? 'rsf' : null;
    }
    await ready();
    const made = edit && (await busy(() => edit.write()));
    if (!made) {
      return (await this.agree(tab.name, link, null)) === 'rsf' ? 'rsf' : null;
    }
    return unchanged() ? made : null;
  }

  /** {@link encode}, for a destination that is not a file on this device. */
  async encodeForUpload(tab: Tab, link: XlsxLink): Promise<Upload | 'rsf' | null> {
    const made = await this.encode(tab, link);
    return made && made !== 'rsf'
      ? {
          bytes: made.bytes,
          mimeType: xlsxMimeType(tab.name),
          saved: () => (link.original = made),
        }
      : made;
  }

  /** Where the changes go, asked only when the `.xlsx` file cannot take all of them. */
  private async agree(name: string, link: XlsxLink, edit: XlsxEdit | null): Promise<'xlsx' | 'rsf' | null> {
    const { ui } = this.core;
    if (!edit) {
      return ui.chooseXlsxSave({ name, reason: 'odd', rows: [] });
    }
    if (!edit.possible) {
      return ui.chooseXlsxSave({ name, reason: 'moved', rows: movedLossRows(edit.losses) });
    }
    if (edit.losses.every(({ kind }) => link.accepted.has(kind))) {
      return 'xlsx';
    }
    const choice = await ui.chooseXlsxSave({ name, reason: 'part', rows: editLossRows(edit.losses) });
    if (choice === 'xlsx') {
      for (const { kind } of edit.losses) {
        if (LOOKS.has(kind)) {
          link.accepted.add(kind);
        }
      }
    }
    return choice;
  }

  /**
   * Make `tab` a new `.rsf` file, which `save` saves. The `.xlsx` file is left
   * as it is, and stays the tab's own when `save` does not happen.
   */
  async asRsf(tab: Tab, save: () => Promise<boolean>): Promise<boolean> {
    const { name, xlsx, handle, diskStamp, drive } = tab;
    Object.assign(tab, { xlsx: null, handle: null, diskStamp: null, drive: null });
    this.core.state.adoptSavedName(tab, rsfNameOf(name));
    if (await save()) {
      return true;
    }
    Object.assign(tab, { xlsx, handle, diskStamp, drive });
    this.core.state.adoptSavedName(tab, name);
    return false;
  }

  /** Convert to RSF…: what `tab` holds now as a new `.rsf` file in a tab of its own. */
  async copyAsRsf(tab: Tab): Promise<void> {
    const { state, ui } = this.core;
    if (!(await ui.confirmConvert('command', tab.name))) {
      return;
    }
    const { doc, freeze } = tab;
    const bytes = await encodeRsfTabBytes(ui, tab);
    if (!bytes || !isWorkbook(doc)) {
      return;
    }
    const name = rsfNameOf(tab.name);
    const copy = RsfDocument.fromBytes(bytes, name);
    if (!copy.ok) {
      await showRsfInvalid(ui, name, copy.error);
      return;
    }
    copy.doc.markUnsaved();
    copy.doc.sheets.forEach((sheet, i) => (sheet.view.freeze = doc.sheets[i].view.freeze));
    const opened = state.addTab(name, copy.doc, null);
    opened.rsfSaveExplained = true; // the conversion itself said so
    state.setTabFreeze(opened, freeze);
    ui.notify(t('notify.convertedNewTab', { name }), 'info');
  }

  /** Say once, when it happens, that a change will keep the whole file from being saved as `.xlsx`. */
  private tellWhenBlocked(tab: Tab | null): void {
    const latest = tab?.xlsx && !tab.xlsx.told ? tab.history.latest : null;
    if (tab?.xlsx && latest && blocksXlsxEdit(tab.xlsx.original, latest)) {
      tab.xlsx.told = true;
      this.core.ui.notify(t('notify.xlsxBlocked', { name: tab.name }), 'warn', tab);
    }
  }
}
