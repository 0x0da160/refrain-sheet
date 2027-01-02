// SPDX-License-Identifier: MIT
/**
 * A thing to choose that needs an icon or a line about it: a kind of sheet,
 * a file, a type of file (design system D-82). A list of plain names is a
 * `<select>`, a few short ones `formSegments`. Styles: `.choice` in
 * `design-system/app/css/components/choice.css`.
 */
import type { IconNode } from 'lucide';
import { el } from '../dom';
import { createIcon } from '../icon';
import { partButton } from './button';

export interface ChoiceContent {
  name: string;
  /** A line that says what it is, or when it was used. */
  note?: string;
  icon?: IconNode;
}

function content({ name, note, icon }: ChoiceContent): Node[] {
  return [
    ...(icon ? [createIcon(icon, '', 16)] : []),
    el('span', { className: 'choice-text' }, [
      el('span', { className: 'choice-name', text: name }),
      ...(note ? [el('span', { className: 'choice-note', text: note })] : []),
    ]),
  ];
}

/** A choice taken at once by a press. */
export function choiceButton(
  options: ChoiceContent & { className?: string; attrs?: Record<string, string>; onClick: () => void },
): HTMLButtonElement {
  const button = partButton(
    'choice',
    { className: options.className, attrs: options.attrs },
    content(options),
  );
  button.addEventListener('click', options.onClick);
  return button;
}

/** The same line for a list that only tells. */
export function choiceLine(options: ChoiceContent & { className?: string }): HTMLElement {
  return el('div', { className: options.className ? `choice ${options.className}` : 'choice' }, [
    ...content(options),
  ]);
}

/** One of several, `radio` keeping which one is on. */
export function choiceRadio(
  radio: HTMLInputElement,
  options: ChoiceContent & { className?: string },
): HTMLLabelElement {
  return el('label', { className: options.className ? `choice ${options.className}` : 'choice' }, [
    radio,
    ...content(options),
  ]);
}
