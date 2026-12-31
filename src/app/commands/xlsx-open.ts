// SPDX-License-Identifier: MIT
/** Showing a `.xlsx` file in a new tab, and saying why when it cannot be read. */
import { initCsvEngine } from '../../core/csv/engine';
import { editableXlsx, shownAs, type XlsxOriginal } from '../../core/interchange/xlsx/edit';
import {
  readEncryptedXlsx,
  type XlsxEncryption,
  type XlsxEncryptionError,
} from '../../core/interchange/xlsx/encrypted/file';
import { importXlsx, type XlsxImportError } from '../../core/interchange/xlsx/import';
import type { XlsxFileOnlyKind, XlsxLoss } from '../../core/interchange/xlsx/losses';
import type { RsfDocument } from '../../core/rsf/document';
import type { OpenedFile } from '../file-access';
import { getLocale, t } from '../i18n';
import { sheetFontNamed } from '../sheet-font';
import type { FileDialogsPort, NotifyPort, PasswordRefusal } from '../ports/ui-port';
import type { Tab } from '../state';
import type { FileIoCommands } from './file-io';
import { rsfNameOf } from './save-as-rsf';
import { LARGE_OPEN_BYTES, withBusy, withBusyIfLarge } from './shared';
import { xlsxShown } from './xlsx-look';
import { importLossReport } from './xlsx-report';

const REASONS: Record<XlsxImportError | XlsxEncryptionError, string> = {
  'not-a-zip': 'dialog.xlsxInvalid.notAZip',
  'not-encrypted': 'dialog.xlsxInvalid.olderFormat',
  unsupported: 'dialog.xlsxInvalid.encryption',
  'needs-webcrypto': 'dialog.rsfEncrypted.unavailable',
  damaged: 'dialog.xlsxInvalid.corruptEntry',
  'missing-workbook': 'dialog.xlsxInvalid.missingWorkbook',
  'no-sheets': 'dialog.xlsxInvalid.noSheets',
  'corrupt-entry': 'dialog.xlsxInvalid.corruptEntry',
  'too-large': 'dialog.xlsxInvalid.tooLarge',
};

interface ReadXlsx {
  doc: RsfDocument;
  /** What the workbook could not take over from the file. */
  losses: XlsxLoss[];
  /** What only the file itself keeps. */
  fileOnly: XlsxLoss<XlsxFileOnlyKind>[];
  /** The file as changes can be saved into it, or null when only a new file can be made of it. */
  original: XlsxOriginal | null;
  /** What encrypts the file again when it is saved; null for a file that is not encrypted. */
  encryption: XlsxEncryption | null;
  /** The user typed a password to open the file. */
  hasPassword: boolean;
}

type OpeningPort = NotifyPort & Pick<FileDialogsPort, 'promptFilePassword'>;

/**
 * Excel opens a file with this password without asking for one: some files
 * whose sheet list is protected are encrypted with it.
 */
const PASSWORD_NOT_ASKED_FOR = 'VelvetSweatshop';

/** The workbook `file` is, freed of its password; null when it is not opened (the reason is shown). */
async function unlocked(
  ui: OpeningPort,
  { name, bytes }: Pick<OpenedFile, 'name' | 'bytes'>,
): Promise<(Pick<ReadXlsx, 'encryption' | 'hasPassword'> & { bytes: Uint8Array }) | null> {
  const locked = readEncryptedXlsx(bytes);
  if (!locked) {
    return { bytes, encryption: null, hasPassword: false };
  }
  if (!locked.ok) {
    await showXlsxInvalid(ui, name, locked.error);
    return null;
  }
  let refused: PasswordRefusal | null = null;
  let hasPassword = false;
  let password: string | null = PASSWORD_NOT_ASKED_FOR;
  while (password !== null) {
    const typed: string = password;
    const opened = await withBusy(ui, t('loading.opening', { name }), () => locked.open(typed));
    if (opened.ok) {
      return { ...opened, hasPassword };
    }
    if (opened.error !== 'wrong-password') {
      await showXlsxInvalid(ui, name, opened.error);
      return null;
    }
    password = await ui.promptFilePassword(name, refused);
    refused = 'wrong';
    hasPassword = true;
  }
  return null;
}

