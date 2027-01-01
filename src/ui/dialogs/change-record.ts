// SPDX-License-Identifier: MIT
/**
 * The two dialogs of a change record, of a save
 * (`src/app/commands/change-record.ts`) or of two compared files
 * (`src/app/commands/compare/record.ts`): first the note, whether the values
 * go in and, for a save, whether row 1 holds the headings; then the button
 * that saves the record, in a click of its own as the save picker needs.
 */
import type { ChangeRecordOptions } from '../../core/csv/change-record';
import { CHANGE_RECORD_NOTE_MAX } from '../../core/csv/change-record';
import type { ChangeRecordSource } from '../../core/csv/change-record-html';
import { t } from '../../app/i18n';
import type { RecordSubject } from '../../app/ports/change-record-port';
import { oneAtATime } from '../components/button';
import { el } from '../dom';
import { formCheck, formField, formSection } from './form-layout';
import { dialogButton, openDialog } from './shared';

function checkbox(checked: boolean): HTMLInputElement {
  const input = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
  input.checked = checked;
  return input;
}

/** Ask what goes in the change record of `subject`; null when cancelled. Nothing is saved here. */
export function askChangeRecord(subject: RecordSubject): Promise<ChangeRecordOptions | null> {
  const isSave = subject.of === 'save';
  return openDialog<ChangeRecordOptions | null>(
    t('changeRecord.dialog.title'),
    null,
    (body, buttons, close) => {
      const note = el('textarea', {
        attrs: { rows: '3', maxlength: String(CHANGE_RECORD_NOTE_MAX), spellcheck: 'false' },
      }) as HTMLTextAreaElement;
      const headingRow = checkbox(true);
      const leaveOut = checkbox(false);
      body.append(
        el('p', {
          text: isSave
            ? t('changeRecord.dialog.lead', { name: subject.name })
            : t('changeRecord.dialog.leadCompared', { before: subject.before, after: subject.after }),
        }),
        formSection(null, [
          formField(t('changeRecord.dialog.note'), note, t('changeRecord.dialog.noteHint')),
          // A comparison has found its headings already.
          ...(isSave ? [formCheck(headingRow, t('changeRecord.dialog.headingRow'))] : []),
          formCheck(leaveOut, t('changeRecord.dialog.leaveOut')),
          el('p', { className: 'dialog-note', text: t('changeRecord.dialog.privacy') }),
          el('p', { className: 'dialog-note', text: t('changeRecord.dialog.proof') }),
        ]),
      );
      buttons.append(
        dialogButton(t('changeRecord.dialog.cancel'), false, false, () => close(null)),
        dialogButton(t(isSave ? 'changeRecord.dialog.save' : 'changeRecord.dialog.make'), true, true, () =>
          close({
            note: note.value.slice(0, CHANGE_RECORD_NOTE_MAX),
            values: !leaveOut.checked,
            headingRow: headingRow.checked,
          }),
        ),
      );
    },
  );
}

/**
 * The record `record` of the file `name` is ready, with what is known of
 * that file (`after`), or for two compared files `compared`: Save Change
 * Record… calls `write` inside its click
 * and shows the line it resolves with. The dialog stays open until closed,
 * so the record can be saved again.
 */
export function offerChangeRecord(
  name: string,
  record: string,
  after: ChangeRecordSource | 'compared',
  write: () => Promise<string | null>,
): Promise<void> {
  return openDialog<void>(t('changeRecord.ready.title'), undefined, (body, buttons, close) => {
    const status = el('p', { className: 'dialog-note', attrs: { role: 'status' } });
    body.append(el('p', { text: t(`changeRecord.ready.${after}`, { name, record }) }), status);
    buttons.append(
      dialogButton(t('dialog.close'), false, false, () => close(undefined)),
      dialogButton(
        t('changeRecord.ready.write'),
        true,
        true,
        // Called inside the click: the browser's save picker needs it.
        oneAtATime(async () => {
          const line = await write();
          if (line !== null) {
            status.textContent = line;
          }
        }),
      ),
    );
  });
}
