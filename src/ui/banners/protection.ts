// SPDX-License-Identifier: MIT
/**
 * Start Editing, and what a refused edit asks (design system D-57, D-96).
 * Every opened file starts protected (`Tab.readOnly`), so a change by mistake
 * cannot happen. While the file is protected, the row of the toolbar has the
 * Start Editing button, which turns protection off; there is no banner.
 *
 * An edit refused because the file is protected shows the banner instead of
 * opening a dialog (`NotifyPort.requestEditing`): Start Editing is its default
 * action, so the next Enter (or the button) turns protection off and makes
 * the refused edit, while Esc, any other key, a press elsewhere or another
 * document keeps the file protected and drops it. Text typed into a
 * protected cell stays in the cell editor meanwhile (`EditSession`), so
 * nothing typed is lost before the person decides. The banner lies over the
 * toolbar (`src/styles/edit-row.css`), so the sheet never moves under the
 * pointer that answers it.
 */
import { Lock, PencilLine } from 'lucide';
import { t } from '../../app/i18n';
import type { AppState, Tab } from '../../app/state';
import { buildBanner, type Banner } from '../components/banner';
import { setButtonLabel, textButton } from '../components/button';
import { tFormatted } from '../formatted-text';
import { setTooltip } from '../tooltip';

/** A refused edit waiting for the person to start editing or to move on. */
interface PendingRequest {
  tab: Tab;
  resolve: (start: boolean) => void;
}

/** Keys that never answer the banner on their own: modifiers, and keys an input method owns. */
const QUIET_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'Dead', 'Unidentified']);

export class ProtectionBanner {
  /** What a refused edit asks; hidden while none waits. */
  readonly element: HTMLElement;
  /** Start Editing, in the toolbar's row while the active file is protected. */
  readonly startButton: HTMLButtonElement;
  private readonly banner: Banner;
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
    this.banner = buildBanner({
      className: 'protection-banner banner-attention',
      icon: Lock,
      actionIcon: PencilLine,
      onAction: () => this.start(),
    });
    this.banner.action.classList.add('primary');
    this.element = this.banner.element;
    // Read out as a refused edit shows it (a status is read only where it already was).
    this.element.setAttribute('role', 'alert');
    this.startButton = textButton({
      label: '',
      icon: PencilLine,
      small: true,
      className: 'start-editing',
      onClick: () => this.start(),
    });
    // Pressing either button never takes the keyboard from a cell editor that
    // holds the refused text: the editor makes the edit itself once
    // protection is off.
    for (const button of [this.banner.action, this.startButton]) {
      button.addEventListener('mousedown', (event) => {
        if (this.pending) {
          event.preventDefault();
        }
      });
    }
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
        if (this.pending && !this.answers(event.target)) {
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

  /** Whether `target` is in the banner or the Start Editing button, which answer it. */
  private answers(target: EventTarget | null): boolean {
    return [this.element, this.startButton].some((part) => part.contains(target as Node | null));
  }

  /** Offer Start Editing for a protected active tab, and drop a request the person has moved away from. */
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
    this.startButton.hidden = tab === null || !tab.readOnly;
    setButtonLabel(this.startButton, t('protection.startEditing'));
    setTooltip(this.startButton, t('protection.startEditingTitle'));
    if (tab === null || pending === null) {
      this.banner.show(null);
      return;
    }
    this.banner.show({
      title: t(this.seenEditable.has(tab) ? 'protection.on' : 'protection.opened'),
      hint: '',
      action: t('protection.startEditing'),
      actionTitle: t('protection.startEditingTitle'),
    });
    this.banner.hint.append(tFormatted('protection.hint'));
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
    if (this.answers(event.target)) {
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
