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
import { NEW_DOC_COLS, NEW_DOC_ROWS, type RsfDocument } from '../../core/rsf/document';
import type { OpenedFile } from '../file-access';
import { getLocale, t } from '../i18n';
import { sheetFontNamed } from '../sheet-font';
import type { FileDialogsPort, NotifyPort, PasswordRefusal } from '../ports/ui-port';
import type { Tab } from '../state';
import { setXlsxView } from '../state/xlsx-view';
import type { FileIoCommands } from './file-io';
import { rsfNameOf } from './save-as-rsf';
import { fromFile, LARGE_OPEN_BYTES, withBusy, withBusyIfLarge } from './shared';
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

/** The most cells a worksheet is made larger to. Beside a longer table, blank ones would take more memory than they are worth. */
const MAX_ROOMY_CELLS = 500_000;

/** Make every worksheet at least as large as a new one, so that there is room to write in under and beside its cells. */
function giveRoom(doc: RsfDocument): void {
  for (const sheet of doc.sheets) {
    const rows = Math.max(NEW_DOC_ROWS, sheet.rowCount);
    const cols = Math.max(NEW_DOC_COLS, sheet.columnCount);
    if (sheet.kind === 'grid' && rows * cols <= MAX_ROOMY_CELLS) {
      sheet.ensureSize(rows, cols);
    }
  }
}

/**
 * The workbook `file` holds, or null when it cannot be read (the reason is shown). One that is shown to be
 * worked on `hasRoom` past the cells of the file; one that is only read is as large as the file says.
 */
export async function readXlsxFile(
  ui: OpeningPort,
  file: Pick<OpenedFile, 'name' | 'bytes'>,
  hasRoom = false,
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
      if (result.ok && hasRoom) {
        giveRoom(result.doc);
      }
      return result.ok
        ? { ...result, original: editableXlsx(bytes, result, xlsxShown(result.doc, null)) }
        : result;
    },
  );
  if (!read.ok) {
    await showXlsxInvalid(ui, name, read.error);
    return null;
  }
  const { doc, losses, fileOnly, font, fontSize, original } = read;
  doc.fileFont = font === null ? undefined : (sheetFontNamed(font) ?? undefined);
  if (original) {
    setXlsxView(doc, { family: font, size: fontSize }); // it stays that file, and shows as it says
  }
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
 * behind it, and what it could not take over is listed once it is open. Where
 * the file keeps it, a notice offers that list instead.
 */
export async function showXlsx(core: FileIoCommands, file: OpenedFile): Promise<Tab | null> {
  const { ui, opening } = core;
  const read = await readXlsxFile(ui, file, true);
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
  const tab = core.show(name, doc, handle, {
    rsfSaveExplained: true, // opened as a spreadsheet file; no explanation needed
    freeze: doc.activeSheet.view.freeze,
    ...(original && {
      xlsx: {
        ...{ original, encryption, hasPassword },
        notCarried: [...losses, ...fileOnly],
        ...{ accepted: new Set(), zoomed: new Set() },
      },
      ...fromFile(file),
    }),
  });
  const missed = original ? losses : [...losses, ...fileOnly];
  const report = importLossReport(file.name, missed, original !== null);
  const opened = hasPassword ? 'notify.xlsxOpenedWithPassword' : 'notify.xlsxOpened';
  const isPlain = missed.length === 0 || hasPassword || !original;
  if (isPlain) {
    ui.notify(t(original ? opened : 'notify.xlsxImported', { name }), 'info');
  }
  await opening.autoFitOnOpen(tab);
  if (tab.xlsx) {
    tab.xlsx.original = shownAs(tab.xlsx.original, xlsxShown(doc, tab)); // no change of the user's so far
  }
  if (missed.length > 0 && !original) {
    await ui.showLossReport(report);
  } else if (missed.length > 0) {
    // What a file keeps does not have to be read before the work on it; Check File… has the list too.
    ui.offer(t('notify.xlsxMissed', { name }), {
      label: t('notify.xlsxMissed.show'),
      run: () => void ui.showLossReport(report),
      applies: () => core.state.tabs.includes(tab),
    });
  }
  return tab;
}