/** Tell the user why `name` could not be opened. */
const showXlsxInvalid = (ui: OpeningPort, name: string, error: keyof typeof REASONS): Promise<void> =>
  ui.showMessage(
    t('dialog.xlsxInvalid.title'),
    t('dialog.xlsxInvalid.message', { name, reason: t(REASONS[error]) }),
  );

/** The workbook `file` holds, or null when it cannot be read (the reason is shown). */
export async function readXlsxFile(
  ui: OpeningPort,
  file: Pick<OpenedFile, 'name' | 'bytes'>,
): Promise<ReadXlsx | null> {
  const { name } = file;
  const opened = await unlocked(ui, file);
  if (!opened) {
    return null;
  }
  const { bytes, encryption, hasPassword } = opened;
  const read = await withBusyIfLarge(
    bytes.length > LARGE_OPEN_BYTES,
    ui,
    t('loading.opening', { name }),
    async () => {
      await initCsvEngine(); // reading DEFLATE-compressed ZIP entries needs the WASM codec
      const result = await importXlsx(bytes, name, getLocale());
      return result.ok
        ? { ...result, original: editableXlsx(bytes, result, xlsxShown(result.doc, null)) }
        : result;
    },
  );
  if (!read.ok) {
    await showXlsxInvalid(ui, name, read.error);
    return null;
  }
  const { doc, losses, fileOnly, font, original } = read;
  doc.fileFont = font === null ? undefined : (sheetFontNamed(font) ?? undefined);
  if (hasPassword && !original) {
    losses.push({ kind: 'password', count: 1, sheet: null, cell: null });
  }
  return { doc, losses, fileOnly, original, encryption, hasPassword };
}

/**
 * Show a `.xlsx` workbook in a new tab, or nothing when it cannot be read
 * (the reason is shown). The tab keeps the file's handle and name, and a
 * save writes the changed cells into that file (see `XlsxSaving`). A file
 * that cannot be changed that way becomes a new `.rsf` tab with no file
 * behind it. What the workbook could not take over from the file is listed
 * once it is open.
 */
export async function showXlsx(
  core: FileIoCommands,
  file: Pick<OpenedFile, 'name' | 'bytes' | 'handle' | 'stamp'>,
): Promise<Tab | null> {
  const { ui, state, opening } = core;
  const read = await readXlsxFile(ui, file);
  if (!read) {
    return null;
  }
  const { doc, losses, fileOnly, original, encryption, hasPassword } = read;
  const name = original ? file.name : rsfNameOf(file.name);
  doc.name = name;
  const handle = original ? file.handle : null;
  if (!original) {
    doc.markUnsaved();
  }
  const tab = state.addTab(name, doc, handle, true, {
    rsfSaveExplained: true, // opened as a spreadsheet file; no explanation needed
    freeze: doc.activeSheet.view.freeze,
    ...(original && {
      xlsx: {
        ...{ original, encryption, hasPassword },
        notCarried: [...losses, ...fileOnly],
        ...{ accepted: new Set(), zoomed: new Set() },
      },
      diskStamp: handle ? (file.stamp ?? null) : null,
      fileSize: file.bytes.length,
    }),
  });
  const opened = hasPassword ? 'notify.xlsxOpenedWithPassword' : 'notify.xlsxOpened';
  ui.notify(t(original ? opened : 'notify.xlsxImported', { name }), 'info');
  await opening.autoFitOnOpen(tab);
  if (tab.xlsx) {
    tab.xlsx.original = shownAs(tab.xlsx.original, xlsxShown(doc, tab)); // no change of the user's so far
  }
  const missed = original ? losses : [...losses, ...fileOnly];
  if (missed.length > 0) {
    await ui.showLossReport(importLossReport(file.name, missed, original !== null));
  }
  return tab;
}
