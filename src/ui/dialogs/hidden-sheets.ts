// SPDX-License-Identifier: MIT
/** Sheet > Show Hidden Sheets…: a check box for each hidden sheet. `Dialogs` delegates to it. */
import { t } from '../../app/i18n';
import { textButton } from '../components/button';
import { el } from '../dom';
import { dialogButton, openDialog } from './shared';

/** Which of `sheets` to show again, `current` already picked, as is an only one. Null when cancelled. */
export function chooseHiddenSheets(
  sheets: readonly { id: string; name: string }[],
  current: string | null,
): Promise<string[] | null> {
  return openDialog<string[] | null>(
    t('dialog.showSheets.title'),
    null,
    (body, buttons, close) => {
      const boxes = sheets.map(({ id }) => {
        const box = el('input', { attrs: { type: 'checkbox' } });
        box.checked = id === current || sheets.length === 1;
        return box;
      });
      const ok = dialogButton(t('dialog.showSheets.ok'), true, false, () =>
        close(sheets.filter((_, i) => boxes[i].checked).map(({ id }) => id)),
      );
      const refresh = (): void => {
        ok.disabled = !boxes.some((box) => box.checked);
      };
      const setAll = (checked: boolean): void => {
        for (const box of boxes) box.checked = checked;
        refresh();
      };
      const list = el(
        'div',
        { className: 'check-list', attrs: { role: 'group', 'aria-label': t('dialog.showSheets.label') } },
        sheets.map(({ name }, i) =>
          el('label', { className: 'check-row' }, [boxes[i], el('span', { text: name })]),
        ),
      );
      list.addEventListener('change', refresh);
      boxes[
        Math.max(
          0,
          sheets.findIndex(({ id }) => id === current),
        )
      ].dataset.autofocus = 'true';
      if (sheets.length > 1) {
        const all = textButton({ label: t('dialog.showSheets.selectAll'), small: true });
        const none = textButton({ label: t('dialog.showSheets.selectNone'), small: true });
        all.addEventListener('click', () => setAll(true));
        none.addEventListener('click', () => setAll(false));
        body.append(el('div', { className: 'form-inline' }, [all, none]));
      }
      body.append(list);
      refresh();
      buttons.append(
        dialogButton(t('dialog.showSheets.cancel'), false, false, () => close(null)),
        ok,
      );
    },
    'sm',
  );
}
