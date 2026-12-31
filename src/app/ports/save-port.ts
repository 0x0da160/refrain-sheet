// SPDX-License-Identifier: MIT
/**
 * The part of the UI port (`./ui-port.ts`, which re-exports it) that a save
 * or an export uses when it cannot write its file.
 */
import type { WriteFailure } from '../file-access';

/** A save or an export that made its bytes but could not write them (see `chooseAfterFailedSave`). */
export interface FailedSave extends WriteFailure {
  /**
   * What the file is: the file of a `tab`, whose changes stay unsaved until it
   * is written, an `export` of what is open, or an `extra` file made beside it,
   * such as steps or a picture.
   */
  of: 'tab' | 'export' | 'extra';
  /** The file that could not be written. */
  name: string;
  /**
   * The file that was to be overwritten, looked at again after the failure:
   * `unchanged`, `overwritten` when it was written but does not hold what it
   * should, or `unknown` when it is not certain. Null when there was none, since
   * the file was just picked, or the browser did not let one be picked.
   */
  original: 'unchanged' | 'overwritten' | 'unknown' | null;
  /** What may help, the best first. A download and going on editing are always offered. */
  next: ReadonlyArray<'retry' | 'saveAs'>;
}

/**
 * What to do about a save that failed: `retry` it, save to another file
 * (`saveAs`), `download` the file, or `keep` things as they are.
 */
export type AfterFailedSave = 'retry' | 'saveAs' | 'download' | 'keep';
