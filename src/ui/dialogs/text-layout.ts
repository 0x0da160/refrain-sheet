// SPDX-License-Identifier: MIT
import type { LongText, TextLayoutChoice } from '../../app/commands';
import { t } from '../../app/i18n';
import {
  isTextRotation,
  MAX_INDENT,
  MAX_ROTATION,
  TEXT_SPREADS,
  type TextRotation,
  type TextSpread,
} from '../../core/workbook/cell/text-layout';
import { openFormPopover, popoverPlacement } from '../anchored-popover';
import { textButton } from '../components/button';
import { el } from '../dom';
import { formField, formGrid } from './form-layout';
import { submitOnEnter } from './shared';

const LONG_TEXTS: readonly LongText[] = ['sheet', 'cut', 'ellipsis', 'wrap', 'shrink'];

/** The turns the list offers by name; any other is typed in degrees. */
const TURNS: Readonly<Record<string, TextRotation | null>> = {
  none: null,
  stacked: 'stacked',
  up90: 90,
  down90: -90,
  up45: 45,
  down45: -45,
};
const TYPED_TURN = 'typed';

function selectOf(
  id: string,
  options: ReadonlyArray<readonly [value: string, label: string]>,
  current: string,
): HTMLSelectElement {
  const select = el(
    'select',
    { attrs: { id } },
    options.map(([value, label]) => el('option', { text: label, attrs: { value } })),
  ) as HTMLSelectElement;
  select.value = current;
  return select;
}

const numberInput = (id: string, min: number, max: number, value: number): HTMLInputElement =>
  el('input', {
    attrs: { id, type: 'number', min: String(min), max: String(max), step: '1', value: String(value) },
  }) as HTMLInputElement;

/** The whole number in a field, kept in its range; 0 for none. */
const numberIn = (input: HTMLInputElement): number =>
  Math.max(Number(input.min), Math.min(Number(input.max), Math.round(Number(input.value) || 0)));

/**
 * Format > Alignment & Merging > Text Wrapping & Direction…: how the text of
 * the selected cells is laid out in them, in a popover (design system D-53)
 * filled in from the first of them. Apply resolves with what was changed
 * alone, so what differs between the cells and was not touched stays.
 */
export function chooseTextLayout(
  current: TextLayoutChoice,
  hasEllipsis: boolean,
): Promise<Partial<TextLayoutChoice> | null> {
  return openFormPopover<Partial<TextLayoutChoice>>({
    placement: popoverPlacement(),
    title: t('dialog.textLayout.title'),
    className: 'text-layout-popover',
    build: (body, buttons, apply) => {
      const long = selectOf(
        'text-layout-long',
        LONG_TEXTS.filter((value) => hasEllipsis || value !== 'ellipsis').map((value) => [
          value,
          t(`dialog.textLayout.long.${value}`),
        ]),
        current.long,
      );
      long.dataset.autofocus = 'true';
      const spread = selectOf(
        'text-layout-spread',
        ['', ...TEXT_SPREADS].map((value) => [value, t(`dialog.textLayout.spread.${value || 'none'}`)]),
        current.spread ?? '',
      );
      const indent = numberInput('text-layout-indent', 0, MAX_INDENT, current.indent);
      const named = Object.entries(TURNS).find(([, turn]) => turn === current.rotation)?.[0];
      const turn = selectOf(
        'text-layout-turn',
        [...Object.keys(TURNS), TYPED_TURN].map((value) => [value, t(`dialog.textLayout.turn.${value}`)]),
        named ?? TYPED_TURN,
      );
      const angle = numberInput(
        'text-layout-angle',
        -MAX_ROTATION,
        MAX_ROTATION,
        typeof current.rotation === 'number' ? current.rotation : 0,
      );
      const angleField = formField(t('dialog.textLayout.angle'), angle, t('dialog.textLayout.angleHint'));
      const showAngle = (): void => {
        angleField.hidden = turn.value !== TYPED_TURN;
      };
      turn.addEventListener('change', showAngle);
      showAngle();

      const rotation = (): TextRotation | null => {
        const typed = numberIn(angle);
        return turn.value === TYPED_TURN ? (isTextRotation(typed) ? typed : null) : TURNS[turn.value];
      };
      const submit = (): void => {
        const chosen: TextLayoutChoice = {
          long: long.value as LongText,
          indent: numberIn(indent),
          rotation: rotation(),
          spread: (spread.value || null) as TextSpread | null,
        };
        const changed = (Object.keys(chosen) as Array<keyof TextLayoutChoice>).filter(
          (key) => chosen[key] !== current[key],
        );
        apply(Object.fromEntries(changed.map((key) => [key, chosen[key]])));
      };
      submitOnEnter(indent, submit);
      submitOnEnter(angle, submit);
      body.append(
        formField(t('dialog.textLayout.long'), long),
        formGrid([
          formField(t('dialog.textLayout.turn'), turn),
          formField(t('dialog.textLayout.indent'), indent),
        ]),
        angleField,
        formField(t('dialog.textLayout.spread'), spread),
      );
      buttons.append(textButton({ label: t('dialog.textLayout.apply'), primary: true, onClick: submit }));
    },
  });
}
