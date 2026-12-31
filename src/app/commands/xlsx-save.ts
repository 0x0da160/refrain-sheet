// SPDX-License-Identifier: MIT
/**
 * Saving a tab back into the `.xlsx` file it was opened from. Only what was
 * changed is written; changes the file cannot be given are listed first, with
 * saving everything as a new `.rsf` file as the way out.
 */
import { isWorkbook } from '../../core/editor-document';
import { initCsvEngine } from '../../core/csv/engine';
import { planXlsxEdit, type XlsxEdit, type XlsxOriginal } from '../../core/interchange/xlsx/edit';
import { workbookFileBaseName } from '../../core/interchange/open-kind';
import type { XlsxEditLossKind } from '../../core/interchange/xlsx/losses';
import { RsfDocument, RSF_EXTENSION } from '../../core/rsf/document';
import { t } from '../i18n';
import { ensureWritePermission } from '../recent-files';
import type { Tab, XlsxLink } from '../state';
import type { FileIoCommands } from './file-io';
import { unchangedFromNow, type SaveResult } from './one-save';
import { encodeRsfTabBytes, showRsfInvalid } from './rsf-io';
import { writeTabFile } from './save-file';
import type { SavedContent } from './save-result';
import { LARGE_OPEN_BYTES, withBusyIfLarge } from './shared';
import { xlsxShown } from './xlsx-look';
import { editLossRows, importLossReport, movedLossRows } from './xlsx-report';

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
  'lock',
  'folder',
]);

/** The name of the `.rsf` file made of the spreadsheet file `name`. */
export function rsfNameOf(name: string): string {
  return `${workbookFileBaseName(name)}${RSF_EXTENSION}`;
}

/** The media type of the `.xlsx` file `name`; a file of another extension is only said to be a file. */
function xlsxMimeType(name: string): string {
  return /\.xlsx$/i.test(name)
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'application/octet-stream';
}

/** The file a save makes. */
interface MadeXlsx {
  /** What the next save starts from. */
  original: XlsxOriginal;
  /** What is written: `original`, encrypted when the file has a password. */
  bytes: Uint8Array;
}

/** A tab's bytes on their way out of the browser, and what the tab goes on with once they have arrived. */
export interface Upload extends Pick<SavedContent, 'bytes' | 'goOn'> {
  mimeType: string;
}

export class XlsxSaving {
  constructor(private readonly core: FileIoCommands) {}

  /** Save `tab` into its `.xlsx` file, or as an `.rsf` file when the user chooses that. */
  async save(tab: Tab, link: XlsxLink): Promise<SaveResult> {
    const { handle } = tab;
    const isUnchanged = unchangedFromNow(tab);
    // The browser asks whether the file may be changed, which it allows only
    // shortly after a click or key press: before the file is written, which may take long.
    const made = await this.encode(tab, link, () => (handle ? ensureWritePermission(handle) : null));
    if (made === 'rsf') {
      return this.asRsf(tab, () => this.core.saveRsf(tab));
    }
    if (!made) {
      return 'stopped';
    }
    const content = { bytes: made.bytes, isUnchanged, goOn: this.goesOnWith(tab, link, made) };
    return writeTabFile(this.core, tab, { handle, kind: 'xlsx' }, content);
  }

  /** Makes the file `made` what the next save of `tab` starts from. */
  private goesOnWith(tab: Tab, link: XlsxLink, { original }: MadeXlsx): SavedContent['goOn'] {
    return () => {
      link.original = original;
      this.core.state.markTabSaved(tab);
    };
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
  ): Promise<MadeXlsx | 'rsf' | null> {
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
      return planXlsxEdit(
        link.original,
        doc,
        tab.history.changesSinceSave,
        xlsxShown(doc, tab),
        this.core.toPng,
      );
    });
    const choice = await this.agree(tab, link, edit);
    if (choice !== 'xlsx' || !unchanged()) {
      return choice === 'rsf' ? 'rsf' : null;
    }
    await ready();
    const original = edit && (await busy(() => edit.write()));
    if (!original) {
      return (await this.agree(tab, link, null)) === 'rsf' ? 'rsf' : null;
    }
    const { encryption } = link;
    const bytes = encryption ? await busy(() => encryption.seal(original.bytes)) : original.bytes;
    if (!bytes) {
      this.core.ui.notify(t('notify.rsfEncryptFailed', { name: tab.name }), 'error');
      return null;
    }
    return unchanged() ? { original, bytes } : null;
  }

  /** {@link encode}, for a destination that is not a file on this device. */
  async encodeForUpload(tab: Tab, link: XlsxLink): Promise<Upload | 'rsf' | null> {
    const made = await this.encode(tab, link);
    return made && made !== 'rsf'
      ? {
          bytes: made.bytes,
          mimeType: xlsxMimeType(tab.name),
          goOn: this.goesOnWith(tab, link, made),
        }
      : made;
  }

  /** Where the changes go, asked only when the `.xlsx` file cannot take all of them. */
  private async agree({ name }: Tab, link: XlsxLink, edit: XlsxEdit | null): Promise<'xlsx' | 'rsf' | null> {
    const { ui } = this.core;
    const losesPassword = link.hasPassword;
    if (!edit) {
      return ui.chooseXlsxSave({ name, reason: 'odd', rows: [], losesPassword });
    }
    if (!edit.possible) {
      return ui.chooseXlsxSave({
        name,
        reason: 'moved',
        rows: movedLossRows(edit.losses),
        losesPassword,
      });
    }
    if (edit.losses.every(({ kind }) => link.accepted.has(kind))) {
      return 'xlsx';
    }
    const choice = await ui.chooseXlsxSave({
      name,
      reason: 'part',
      rows: editLossRows(edit.losses),
      losesPassword,
    });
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
  async asRsf(tab: Tab, save: () => Promise<SaveResult>): Promise<SaveResult> {
    const { name, xlsx, handle, diskStamp, drive } = tab;
    Object.assign(tab, { xlsx: null, handle: null, diskStamp: null, drive: null });
    this.core.state.adoptSavedName(tab, rsfNameOf(name));
    const result = await save();
    if (result === 'saved') {
      await this.tellNotCarried(name, xlsx);
    } else {
      Object.assign(tab, { xlsx, handle, diskStamp, drive });
      this.core.state.adoptSavedName(tab, name);
    }
    return result;
  }

  /** List what the `.xlsx` file `name` has and the `.rsf` file made of it does not. */
  private async tellNotCarried(name: string, link: XlsxLink | null | undefined): Promise<void> {
    if (link && link.notCarried.length > 0) {
      await this.core.ui.showLossReport(importLossReport(name, link.notCarried, false));
    }
  }

  /** Convert to RSF…: what `tab` holds now as a new `.rsf` file in a tab of its own. */
  async copyAsRsf(tab: Tab): Promise<void> {
    const { state, ui } = this.core;
    if (!(await ui.confirmConvert('command', tab.name, tab.xlsx?.hasPassword))) {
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
    // The conversion itself says what saving as .rsf means.
    state.addTab(name, copy.doc, null, false, { rsfSaveExplained: true, freeze });
    ui.notify(t('notify.convertedNewTab', { name }), 'info');
    await this.tellNotCarried(tab.name, tab.xlsx);
  }
}
