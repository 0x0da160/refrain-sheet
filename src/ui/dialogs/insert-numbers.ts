// SPDX-License-Identifier: MIT
/**
 * Edit > Lines > Insert Numbers…: the first text to put in, and by how much its
 * number grows from one place to the next (`src/core/source/numbering.ts`).
 */
import type { NumberPlaces } from '../../app/ports/source-port';
import { t } from '../../app/i18n';
import { joinList } from '../../app/list-text';
import { numbersFrom } from '../../core/source/numbering';
import { el } from '../dom';
import { formField, formFieldWithStatus, formSection, textInput } from './form-layout';
import { dialogButton, openDialog, submitOnEnter } from './shared';

/** How many texts the preview starts with, before the last one. */
const SHOWN = 3;

/** Asks what to number the places with, and gives the text for each of them, or null when cancelled. */
export function chooseNumbers({ count, lineStarts }: NumberPlaces): Promise<string[] | null> {
  return openDialog<string[] | null>(
    t('numbers.title'),
    null,
    (body, buttons, close) => {
      const first = textInput('numbers-first', { value: '1', 'data-autofocus': 'true', autocomplete: 'off' });
      const step = el('input', {
        attrs: { type: 'number', id: 'numbers-step', step: '1', value: '1', inputmode: 'numeric' },
      });
      const status = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
      const texts = (): string[] | null => numbersFrom(first.value, Math.round(Number(step.value)), count);
      const submit = (): void => {
        const made = texts();
        if (made) {
          close(made);
        }
      };
      const insert = dialogButton(t('numbers.insert'), true, false, submit);
      const show = (): void => {
        const made = texts();
        insert.disabled = made === null;
        status.className = made ? '' : 'dialog-error';
        status.textContent = made
          ? t('numbers.preview', {
              list: joinList(made.slice(0, SHOWN)) + (count > SHOWN ? ` … ${made[count - 1]}` : ''),
            })
          : t('numbers.noNumber');
      };
      first.addEventListener('input', show);
      step.addEventListener('input', show);
      submitOnEnter(first, submit);
      submitOnEnter(step, submit);
      show();
      const where = t(lineStarts ? 'numbers.atLineStarts' : 'numbers.atCursors', {
        n: count.toLocaleString('en-US'),
      });
      body.append(
        el('p', { className: 'dialog-note', text: where }),
        formSection(null, [
          formFieldWithStatus(t('numbers.first'), first, status, t('numbers.first.hint')),
          formField(t('numbers.step'), step),
        ]),
      );
      buttons.append(
        dialogButton(t('numbers.cancel'), false, false, () => close(null)),
        insert,
      );
    },
    'sm',
  );
}
