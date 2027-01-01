// SPDX-License-Identifier: MIT
/** The dialogs of a change record, of a save or of two compared files. */
import type { ChangeRecordOptions } from '../../core/csv/change-record';
import type { ChangeRecordSource } from '../../core/csv/change-record-html';

/** What a change record is about: the save of a file, or two files that were compared. */
export type RecordSubject =
  { of: 'save'; name: string } | { of: 'comparison'; before: string; after: string };

export interface ChangeRecordDialogsPort {
  /** Ask what goes in a record: the note, the values and, for a save, whether row 1 holds headings; or null. */
  askChangeRecord(subject: RecordSubject): Promise<ChangeRecordOptions | null>;
  /**
   * The record of the file `name` is ready, and `after` says what is known of that file, or that it was
   * compared. `write` saves the record as `record`, called in a click; resolves when closed.
   */
  offerChangeRecord(
    name: string,
    record: string,
    after: ChangeRecordSource | 'compared',
    write: () => Promise<string | null>,
  ): Promise<void>;
}
