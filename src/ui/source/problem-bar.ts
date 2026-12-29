// SPDX-License-Identifier: MIT
import { CircleAlert } from 'lucide';
import { t } from '../../app/i18n';
import type { SourceProblem } from '../../core/source/validation';
import { el } from '../dom';
import { createIcon } from '../icon';
import { textButton } from '../components/button';

/**
 * The syntax-check line under a JSON or YAML worksheet's editor: the first
 * error with its line and column, and a button that puts the caret on it. A
 * text without an error has no line (design system D-100); only a screen
 * reader is told that there is none. It re-checks on its own shortly after each
 * edit (a burst of typing is checked once) and at once when the editor loses
 * focus, independent of the preview: the preview render is cancelled when an
 * edit commits, and the check used to ride it, so an error typed just before
 * clicking away was never reported. The owning view also calls
 * {@link check} after replacing the text programmatically.
 */

/** How long after the last keystroke the text is re-checked. */
const CHECK_DEBOUNCE_MS = 150;

/** What the editor does with each check's result. */
export interface SourceProblemHooks {
  /** Called after every check, with the error found or null. */
  readonly onCheck?: (problem: SourceProblem | null) => void;
  /** Scroll the editor so `offset` shows; without it the textarea is scrolled by an estimate. */
  readonly reveal?: (offset: number) => void;
}

/** What an error says, in the user's language when it is one this app recognises (else the parser's own words). */
function problemMessage(problem: SourceProblem): string {
  const { detail } = problem;
  switch (detail?.kind) {
    case 'continuation':
      return t('sourceCheck.continuation', { line: detail.valueLine });
    case 'unknownAlias':
      return t('sourceCheck.unknownAlias', { name: detail.name });
    case 'reason':
      return t(`sourceCheck.reason.${detail.reason}`, { char: detail.char ?? '', name: detail.name ?? '' });
    default:
      return problem.message;
  }
}

/** The error with its line and column, as the line under the editor says it. */
export function problemText(problem: SourceProblem): string {
  return t('sourceCheck.error', { line: problem.line, col: problem.col, message: problemMessage(problem) });
}

export class SourceProblemBar {
  readonly element: HTMLElement;
  private readonly text: HTMLElement;
  private readonly goTo: HTMLButtonElement;
  private problem: SourceProblem | null = null;
  private checkTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly textarea: HTMLTextAreaElement,
    private readonly validate: (text: string) => SourceProblem | null,
    /** Locale key of the "no syntax errors" message, e.g. `sourceCheck.validJson`. */
    private readonly validKey: string,
    private readonly hooks: SourceProblemHooks = {},
  ) {
    const icon = el('span', { className: 'source-problem-icon' }, [
      createIcon(CircleAlert, 'source-problem-glyph', 14),
    ]);
    this.text = el('span', { className: 'source-problem-text' });
    this.goTo = textButton({ label: t('sourceCheck.goTo'), small: true, className: 'source-problem-goto' });
    this.goTo.addEventListener('click', () => this.revealProblem());
    // Out of sight rather than hidden while there is no error: a live region
    // is only read out when it was there before its words changed.
    this.element = el('div', { className: 'source-problem-bar' }, [
      el('span', { className: 'source-problem-status', attrs: { role: 'status' } }, [icon, this.text]),
      this.goTo,
    ]);
    this.textarea.addEventListener('input', () => this.scheduleCheck());
    this.textarea.addEventListener('blur', () => {
      if (this.checkTimer !== null) {
        this.check();
      }
    });
    this.check();
  }

  /** The error currently shown, or null when the text has none. */
  get current(): SourceProblem | null {
    return this.problem;
  }

  private scheduleCheck(): void {
    if (this.checkTimer !== null) {
      clearTimeout(this.checkTimer);
    }
    this.checkTimer = setTimeout(() => this.check(), CHECK_DEBOUNCE_MS);
  }

  /** Re-check the textarea's current text now and update the line. */
  check(): void {
    if (this.checkTimer !== null) {
      clearTimeout(this.checkTimer);
      this.checkTimer = null;
    }
    const problem = this.validate(this.textarea.value);
    this.problem = problem;
    this.element.classList.toggle('has-problem', problem !== null);
    this.element.classList.toggle('visually-hidden', problem === null);
    this.goTo.hidden = problem === null;
    if (problem) {
      const where = problemText(problem);
      this.text.textContent =
        problem.count > 1 ? `${where} ${t('sourceCheck.moreErrors', { n: problem.count - 1 })}` : where;
      this.text.dataset.tooltip = this.text.textContent;
    } else {
      this.text.textContent = t(this.validKey);
      delete this.text.dataset.tooltip;
    }
    this.hooks.onCheck?.(problem);
  }

  /** Put the caret on the error and bring it into view (Go to Error, and Check Syntax). */
  revealProblem(): void {
    if (!this.problem) {
      return;
    }
    const offset = Math.min(this.problem.offset, this.textarea.value.length);
    this.textarea.focus();
    this.textarea.setSelectionRange(offset, offset);
    if (this.hooks.reveal) {
      this.hooks.reveal(offset);
      return;
    }
    // Scroll the caret's line into view: textareas do not always do it on a
    // programmatic selection change.
    const lineHeight = Number.parseFloat(getComputedStyle(this.textarea).lineHeight) || 20;
    const top = (this.problem.line - 1) * lineHeight;
    if (
      top < this.textarea.scrollTop ||
      top > this.textarea.scrollTop + this.textarea.clientHeight - lineHeight
    ) {
      this.textarea.scrollTop = Math.max(0, top - this.textarea.clientHeight / 3);
    }
  }
}
