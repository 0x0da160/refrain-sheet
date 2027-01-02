// SPDX-License-Identifier: MIT
/**
 * Opening the files in a `.zip` or `.gz` file: an only one right away, and of
 * several the ones the user picks. Each is taken as a file of its own, with no
 * place on disk, so that a save never goes into the packed file.
 */
import { initCsvEngine } from '../../core/csv/engine';
import { kindOfName } from '../../core/interchange/open-kind';
import { isPackedName, packedFiles, type PackedFile } from '../../core/interchange/packed-files';
import { isMinimalEdition } from '../edition';
import type { OpenedFile } from '../file-access';
import { t } from '../i18n';
import type { PackedFilePurpose, PackedFilesPort } from '../ports/packed-files-port';
import type { NotifyPort } from '../ports/ui-port';
import { getMaxFileSize } from '../settings';
import { LARGE_OPEN_BYTES, withBusyIfLarge, XLSX_EXTENSION } from './shared';

type UnpackPort = NotifyPort & PackedFilesPort;

/** Whether the name of a file says that the app opens it. */
function isOpenable({ name }: { name: string }): boolean {
  return name.toLowerCase().endsWith(XLSX_EXTENSION) || kindOfName(name) !== null;
}

/**
 * The files to take for `file`: itself when it is not a packed file, and
 * otherwise the ones in it the user picks, which are none when the user
 * cancels or nothing in it can be opened (the reason is shown).
 */
export async function filesToOpen(
  ui: UnpackPort,
  file: OpenedFile,
  purpose: PackedFilePurpose,
): Promise<OpenedFile[]> {
  if (!isPackedName(file.name) || isMinimalEdition() || file.tooLarge || file.size > getMaxFileSize()) {
    return [file];
  }
  // The engine that unpacks starts in the background.
  await initCsvEngine();
  const packed = packedFiles(file.name, file.bytes);
  if (!packed) {
    ui.notify(t('notify.packedDamaged', { name: file.name }), 'error');
    return [];
  }
  if (packed.some(({ folder, name }) => folder === 'xl' && name === 'workbook.xml')) {
    return [file]; // a workbook under another name
  }
  // An only file is opened whatever it is called, as it would be unpacked.
  const files = packed.length === 1 ? packed : packed.filter(isOpenable);
  if (files.length === 0) {
    ui.notify(t('notify.packedEmpty', { name: file.name }), 'error');
    return [];
  }
  const picked = files.length === 1 ? [0] : await ui.choosePackedFiles(file.name, files, purpose);
  const taken: OpenedFile[] = [];
  for (const i of picked ?? []) {
    const unpacked = await unpack(ui, files[i], file.name);
    if (unpacked) {
      taken.push(unpacked);
    }
  }
  return taken;
}

/** One file of `packedName` as if it had been picked by itself, or null when it cannot be unpacked (that is shown). */
async function unpack(ui: UnpackPort, file: PackedFile, packedName: string): Promise<OpenedFile | null> {
  const { name, size } = file;
  if (file.isLocked) {
    ui.notify(t('notify.packedLocked', { name: packedName }), 'error');
    return null;
  }
  if (size > getMaxFileSize()) {
    return { name, bytes: new Uint8Array(0), handle: null, size, tooLarge: true };
  }
  const bytes = await withBusyIfLarge(size > LARGE_OPEN_BYTES, ui, t('loading.opening', { name }), () =>
    file.unpack(),
  );
  if (!bytes) {
    ui.notify(t('notify.packedDamaged', { name }), 'error');
    return null;
  }
  return { name, bytes, handle: null, size: bytes.length };
}
