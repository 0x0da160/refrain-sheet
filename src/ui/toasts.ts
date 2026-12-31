// SPDX-License-Identifier: MIT
/**
 * Toasts: short notices at the bottom centre of the sheet (design system
 * D-66), clear of the toolbar, the formula bar and a docked panel. On a
 * phone they sit just above the bars at the bottom, and at the top while the
 * on-screen keyboard is open (`styles/toasts.css`).
 */
import { CircleAlert, Info, TriangleAlert, X, type IconNode } from 'lucide';
import { t } from '../app/i18n';
import { el } from './dom';
import { formattedText } from './formatted-text';
import { createIcon } from './icon';
import { iconButton, textButton } from './components/button';
import { tooltipAttrs } from './tooltip';

/** A button in a toast, for as long as it applies: Undo, until the next change. */
export interface ToastAction {
  label: string;
  /** The key that does the same, shown when the pointer rests on the button. */
  title?: string;
  run(): void;
  /** False once the button would act on something else; the toast then goes. */
  applies(): boolean;
}

/** The shortest time an info or warning toast stays up after it (or its latest repeat) was shown. */
const TOAST_DURATION_MS = 7000;
/** The longest time a long info or warning toast stays up. */
const TOAST_MAX_DURATION_MS = 15000;
/** Reading time added per character, on top of a fixed lead time. */
const TOAST_MS_PER_CHAR = 100;
const TOAST_LEAD_MS = 2000;

/**
 * How long a toast stays up, or null when it stays until closed. An error
 * says what failed and what to do next, so it waits for the user to close
 * it; a 7-second timer would take it away before a long one is read. Other
 * toasts stay at least 7 seconds, longer for a longer message (about ten
 * characters a second), up to 15 seconds.
 */
export function toastDuration(text: string, kind: 'info' | 'warn' | 'error'): number | null {
  if (kind === 'error') {
    return null;
  }
  const reading = TOAST_LEAD_MS + [...text].length * TOAST_MS_PER_CHAR;
  return Math.min(TOAST_MAX_DURATION_MS, Math.max(TOAST_DURATION_MS, reading));
}

/** Each toast's kind, told by its icon as well as by its colours and its words (D-61). */
const TOAST_ICONS: Record<'info' | 'warn' | 'error', IconNode> = {
  info: Info,
  warn: TriangleAlert,
  error: CircleAlert,
};

/** Where a message's first sentence ends (after "。", or after ".", "?" or "!" and a space), or -1. */
function firstSentenceEnd(text: string): number {
  const match = /。|[.?!](?=\s)/.exec(text);
  return match ? match.index + match[0].length : -1;
}

/**
 * A toast's message: the first sentence, which says what happened (§3.1 of
 * `knowledge/ui/ui-writing-and-wording.md`), in bold when more follows, and
 * key combinations and menu locations drawn as such.
 */
function toastMessage(text: string): HTMLElement {
  const message = el('span', { className: 'toast-message' });
  const end = firstSentenceEnd(text);
  if (end > 0 && text.slice(end).trim() !== '') {
    const lead = el('strong', { className: 'toast-lead' });
    lead.append(formattedText(text.slice(0, end)));
    message.append(lead, formattedText(text.slice(end)));
  } else {
    message.append(formattedText(text));
  }
  return message;
}

interface ShownToast {
  element: HTMLElement;
  count: HTMLElement;
  repeats: number;
  timer: ReturnType<typeof setTimeout> | null;
  duration: number | null;
  shownAt: number;
  action: ToastAction | null;
}

/** Notices this close together come from one step and stay up together; a later one takes their place. */
const SAME_STEP_MS = 1000;
/** With a button to press, a toast stays up at least this long. */
const TOAST_ACTION_DURATION_MS = 10000;
/** A sheet area lower than this has no room for a toast. */
const MIN_AREA_HEIGHT = 120;

/** The sheet's area on screen, or null while there is none (the home screen, a phone's full-screen panel). */
function sheetArea(): DOMRect | null {
  const rect = document.querySelector('.app-content > .main-row')?.getBoundingClientRect();
  return rect && rect.height >= MIN_AREA_HEIGHT ? rect : null;
}

/**
 * Non-blocking toast notifications. The same message of the same kind shown
 * again while its toast is still up does not stack a second toast: the one
 * toast counts the repeats (×2, ×3, …) and its dismiss timer starts over
 * from the latest repeat. A new information toast takes the place of the ones
 * before it, except those from the same step; warnings and errors stay.
 */
export class Toasts {
  readonly element: HTMLElement;
  private readonly shown = new Map<string, ShownToast>();

