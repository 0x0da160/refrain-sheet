// SPDX-License-Identifier: MIT
/** What the settings of an object are made of (`shape.ts`, `shadow.ts`). */
import type { SheetObject } from '../../core/workbook/sheet/objects';
import { colorField } from '../color-picker';
import { el } from '../dom';

export interface ObjectPanelContext {
  o: SheetObject;
  /** Editing is locked. */
  disabled: boolean;
  /** Make the shape `next`, as one undo step. */
  apply: (next: SheetObject) => void;
}

/** `o` with `key` set to `value`, or left out (the default) when `value` is undefined. */
export function withValue<K extends keyof SheetObject>(
  o: SheetObject,
  key: K,
  value: SheetObject[K] | undefined,
): SheetObject {
  const next = { ...o };
  if (value === undefined) {
    delete next[key];
  } else {
    next[key] = value;
  }
  return next;
}

export type Option = readonly [value: string, label: string];

export function selectOf(
  { disabled }: ObjectPanelContext,
  key: string,
  options: ReadonlyArray<Option | { label: string; options: readonly Option[] }>,
  current: string,
  onChange: (value: string) => void,
): HTMLSelectElement {
  const option = ([value, label]: Option): HTMLElement => el('option', { text: label, attrs: { value } });
  const box = el(
    'select',
    { attrs: { 'data-focus-key': key } },
    options.map((item) =>
      'options' in item
        ? el('optgroup', { attrs: { label: item.label } }, item.options.map(option))
        : option(item),
    ),
  );
  box.value = current;
  box.disabled = disabled;
  box.addEventListener('change', () => onChange(box.value));
  return box;
}

export function numberOf(
  { disabled }: ObjectPanelContext,
  key: string,
  value: number,
  onChange: (value: number) => void,
): HTMLInputElement {
  const box = el('input', { attrs: { type: 'number', 'data-focus-key': key } });
  box.value = String(value);
  box.disabled = disabled;
  box.addEventListener('change', () => {
    const next = Number(box.value);
    if (box.value.trim() !== '' && Number.isFinite(next)) onChange(next);
  });
  return box;
}

/** A color field (the shared picker) that reports each pick. */
export function colorOf(
  key: string,
  value: string,
  disabled: boolean,
  label: string,
  onChange: (value: string) => void,
): HTMLButtonElement {
  const field = colorField(null, value, label);
  field.dataset.focusKey = key;
  field.disabled = disabled;
  field.addEventListener('change', () => onChange(field.value.toLowerCase()));
  return field;
}
