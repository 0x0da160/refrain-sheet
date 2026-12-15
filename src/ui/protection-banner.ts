// SPDX-License-Identifier: MIT
/**
 * The protection banner above the table (design system D-57). Every opened
 * file starts protected (`Tab.readOnly`), so a change by mistake cannot
 * happen; the banner says so and offers Start Editing, which turns
 * protection off.
 *
 * It never interrupts. An edit refused because the file is protected makes
 * the banner stand out instead of opening a dialog
 * (`NotifyPort.requestEditing`): Start Editing becomes the default action,
 * so the next Enter (or the button) turns protection off and makes the
 * refused edit, while Esc, any other key, a press elsewhere or another
 * document keeps the file protected and drops it. Text typed into a
 * protected cell stays in the cell editor meanwhile (`EditSession`), so
 * nothing typed is lost before the person decides.
 */
import { Lock, PencilLine } from 'lucide';
import { t } from '../app/i18n';
import type { AppState, Tab } from '../app/state';
import { el } from './dom';
import { createIcon } from './icon';
import { tFormatted } from './formatted-text';

/** A refused edit waiting for the person to start editing or to move on. */
interface PendingRequest {
  tab: Tab;
  resolve: (start: boolean) => void;
}

/** Keys that never answer the banner on their own: modifiers, and keys an input method owns. */
const QUIET_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'Dead', 'Unidentified']);

export class ProtectionBanner {
  readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly button: HTMLButtonElement;
  private pending: PendingRequest | null = null;
  /**
   * Tabs seen without protection. Protecting one of these again was the
   * person's own choice, so the banner no longer says it opened that way.
   */
  private readonly seenEditable = new WeakSet<Tab>();

  /** `turnOff` turns protection off for the active tab when nothing is waiting (`file.toggleProtect`). */
  constructor(
    private readonly state: AppState,
    private readonly turnOff: () => void,
  ) {
    this.title = el('span', { className: 'protection-banner-title' });
    this.hint = el('span', { className: 'protection-banner-hint', attrs: { role: 'status' } });
    this.button = el(
      'button',
      { className: 'panel-button protection-banner-start', attrs: { type: 'button' } },
      [
        createIcon(PencilLine, 'protection-banner-start-icon', 16),
        el('span', { className: 'protection-banner-start-label' }),
      ],
    );
    // Pressing the button never takes the keyboard from a cell editor that
    // holds the refused text: the editor makes the edit itself once
    // protection is off.
    this.button.addEventListener('mousedown', (event) => {
      if (this.pending) {
        event.preventDefault();
      }
    });
    this.button.addEventListener('click', () => this.start());
    this.element = el('div', { className: 'protection-banner', attrs: { hidden: '' } }, [
      createIcon(Lock, 'protection-banner-icon', 16),
      el('span', { className: 'protection-banner-text' }, [this.title, this.hint]),
      this.button,
    ]);
  }

  /**
   * Answer the banner from anywhere in the window: while an edit waits, Enter
   * starts editing, and any other key or a press outside the banner keeps
   * the file protected. Listens in the capture phase, so it decides before
   * the focused field (the cell editor) handles the key.
   */
  install(target: Window): void {
    target.addEventListener('keydown', (event) => this.onKeyDown(event), true);
    target.addEventListener(
      'pointerdown',
      (event) => {
        if (this.pending && !this.element.contains(event.target as Node | null)) {
          this.dismiss();
        }
      },
      true,
    );
  }

  /** See `NotifyPort.requestEditing`. A newer request replaces an older one, which resolves false. */
  request(tab: Tab): Promise<boolean> {
    this.dismiss();
    if (!tab.readOnly || this.state.activeTab !== tab) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      this.pending = { tab, resolve };
      this.render();
    });
  }

  /** Whether a refused edit is waiting for an answer. */
  get waiting(): boolean {
    return this.pending !== null;
  }

  /** Show the banner for a protected active tab, and drop a request the person has moved away from. */
  render(): void {
    const tab = this.state.activeTab;
    if (tab && !tab.readOnly) {
      this.seenEditable.add(tab);
    }
    const pending = this.pending;
    if (pending && (pending.tab !== tab || !pending.tab.readOnly)) {
      this.dismiss();
      return;
    }
    const shown = tab !== null && tab.readOnly;
    this.element.hidden = !shown;
    if (!shown) {
      return;
    }
    const attention = pending !== null;
    this.element.classList.toggle('protection-banner-attention', attention);
    this.button.classList.toggle('primary', attention);
    this.title.textContent = t(this.seenEditable.has(tab) ? 'protection.on' : 'protection.opened');
    this.hint.replaceChildren(attention ? tFormatted('protection.hint') : '');
    this.button.title = t('protection.startEditingTitle');
    this.button.querySelector('.protection-banner-start-label')!.textContent = t('protection.startEditing');
  }

  /** Start Editing: answer a waiting request, or turn protection off directly. */
  private start(): void {
    const pending = this.pending;
    if (!pending) {
      this.turnOff();
      return;
    }
    this.pending = null;
    pending.resolve(true);
  }

  /** Keep the file protected and drop the waiting edit, if any. */
  private dismiss(): void {
    const pending = this.pending;
    if (!pending) {
      return;
    }
    this.pending = null;
    pending.resolve(false);
    this.render();
  }

  private onKeyDown(event: KeyboardEvent): void {
    // A held key repeats: only a fresh press answers. The input method owns
    // every key while it composes (Enter there confirms a candidate).
    if (!this.pending || event.repeat || event.isComposing || QUIET_KEYS.has(event.key)) {
      return;
    }
    // The button answers its own keys (Enter and Space press it).
    if (this.element.contains(event.target as Node | null)) {
      return;
    }
    if (event.key === 'Enter' && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      this.start();
      return;
    }
    // Esc, or anything else: the person moved on. The key still does what it
    // does (Esc in the cell editor discards the typed text).
    this.dismiss();
  }
}
