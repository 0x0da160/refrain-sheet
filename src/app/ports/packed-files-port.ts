// SPDX-License-Identifier: MIT
/** The list of the files in a packed one (`.zip`), to pick from. */

/** One row of the list. */
export interface PackedFileChoice {
  /** The folders it is in; empty at the top. */
  folder: string;
  name: string;
  /** How many bytes it is once unpacked. */
  size: number;
}

/** What they are picked for: to open any number of them, or to compare one. */
export type PackedFilePurpose = 'open' | 'compare';

export interface PackedFilesPort {
  /** Ask which of the files in `name` to take. Resolves to their places in `files`, or null when cancelled. */
  choosePackedFiles(
    name: string,
    files: readonly PackedFileChoice[],
    purpose: PackedFilePurpose,
  ): Promise<number[] | null>;
}