  constructor() {
    this.element = el('div', { className: 'toasts', attrs: { 'aria-live': 'polite' } });
    window.addEventListener('resize', () => this.place());
  }

  notify(text: string, kind: 'info' | 'warn' | 'error', action: ToastAction | null = null): void {
    const key = `${kind}\u0000${text}`;
    const now = Date.now();
    if (kind === 'info') {
      this.dismissInfo((otherKey, { shownAt }) => otherKey !== key && now - shownAt > SAME_STEP_MS);
    }
    this.place();
    const existing = this.shown.get(key);
    if (existing && action) {
      this.dismiss(key); // its button would act on the earlier change
    } else if (existing) {
      existing.shownAt = now;
      existing.repeats += 1;
      existing.count.textContent = t('toast.count', { count: existing.repeats });
      existing.count.hidden = false;
      this.restartTimer(key, existing);
      return;
    }
    const toast = el('div', {
      className: kind === 'info' ? 'toast' : `toast ${kind}`,
      attrs: { role: kind === 'error' ? 'alert' : 'status' },
    });
    const icon = createIcon(TOAST_ICONS[kind], 'toast-icon', 16);
    const message = toastMessage(text);
    const count = el('span', { className: 'toast-count' });
    count.hidden = true;
    const closeBtn = iconButton({ label: t('toast.close'), icon: X, small: true, className: 'toast-close' });
    closeBtn.addEventListener('click', () => this.dismiss(key));
    toast.append(icon, message, count);
    if (action) {
      const button = textButton({
        label: action.label,
        small: true,
        className: 'toast-action',
        attrs: tooltipAttrs(action.title ?? ''),
      });
      button.addEventListener('click', () => {
        this.dismiss(key);
        action.run();
      });
      toast.append(button);
    }
    toast.append(closeBtn);
    this.element.append(toast);
    this.raise();
    const shown: ShownToast = {
      element: toast,
      count,
      repeats: 1,
      timer: null,
      duration: action
        ? Math.max(TOAST_ACTION_DURATION_MS, toastDuration(text, kind) ?? 0)
        : toastDuration(text, kind),
      shownAt: now,
      action,
    };
    this.shown.set(key, shown);
    this.restartTimer(key, shown);
  }

  /**
   * Takes away the information toasts, or those that `which` picks. Call it
   * when what they say, such as that a file was saved, may no longer fit.
   */
  dismissInfo(which: (key: string, shown: ShownToast) => boolean = () => true): void {
    for (const [key, shown] of this.shown) {
      if (key.startsWith('info') && which(key, shown)) {
        this.dismiss(key);
      }
    }
  }

  /** Takes away the toasts whose button no longer applies. Call it when the document changes. */
  refresh(): void {
    for (const [key, shown] of this.shown) {
      if (shown.action && !shown.action.applies()) {
        this.dismiss(key);
      }
    }
  }

  /** Lines the toasts up with the sheet: its centre, just above what is below it. */
  private place(): void {
    const area = sheetArea();
    if (area) {
      // What a fixed element stands on, as `innerHeight` is more while anything is wider than a phone.
      const { clientHeight } = document.documentElement;
      this.element.style.setProperty('--toasts-center', `${Math.round(area.left + area.width / 2)}px`);
      this.element.style.setProperty(
        '--toasts-below',
        `${Math.max(0, Math.round(clientHeight - area.bottom))}px`,
      );
    } else {
      this.element.style.removeProperty('--toasts-center');
      this.element.style.removeProperty('--toasts-below');
    }
  }

  /** Shows the toasts over an open dialog, which would otherwise cover them. */
  private raise(): void {
    if (!document.querySelector('dialog[open]') || typeof this.element.showPopover !== 'function') {
      return;
    }
    if (this.element.hasAttribute('popover')) {
      this.element.hidePopover();
    }
    this.element.setAttribute('popover', 'manual');
    this.element.showPopover();
  }

  /** Starts (or starts over) a toast's dismiss timer; an error toast has none. */
  private restartTimer(key: string, shown: ShownToast): void {
    if (shown.timer !== null) {
      clearTimeout(shown.timer);
    }
    shown.timer = shown.duration === null ? null : setTimeout(() => this.dismiss(key), shown.duration);
  }

  private dismiss(key: string): void {
    const shown = this.shown.get(key);
    if (!shown) {
      return;
    }
    if (shown.timer !== null) {
      clearTimeout(shown.timer);
    }
    shown.element.remove();
    this.shown.delete(key);
    if (this.shown.size === 0) {
      this.element.removeAttribute('popover');
    }
  }
}
