// SPDX-License-Identifier: MIT
import type { FontDialogResult } from '../../app/commands';
import { t } from '../../app/i18n';
import { openFormPopover, popoverPlacement } from '../anchored-popover';
import { fontFamilySelect, fontSizeSelect } from '../font-choices';
import { atStart } from './shared';
import { formField } from './form-layout';
import { textButton } from '../components/button';

/**
 * Format > Font…: the selected cells' own font and size, in a popover
 * (design system D-53). Each list starts with the sheet's own (no font or
 * size of the cell's own); Apply sets both, and Use Sheet Font clears both.
 * Resolves null when closed with Escape or a press outside.
 */
export function chooseFont(current: FontDialogResult): Promise<FontDialogResult | null> {
  return openFormPopover<FontDialogResult>({
    placement: popoverPlacement(),
    title: t('dialog.font.title'),
    className: 'font-popover',
    build: (body, buttons, apply) => {
      const choice: FontDialogResult = { ...current };
      const family = fontFamilySelect(current.fontFamily, (value) => (choice.fontFamily = value), {
        id: 'format-font-family',
        'data-autofocus': 'true',
      });
      const size = fontSizeSelect(current.fontSize, (value) => (choice.fontSize = value), {
        id: 'format-font-size',
      });
      body.append(
        formField(t('dialog.font.family'), family, t('dialog.font.hint')),
        formField(t('dialog.font.size'), size),
      );
      buttons.append(
        atStart(
          textButton({
            label: t('dialog.font.clear'),
            onClick: () => apply({ fontFamily: null, fontSize: null }),
          }),
        ),
        textButton({ label: t('dialog.font.apply'), primary: true, onClick: () => apply({ ...choice }) }),
      );
    },
  });
}
