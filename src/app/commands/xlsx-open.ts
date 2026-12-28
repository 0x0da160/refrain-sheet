// SPDX-License-Identifier: MIT
/** Showing a `.xlsx` file in a new tab, and saying why when it cannot be read. */
import { initCsvEngine } from '../../core/csv/engine';
import { editableXlsx, shownAs, type XlsxOriginal } from '../../core/interchange/xlsx/edit';
import { importXlsx, type XlsxImportError } from '../../core/interchange/xlsx/import';
import type { XlsxLoss } from '../../core/interchange/xlsx/losses';
import type { RsfDocument } from '../../core/rsf/document';
import type { OpenedFile } from '../file-access';
import { getLocale, t } from '../i18n';
import { sheetFontNamed } from '../sheet-font';
import type { NotifyPort } from '../ports/ui-port';
import type { Tab } from '../state';
import type { FileIoCommands } from './file-io';
import { LARGE_OPEN_BYTES, withBusyIfLarge } from './shared';
import { xlsxShown } from './xlsx-look';
import { importLossReport } from './xlsx-report';
import { rsfNameOf } from './xlsx-save';

const REASONS: Record<XlsxImportError, string> = {
  'not-a-zip': 'dialog.xlsxInvalid.notAZip',
  'compound-file': 'dialog.xlsxInvalid.compoundFile',
  'missing-workbook': 'dialog.xlsxInvalid.missingWorkbook',
  'no-sheets': 'dialog.xlsxInvalid.noSheets',
  'corrupt-entry': 'dialog.xlsxInvalid.corruptEntry',
  'too-large': 'dialog.xlsxInvalid.tooLarge',
};

interface ReadXlsx {
  doc: RsfDocument;
  /** What the workbook could not take over from the file. */
  losses: XlsxLoss[];
  /** The file as changes can be saved into it, or null when only a new file can be made of it. */
  original: XlsxOriginal | null;
}

/** The workbook `file` holds, or null when it cannot be read (the reason is shown). */
export async function readXlsxFile(
  ui: NotifyPort,
  file: Pick<OpenedFile, 'name' | 'bytes'>,
): Promise<ReadXlsx | null> {
  const { name, bytes } = file;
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
    await ui.showMessage(
      t('dialog.xlsxInvalid.title'),
      t('dialog.xlsxInvalid.message', { name, reason: t(REASONS[read.error]) }),
    );
    return null;
  }
  const { doc, losses, font, original } = read;
  doc.fileFont = font === null ? undefined : (sheetFontNamed(font) ?? undefined);
  return { doc, losses, original };
}

/**
 * Show a `.xlsx` workbook in a new tab, or nothing when it cannot be read
 * (the reason is shown). The tab keeps the file's handle and name, and a
 * save writes the changed cells into that file (see `XlsxSaving`). A file
 * that cannot be changed that way becomes a new `.rsf` tab with no file
 * behind it. What the workbook could not take over from the file is listed
 * once it is open. `madeHere`: the app wrote the bytes (the sample), so the
 * tab is a new document rather than an opened file.
 */
export async function showXlsx(
  core: FileIoCommands,
  file: Pick<OpenedFile, 'name' | 'bytes' | 'handle' | 'stamp'>,
  madeHere = false,
): Promise<Tab | null> {
  const { ui, state, opening } = core;
  const read = await readXlsxFile(ui, file);
  if (!read) {
    return null;
  }
  const { doc, losses, original } = read;
  const name = original ? file.name : rsfNameOf(file.name);
  doc.name = name;
  const handle = original ? file.handle : null;
  if (!original) {
    doc.markUnsaved();
  }
  const tab = state.addTab(name, doc, handle, !madeHere, {
    rsfSaveExplained: true, // opened as a spreadsheet file; no explanation needed
    freeze: doc.activeSheet.view.freeze,
    ...(original && {
      xlsx: { original, accepted: new Set(), zoomed: new Set(), madeHere },
      diskStamp: handle ? (file.stamp ?? null) : null,
      fileSize: madeHere ? null : file.bytes.length,
    }),
  });
  if (!madeHere) {
    ui.notify(t(original ? 'notify.xlsxOpened' : 'notify.xlsxImported', { name }), 'info');
  }
  await opening.autoFitOnOpen(tab);
  if (tab.xlsx) {
    tab.xlsx.original = shownAs(tab.xlsx.original, xlsxShown(doc, tab)); // no change of the user's so far
  }
  if (losses.length > 0) {
    await ui.showLossReport(importLossReport(file.name, losses, original !== null));
  }
  return tab;
}
