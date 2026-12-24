// SPDX-License-Identifier: MIT
/** A one-line field of a small form, and what is wrong with its text once the form is sent. */
import { formFieldWithStatus } from './dialogs/form-layout';
import { el } from './dom';

export class CheckedField {
  readonly input: HTMLInputElement;
  readonly field: HTMLElement;
  private readonly status = el('p', { className: 'dialog-error', attrs: { role: 'alert' } });

  constructor(
    label: string,
    value: string,
    { hint, attrs }: { hint?: string; attrs?: Record<string, string> } = {},
  ) {
    this.input = el('input', {
      attrs: { type: 'text', autocomplete: 'off', spellcheck: 'false', ...attrs },
    }) as HTMLInputElement;
    this.input.value = value;
    this.input.addEventListener('input', () => this.say(''));
    this.field = formFieldWithStatus(label, this.input, this.status, hint);
    this.say('');
  }

  say(problem: string): void {
    this.status.textContent = problem;
    this.status.hidden = problem === '';
    this.input.setAttribute('aria-invalid', String(problem !== ''));
    if (problem !== '') this.input.focus();
  }
}
