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
} from '../../app/ui-port';
import { t } from '../../app/i18n';
import { Undo2 } from 'lucide';
import { el } from '../dom';
import { callout } from '../callout';
import { tFormatted } from '../formatted-text';
import { formCheck, formSection } from './form-layout';
import { dialogButton, helpDetails, openDialog } from './shared';

const number = (n: number): string => n.toLocaleString('en-US');

/** A heading longer than this shows its start and an ellipsis. */
const HEADING_CHARS = 60;

function checkbox(checked: boolean): HTMLInputElement {
  const box = el('input', { attrs: { type: 'checkbox' } });
  box.checked = checked;
  return box;
}

/** "A" or "A: name", the heading cut short when long. */
function columnText(letter: string, heading: string, headerRow: boolean): string {
  if (!headerRow || heading === '') {
    return letter;
  }
  const chars = Array.from(heading);
  const shown = chars.length > HEADING_CHARS ? `${chars.slice(0, HEADING_CHARS).join('')}…` : heading;
  return t('removeDuplicates.column', { letter, heading: shown });
}

/** One checkbox per column (all checked), with buttons to check all or none; labels follow `headerRow`. */
function columnPicker(
  input: RemoveDuplicatesDialogInput,
  headerRow: HTMLInputElement,
): {
  nodes: HTMLElement[];
  boxes: HTMLInputElement[];
  all: HTMLButtonElement;
  none: HTMLButtonElement;
  relabel: () => void;
} {
  const boxes = input.columns.map(() => checkbox(true));
  const labels = input.columns.map(() => el('span', { className: 'filter-value-text' }));
  const relabel = (): void => {
    input.columns.forEach((column, i) => {
      labels[i].textContent = columnText(column.letter, column.heading, headerRow.checked);
    });
  };
  relabel();
  const list = el(
    'div',
    { className: 'filter-value-list', attrs: { role: 'group', 'aria-label': t('removeDuplicates.columns') } },
    boxes.map((box, i) => el('label', { className: 'filter-value' }, [box, labels[i]])),
  );
  const button = (key: string): HTMLButtonElement =>
    el('button', { className: 'panel-button', text: t(key), attrs: { type: 'button' } });
  const all = button('removeDuplicates.selectAll');
  const none = button('removeDuplicates.selectNone');
  return { nodes: [el('div', { className: 'form-inline' }, [all, none]), list], boxes, all, none, relabel };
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
      const picker = columnPicker(input, headerRow);
      const { boxes } = picker;
      const status = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
      const notes = el('div');
      const apply = dialogButton(t('removeDuplicates.applyIdle'), true, false, () => commit());
      apply.disabled = true;

      body.append(el('p', { text: t('removeDuplicates.intro') }));
      if (input.offerHeaderRow) {
        body.append(formCheck(headerRow, t('removeDuplicates.headerRow')));
      }
      body.append(
        formSection(t('removeDuplicates.columns'), picker.nodes),
        status,
        notes,
        callout('tip', tFormatted('removeDuplicates.undoNote'), Undo2),
        helpDetails(tFormatted('removeDuplicates.help')),
      );

      let ready: RemoveDuplicatesChoice | null = null;
      let sequence = 0;

      const choice = (): RemoveDuplicatesChoice => ({
        columns: boxes.flatMap((box, i) => (box.checked ? [i] : [])),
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

      const setAll = (checked: boolean): void => {
        for (const box of boxes) box.checked = checked;
        void refresh();
      };
      picker.all.addEventListener('click', () => setAll(true));
      picker.none.addEventListener('click', () => setAll(false));
      for (const box of boxes) {
        box.addEventListener('change', () => void refresh());
      }
      headerRow.addEventListener('change', () => {
        picker.relabel();
        void refresh();
      });
      (input.offerHeaderRow ? headerRow : (boxes[0] ?? null))?.setAttribute('data-autofocus', 'true');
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
