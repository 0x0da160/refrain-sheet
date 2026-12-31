// SPDX-License-Identifier: MIT
/**
 * The two dialogs of Save and Make Change Record…
 * (`src/app/commands/change-record.ts`): before the save, the note, whether
 * the values go in and whether row 1 holds the headings; after it, the
 * button that saves the record, in a click of its own as the save picker
 * needs.
 */
import type { ChangeRecordOptions } from '../../core/csv/change-record';
import { CHANGE_RECORD_NOTE_MAX } from '../../core/csv/change-record';
import type { ChangeRecordSources } from '../../core/csv/change-record-html';
import { t } from '../../app/i18n';
import { oneAtATime } from '../components/button';
import { el } from '../dom';
import { formCheck, formField, formSection } from './form-layout';
import { dialogButton, openDialog } from './shared';

function checkbox(checked: boolean): HTMLInputElement {
  const input = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
  input.checked = checked;
  return input;
}

/** Ask what goes in `name`'s change record; null when cancelled. Nothing is saved here. */
export function askChangeRecord(name: string): Promise<ChangeRecordOptions | null> {
  return openDialog<ChangeRecordOptions | null>(
    t('changeRecord.dialog.title'),
    null,
    (body, buttons, close) => {
      const note = el('textarea', {
        attrs: { rows: '3', maxlength: String(CHANGE_RECORD_NOTE_MAX), spellcheck: 'false' },
      }) as HTMLTextAreaElement;
      const headingRow = checkbox(true);
      const leaveOut = checkbox(false);
      leaveOut.addEventListener('change', () => {
        headingRow.disabled = leaveOut.checked;
      });
      body.append(
        el('p', { text: t('changeRecord.dialog.lead', { name }) }),
        formSection(null, [
          formField(t('changeRecord.dialog.note'), note, t('changeRecord.dialog.noteHint')),
          formCheck(headingRow, t('changeRecord.dialog.headingRow')),
          formCheck(leaveOut, t('changeRecord.dialog.leaveOut')),
          el('p', { className: 'dialog-note', text: t('changeRecord.dialog.privacy') }),
          el('p', { className: 'dialog-note', text: t('changeRecord.dialog.proof') }),
        ]),
      );
      buttons.append(
        dialogButton(t('changeRecord.dialog.cancel'), false, false, () => close(null)),
        dialogButton(t('changeRecord.dialog.save'), true, true, () =>
          close({
            note: note.value.slice(0, CHANGE_RECORD_NOTE_MAX),
            values: !leaveOut.checked,
            headingRow: !leaveOut.checked && headingRow.checked,
          }),
        ),
      );
    },
  );
}

/**
 * The record `record` of the file `name` is ready, with what is known of
 * that file (`after`): Save Change Record… calls `write` inside its click
 * and shows the line it resolves with. The dialog stays open until closed,
 * so the record can be saved again.
 */
export function offerChangeRecord(
  name: string,
  record: string,
  after: ChangeRecordSources['after'],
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
