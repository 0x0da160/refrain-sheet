// SPDX-License-Identifier: MIT
/**
 * The Remove Duplicate Rows dialog: what it does, whether row 1 holds the
 * headings, the columns to compare (all at first), and a live count of the
 * rows that would be deleted. Nothing is deleted until the button that names
 * the count is pressed; the command layer counts
 * (`RemoveDuplicatesDialogInput.preview`) and deletes. Headings are shown as
 * text, never as HTML.
 */
import type {
  RemoveDuplicatesChoice,
  RemoveDuplicatesDialogInput,
  RemoveDuplicatesPreview,
} from '../../app/ports/ui-port';
import { t } from '../../app/i18n';
import { Undo2 } from 'lucide';
import { el } from '../dom';
import { callout } from '../callout';
import { tFormatted } from '../formatted-text';
import { formCheck, formSection } from './form-layout';
import { columnChecks } from './csv/column-choice';
import { dialogButton, helpDetails, openDialog } from './shared';

const number = (n: number): string => n.toLocaleString('en-US');

function checkbox(checked: boolean): HTMLInputElement {
  const box = el('input', { attrs: { type: 'checkbox' } });
  box.checked = checked;
  return box;
}

/**
 * Remove Duplicate Rows. Resolves with the confirmed options, or null when
 * cancelled. The count is taken again whenever an option changes, and the
 * button that deletes stays off until the count for the options on screen is
 * in and some row would go.
 */
export function chooseRemoveDuplicates(
  input: RemoveDuplicatesDialogInput,
): Promise<RemoveDuplicatesChoice | null> {
  return openDialog<RemoveDuplicatesChoice | null>(
    t('removeDuplicates.title'),
    null,
    (body, buttons, close) => {
      const headerRow = checkbox(input.offerHeaderRow);
      const columns = columnChecks(
        t('removeDuplicates.columns'),
        input.columns,
        () => true,
        () => void refresh(),
      );
      columns.relabel(headerRow.checked);
      const status = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
      const notes = el('div');
      const apply = dialogButton(t('removeDuplicates.applyIdle'), true, false, () => commit());
      apply.disabled = true;

      body.append(el('p', { text: t('removeDuplicates.intro') }));
      if (input.offerHeaderRow) {
        body.append(formCheck(headerRow, t('removeDuplicates.headerRow')));
      }
      body.append(
        formSection(t('removeDuplicates.columns'), columns.nodes),
        status,
        notes,
        callout('tip', tFormatted('removeDuplicates.undoNote'), Undo2),
        helpDetails(tFormatted('removeDuplicates.help')),
      );

      let ready: RemoveDuplicatesChoice | null = null;
      let sequence = 0;

      const choice = (): RemoveDuplicatesChoice => ({
        columns: columns.checked(),
        headerRow: input.offerHeaderRow && headerRow.checked,
      });

      const show = (preview: RemoveDuplicatesPreview): void => {
        notes.replaceChildren();
        status.textContent =
          preview.duplicates === 0
            ? t('removeDuplicates.none')
            : t('removeDuplicates.summary', { n: number(preview.duplicates), rows: number(preview.rows) });
        const note = (text: string): void => void notes.append(el('p', { className: 'dialog-note', text }));
        if (input.hiddenRows > 0) note(t('removeDuplicates.hiddenRows', { n: number(input.hiddenRows) }));
        if (preview.blank > 0) note(t('removeDuplicates.blank', { n: number(preview.blank) }));
        if (preview.undecodable > 0)
          note(t('removeDuplicates.undecodable', { n: number(preview.undecodable) }));
      };

      /** Take the count for the options on screen; the newest call wins. */
      const refresh = async (): Promise<void> => {
        const mine = ++sequence;
        const next = choice();
        ready = null;
        apply.disabled = true;
        apply.textContent = t('removeDuplicates.applyIdle');
        notes.replaceChildren();
        if (next.columns.length === 0) {
          status.className = 'dialog-error';
          status.textContent = t('removeDuplicates.noColumns');
          return;
        }
        status.className = '';
        status.textContent = t('removeDuplicates.counting');
        const preview = await input.preview(next);
        if (mine !== sequence || preview === null) {
          return;
        }
        show(preview);
        if (preview.duplicates > 0) {
          ready = next;
          apply.disabled = false;
          apply.textContent = t('removeDuplicates.apply', { n: number(preview.duplicates) });
        }
      };

      const commit = (): void => {
        if (ready) {
          close(ready);
        }
      };

      headerRow.addEventListener('change', () => {
        columns.relabel(headerRow.checked);
        void refresh();
      });
      (input.offerHeaderRow ? headerRow : columns.boxes[0])?.setAttribute('data-autofocus', 'true');
      buttons.append(
        dialogButton(t('removeDuplicates.cancel'), false, false, () => {
          sequence += 1;
          close(null);
        }),
        apply,
      );
      void refresh();
    },
    'lg',
  );
}
