// SPDX-License-Identifier: MIT
/**
 * What the options on screen would do, counted again whenever one of them
 * changes. The button that applies them stays off until the count for these
 * very options is in and something would change.
 */
import { t } from '../../../app/i18n';
import { el } from '../../dom';
import { dialogButton } from '../shared';

/** A pause in typing after which the options are counted. */
const TYPING_DELAY_MS = 250;

export interface LiveCountOptions<O, R> {
  /** The button while there is nothing to apply. */
  idleLabel: string;
  /** The options on screen, or what is missing in them. */
  options: () => O | string;
  /** Counts what `options` would do; null once a newer call took its place. */
  preview: (options: O) => Promise<R | null>;
  /** What the count says, what is shown below it, and the label of the button, or null when there is nothing to apply. */
  view: (outline: R, options: O) => { status: string; details: HTMLElement[]; apply: string | null };
  onApply: (options: O) => void;
}

export interface LiveCount {
  /** The line with the count, and what is shown below it. */
  nodes: HTMLElement[];
  apply: HTMLButtonElement;
  /** Applies the options, if their count is in. */
  commit(): void;
  /** Counts for the options on screen, after a pause when the user is typing. */
  refresh(isTyping?: boolean): void;
  /** Lets go of a count under way. */
  stop(): void;
}

/** The count of what the options of a dialog would do. */
export function liveCount<O, R>(input: LiveCountOptions<O, R>): LiveCount {
  const status = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
  const details = el('div');
  let ready: { options: O } | null = null;
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const commit = (): void => {
    if (ready) {
      stop();
      input.onApply(ready.options);
    }
  };
  const apply = dialogButton(input.idleLabel, true, false, commit);
  apply.disabled = true;

  const stop = (): void => {
    sequence += 1;
    clearTimeout(timer);
  };
  const count = async (): Promise<void> => {
    const mine = sequence;
    const options = input.options();
    status.className = typeof options === 'string' ? 'dialog-error' : '';
    status.textContent = typeof options === 'string' ? options : t('csvTable.counting');
    if (typeof options === 'string') {
      details.replaceChildren();
      return;
    }
    const outline = await input.preview(options);
    if (mine !== sequence || outline === null) {
      return;
    }
    const view = input.view(outline, options);
    status.textContent = view.status;
    details.replaceChildren(...view.details);
    if (view.apply !== null) {
      ready = { options };
      apply.disabled = false;
      apply.textContent = view.apply;
    }
  };
  const refresh = (isTyping = false): void => {
    stop();
    ready = null;
    apply.disabled = true;
    apply.textContent = input.idleLabel;
    if (isTyping) {
      timer = setTimeout(() => void count(), TYPING_DELAY_MS);
    } else {
      void count();
    }
  };
  return { nodes: [status, details], apply, commit, refresh, stop };
}

/** A line below a count. */
export const countNote = (text: string): HTMLElement => el('p', { className: 'dialog-note', text });
