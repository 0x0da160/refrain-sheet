// SPDX-License-Identifier: MIT
import type { OpenedFile } from '../file-access';

/** One of the two files a user picked to compare: an open one, or one chosen from the device. */
export type CompareFileChoice = { tabId: string } | { file: OpenedFile };

/** Everything the dialog of Data > Compare Two Files… needs. */
export interface CompareFilesInput {
  /** The open files, in the order of their tabs. */
  tabs: ReadonlyArray<{ id: string; name: string }>;
  /** The open files each side starts with, by id. */
  left: string | null;
  right: string | null;
  /** Show the file chooser; an empty list when it is cancelled. */
  pickFiles: () => Promise<OpenedFile[]>;
}

export interface CompareFilesPort {
  /** Pick the two files to compare; null when cancelled. */
  chooseFilesToCompare(
    input: CompareFilesInput,
  ): Promise<{ left: CompareFileChoice; right: CompareFileChoice } | null>;
}
