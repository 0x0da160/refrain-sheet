// SPDX-License-Identifier: MIT
/**
 * Reading a file only to compare it: the same documents that opening it makes,
 * without a tab, and without the questions about its encoding or its rows that
 * matter only to someone about to edit it.
 */
import { initCsvEngine } from '../../../core/csv/engine';
import { LosslessDocument } from '../../../core/csv/lossless-document';
import type { EditorDocument } from '../../../core/editor-document';
import { isUtf16, detectEncoding } from '../../../core/csv/encoding';
import { sniffContentKind, type OpenAsKind } from '../../../core/interchange/open-kind';
import { decodeTextFile, type TextFileKind } from '../../../core/interchange/text-file';
import { RsfDocument } from '../../../core/rsf/document';
import type { OpenedFile } from '../../file-access';
import { getLocale, t } from '../../i18n';
import type { LoadedFile } from '../../state/comparisons';
import { defaultSheetName } from '../../state/defaults';
import type { FileIoCommands } from '../file-io';
import { kindOfName } from '../file-open';
import { loadRecords } from '../jsonl-open';
import { LARGE_OPEN_BYTES, withBusyIfLarge, XLSX_EXTENSION } from '../shared';
import { readXlsxFile } from '../xlsx-open';

/** Whether the bytes are not text: a zero byte, outside UTF-16, stands in no text file. */
function isBinary(bytes: Uint8Array): boolean {
  return bytes.includes(0) && !isUtf16(detectEncoding(bytes).encoding);
}

/** What to read `file` as: by its name, then by its content, and as plain text when neither says. */
function kindOf(file: OpenedFile): Exclude<OpenAsKind, 'jsonTable'> | 'xlsx' {
  if (file.name.toLowerCase().endsWith(XLSX_EXTENSION)) {
    return 'xlsx';
  }
  return kindOfName(file.name) ?? sniffContentKind(file.bytes) ?? 'text';
}

/** A text file's document, holding what `file` says as a `kind` text. */
export function readAsText(file: OpenedFile, kind: TextFileKind): LoadedFile & { doc: RsfDocument } {
  const { text, format } = decodeTextFile(file.bytes, kind);
  const doc = RsfDocument.fromSourceText(file.name, kind, text, defaultSheetName(), getLocale());
  return { doc, file, textFile: format };
}

/** The document `file` holds, or null when it cannot be compared (the reason is shown). */
export async function loadToCompare(core: FileIoCommands, file: OpenedFile): Promise<LoadedFile | null> {
  if (await core.opening.refuseTooLarge(file)) {
    return null;
  }
  const kind = kindOf(file);
  const holding = (doc: EditorDocument | undefined): LoadedFile | null =>
    doc ? { doc, file, textFile: null } : null;
  if (kind === 'xlsx') {
    return holding((await readXlsxFile(core.ui, file))?.doc);
  }
  if (kind === 'rsf') {
    return holding((await core.opening.loadRsf(file))?.doc);
  }
  if (isBinary(file.bytes)) {
    core.ui.notify(t('notify.compareBinary', { name: file.name }), 'error');
    return null;
  }
  if (kind === 'csv') {
    return withBusyIfLarge(
      file.size > LARGE_OPEN_BYTES,
      core.ui,
      t('loading.opening', { name: file.name }),
      async () => {
        await initCsvEngine();
        return holding(LosslessDocument.fromBytes(file.bytes));
      },
    );
  }
  if (kind === 'jsonl') {
    const read = await loadRecords(core.ui, file, 'jsonl');
    return read.ok ? holding(read.doc) : readAsText(file, 'text');
  }
  return readAsText(file, kind);
}
