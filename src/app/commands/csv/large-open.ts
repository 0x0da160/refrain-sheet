// SPDX-License-Identifier: MIT
/**
 * Before a large CSV file is opened: about how much memory it takes. When a
 * device does not have that much, the browser ends the whole tab, and with it
 * go the unsaved changes of every file open in it. The app cannot know how
 * much is free, so it tells what it needs and lets the user choose.
 */
import { memoryToOpen } from '../../../core/csv/memory-use';
import type { OpenedFile } from '../../file-access';
import { t } from '../../i18n';
import { inGiB } from '../../open-failure';
import type { FileIoCommands } from '../file-io';

const GIB = 1024 ** 3;

/** What part of the memory of the device may be taken before it is asked about. */
const ASKED_FROM = 1 / 4;

/** The memory of a device whose browser does not tell it, in GiB. */
const USUAL_MEMORY = 8;

/** Whether `bytes` of memory are so much of what the device has that the user is asked before they are used. */
export function isMuchMemory(bytes: number): boolean {
  const { deviceMemory = USUAL_MEMORY } = navigator as Navigator & { deviceMemory?: number };
  return bytes > deviceMemory * GIB * ASKED_FROM;
}

/** Whether to open the CSV file `file`. Asked only when it takes much of the memory of the device. */
export async function mayOpenCsv({ ui, state, saveTab }: FileIoCommands, file: OpenedFile): Promise<boolean> {
  const memory = memoryToOpen(file.bytes);
  if (!isMuchMemory(memory)) {
    return true;
  }
  const unsaved = state.tabs.filter((tab) => tab.doc.isDirty);
  const choice = await ui.confirmLargeOpen({
    name: file.name,
    size: Math.ceil(file.size / 1024 ** 2),
    memory: inGiB(memory),
    unsaved: unsaved.length,
  });
  if (choice !== 'saveAndOpen') {
    return choice === 'open';
  }
  for (const tab of unsaved) {
    if (!(await saveTab(tab))) {
      // Why not was told by the save.
      ui.notify(t('notify.notOpenedUnsaved', { name: file.name, unsaved: tab.name }), 'warn');
      return false;
    }
  }
  return true;
}
