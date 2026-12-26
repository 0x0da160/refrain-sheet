// SPDX-License-Identifier: MIT
/** Reading a picked `.xlsx` file, and saying why when it cannot be read. */
import { initCsvEngine } from '../../core/csv/engine';
import { editableXlsx, type XlsxOriginal } from '../../core/interchange/xlsx/edit';
import { importXlsx, type XlsxImportError } from '../../core/interchange/xlsx/import';
import type { XlsxLoss } from '../../core/interchange/xlsx/losses';
import type { RsfDocument } from '../../core/rsf/document';
import type { OpenedFile } from '../file-access';
import { getLocale, t } from '../i18n';
import { sheetFontNamed } from '../sheet-font';
import type { NotifyPort } from '../ports/ui-port';
import { LARGE_OPEN_BYTES, withBusyIfLarge } from './shared';
import { xlsxShown } from './xlsx-look';

const REASONS: Record<XlsxImportError, string> = {
  'not-a-zip': 'dialog.xlsxInvalid.notAZip',
  'compound-file': 'dialog.xlsxInvalid.compoundFile',
  'missing-workbook': 'dialog.xlsxInvalid.missingWorkbook',
  'no-sheets': 'dialog.xlsxInvalid.noSheets',
  'corrupt-entry': 'dialog.xlsxInvalid.corruptEntry',
  'too-large': 'dialog.xlsxInvalid.tooLarge',
};

export interface ReadXlsx {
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
