// SPDX-License-Identifier: MIT
/**
 * The one form layout of every dialog and side panel (design system D-47,
 * D-48): sections stacked `--section-gap` apart with a rule between titled
 * ones, fields `--stack-gap` apart, each a label above a full-width control
 * with its hint below. The styles are `.form-layout` in the design system's
 * `components/form.css`; a body takes that class to get them.
 */
import { el } from '../dom';
import { formattedParagraph } from '../formatted-text';
import { searchWhenLong } from '../searchable-select';

let fieldSeq = 0;

/**
 * One labelled control: the label on its own line above a full-width
 * control, so every field lines up on the same left edge whatever the
 * length of its label, and the hint (if any) below it. A long list of
 * choices gets a search field (`searchWhenLong`), but not one of plain
 * numbers in order (`data-numbers`: font sizes), which is read faster.
 */
export function formField(label: string, control: HTMLElement, hint?: string): HTMLElement {
  if (!control.id) {
    control.id = `form-field-${++fieldSeq}`;
  }
  const name = el('label', { className: 'form-field-label', text: label, attrs: { for: control.id } });
  const children: Node[] = [name, control];
  if (hint) {
    children.push(formattedParagraph(hint, 'dialog-note form-field-hint'));
  }
  const field = el('div', { className: 'form-field' }, children);
  if (control instanceof HTMLSelectElement && !control.dataset.numbers) {
    searchWhenLong(control, name);
  }
  return field;
}

/**
 * A {@link formField} whose control has a live status line (what is wrong
 * with the entry) right under it, before the hint.
 */
export function formFieldWithStatus(
  label: string,
  control: HTMLElement,
  status: HTMLElement,
  hint?: string,
): HTMLElement {
  const field = formField(label, control, hint);
  (control.closest('.searchable-select') ?? control).after(status);
  return field;
}

/** A checkbox or radio button with its label beside it, aligned on one row. */
export function formCheck(input: HTMLInputElement, label: string): HTMLLabelElement {
  return el('label', { className: 'form-check' }, [input, el('span', { text: label })]);
}

/**
 * A choice of a few short names, side by side as the segments of one
 * control: radio buttons, so the arrow keys move between them. `onChoose`
 * runs at once. `name` keeps the group apart from another one in the page.
 */
export function formSegments<T extends string>(
  label: string,
  name: string,
  choices: ReadonlyArray<readonly [value: T, text: string]>,
  current: T,
  onChoose: (value: T) => void,
): HTMLElement {
  return el(
    'div',
    { className: 'segments', attrs: { role: 'radiogroup', 'aria-label': label } },
    choices.map(([value, text]) => {
      const radio = el('input', {
        attrs: { type: 'radio', name, value, id: `${name}-${value}` },
      }) as HTMLInputElement;
      radio.checked = value === current;
      radio.addEventListener('change', () => onChoose(value));
      const segment = formCheck(radio, text);
      segment.classList.add('segment');
      return segment;
    }),
  );
}

/**
 * A group of fields, titled or not; a titled section after another is
 * separated from it by a rule.
 */
export function formSection(title: string | null, children: Node[]): HTMLElement {
  const section = el('section', { className: 'form-section' });
  if (title) {
    section.append(el('h3', { className: 'form-section-title', text: title }));
  }
  section.append(...children);
  return section;
}

/**
 * Short related fields side by side (paper and orientation, color and line
 * style): two columns in a dialog, as many as fit in a panel.
 */
export function formGrid(children: Node[]): HTMLElement {
  return el('div', { className: 'form-grid' }, children);
}

// ----- Controls -----

export function textInput(id: string, attrs: Record<string, string> = {}): HTMLInputElement {
  return el('input', { attrs: { type: 'text', id, ...attrs } });
}

export function checkBox(id: string, attrs: Record<string, string> = {}): HTMLInputElement {
  return el('input', { attrs: { type: 'checkbox', id, ...attrs } });
}

/** A `<select>` of `values`, each named by the text at `name(value)`. */
export function choiceOf<T extends string>(
  id: string,
  values: readonly T[],
  name: (value: T) => string,
  attrs: Record<string, string> = {},
): HTMLSelectElement {
  return el(
    'select',
    { attrs: { id, ...attrs } },
    values.map((value) => el('option', { text: name(value), attrs: { value } })),
  );
}
