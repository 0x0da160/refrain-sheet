// SPDX-License-Identifier: MIT
import { isCommandAvailable, isMinimalEdition } from '../app/edition';
import {
  BookOpen,
  CircleHelp,
  Cloud,
  FolderOpen,
  NotebookText,
  TableProperties,
  Wallet,
  type IconNode,
} from 'lucide';
import type { CommandId, Commands } from '../app/commands';
import type { RecentFileChoice } from '../app/ports/ui-port';
import { formatShortDateTime, t } from '../app/i18n';
import { createAppLogotype } from './app-icon';
import { el, clearChildren } from './dom';
import { iconButton, linkButton, textButton } from './components/button';
import { choiceButton } from './components/choice';
import { fileIcon, KIND_ICONS } from './kind-icons';

/** How many recent files the home screen lists; the rest are behind "Show all". */
const RECENT_SHOWN = 5;

/**
 * The home screen: shown on first launch and restored whenever the last
 * document tab is closed, so the application never sits on an empty tab strip
 * or a blank grid. The recent files first, for someone coming back to one
 * (design system D-67); then two groups of entry points side by side — Open
 * (a file, Google Drive, a JSON table with the "?" that explains it, and
 * under New here? the Getting Started guide and the samples) and New (every
 * kind File > New makes) — and
 * the drag & drop hint. Under the logotype, one line says what the
 * app is in the two promises a first-time user needs (a CSV file is not
 * broken, and files stay on the device); the fuller app description lives in
 * Help ▸ About, not here. Application-level preferences live
 * outside the tab lifecycle and are unaffected; the screen simply re-renders
 * in the active locale.
 */
export class WelcomeScreen {
  readonly element: HTMLElement;
  /** Bumped on every render, so a slow recent-files lookup never fills a newer screen. */
  private renderId = 0;

  constructor(private readonly commands: Commands) {
    this.element = el('div', { className: 'welcome-screen' });
    this.element.hidden = true;
    this.render(false);
  }

  /** Re-render the localized content and show/hide the screen. */
  refresh(visible: boolean): void {
    this.render(visible);
    this.element.hidden = !visible;
  }

  private render(visible: boolean): void {
    this.renderId += 1;
    clearChildren(this.element);
    const recent = el('section', {
      className: 'welcome-recent-section',
      attrs: { 'aria-labelledby': 'welcome-recent-heading' },
    });
    recent.hidden = true;
    const drive = this.driveShown();
    this.element.append(
      el('div', { className: 'welcome-inner' }, [
        // The design system's fixed icon+wordmark logotype, not the icon and
        // product name re-set separately: nothing else here states the product
        // name, so (unlike the small app icon elsewhere) it carries a real
        // accessible name instead of being decorative. Wrapped in the page's
        // one <h1> for heading semantics; sized via width/height attributes so
        // it never shifts layout, and it follows the light/dark theme.
        el('header', { className: 'welcome-header' }, [
          el('h1', {}, [createAppLogotype('welcome-logotype', 44)]),
          el('p', { text: t(this.subtitleKey(drive)) }),
        ]),
        recent,
        el('div', { className: 'welcome-groups' }, [this.openGroup(drive), this.newGroup()]),
        el('p', { className: 'welcome-drop', text: t('welcome.drop') }),
      ]),
    );
    // The recent files go above the rest, so the screen waits a moment for
    // them rather than moving under the pointer when they arrive.
    const waits = visible && this.commands.isEnabled('file.openRecent');
    this.element.classList.toggle('welcome-waiting', waits);
    if (waits) {
      const renderId = this.renderId;
      void this.fillRecent(recent, renderId).finally(() => {
        if (renderId === this.renderId) this.element.classList.remove('welcome-waiting');
      });
    }
  }

  /** A group of entry points under its own heading, then any `extra` blocks under them. */
  private group(
    id: string,
    titleKey: string,
    className: string,
    buttons: HTMLElement[],
    extra: HTMLElement[] = [],
  ): HTMLElement {
    return el('section', { className: `welcome-group ${className}`, attrs: { 'aria-labelledby': id } }, [
      el('h2', { className: 'welcome-group-title', text: t(titleKey), attrs: { id } }),
      el('div', { className: 'welcome-group-items' }, buttons),
      ...extra,
    ]);
  }

  private button(
    kind: 'primary' | 'button' | 'choice',
    command: CommandId,
    labelKey: string,
    icon: IconNode,
    className = '',
  ): HTMLButtonElement {
    const onClick = (): void => void this.commands.run(command);
    return kind === 'choice'
      ? choiceButton({ name: t(labelKey), icon, className, onClick })
      : textButton({ label: t(labelKey), icon, className, primary: kind === 'primary', onClick });
  }

  /** Whether this build offers Google Drive here: the Open group then has its button. */
  private driveShown(): boolean {
    return isCommandAvailable('drive.open') && this.commands.driveAvailable();
  }

  /**
   * The line under the logotype. Where Google Drive is offered, it says that
   * a file leaves the device only through Drive, as Getting Started does.
   */
  private subtitleKey(drive: boolean): string {
    if (isMinimalEdition()) {
      return 'app.subtitleMinimal';
    }
    return drive ? 'app.subtitleHosted' : 'app.subtitle';
  }

  /** Open: the file picker first, then Google Drive and the JSON-table import where this build has them. */
  private openGroup(drive: boolean): HTMLElement {
    const items: HTMLElement[] = [
      this.button('primary', 'file.open', 'welcome.open', FolderOpen, 'welcome-open'),
    ];
    if (drive) {
      items.push(this.button('button', 'drive.open', 'welcome.openDrive', Cloud, 'welcome-open'));
    }
    if (isCommandAvailable('file.importJsonTable')) {
      // The "?" says which JSON it reads, before a file is chosen.
      items.push(
        el('div', { className: 'welcome-open-row' }, [
          this.button(
            'button',
            'file.importJsonTable',
            'welcome.importJsonTable',
            TableProperties,
            'welcome-open',
          ),
          iconButton({
            label: t('menu.help.jsonTable'),
            icon: CircleHelp,
            className: 'welcome-help',
            onClick: () => void this.commands.run('help.jsonTable'),
          }),
        ]),
      );
    }
    return this.group('welcome-open-heading', 'welcome.openTitle', 'welcome-open-group', items, [
      ...(isCommandAvailable('help.gettingStarted') ? [this.newHere()] : []),
    ]);
  }

  /**
   * New here?: a way in for someone who has not used the app before — the
   * Getting Started guide, then a sample spreadsheet and Markdown notes to
   * try things on.
   */
  private newHere(): HTMLElement {
    return el(
      'div',
      {
        className: 'welcome-new-here',
        attrs: { role: 'group', 'aria-labelledby': 'welcome-new-here-heading' },
      },
      [
        el('h3', {
          className: 'welcome-new-here-title',
          text: t('welcome.newHere'),
          attrs: { id: 'welcome-new-here-heading' },
        }),
        this.button('choice', 'help.gettingStarted', 'menu.help.gettingStarted', BookOpen, 'welcome-guide'),
        el(
          'div',
          {
            className: 'welcome-samples',
            attrs: { role: 'group', 'aria-labelledby': 'welcome-samples-label' },
          },
          [
            el('span', {
              className: 'welcome-samples-label',
              text: t('welcome.trySample'),
              attrs: { id: 'welcome-samples-label' },
            }),
            this.button('choice', 'help.sampleBudget', 'welcome.sampleBudget', Wallet, 'welcome-sample'),
            this.button('choice', 'help.sampleNotes', 'welcome.sampleNotes', NotebookText, 'welcome-sample'),
          ],
        ),
      ],
    );
  }

  /**
   * New: the spreadsheet kinds first (`.welcome-action`), then the text
   * kinds (`.welcome-text-action`) — the same editors a `.md` / `.json` /
   * `.yaml` / `.txt` file opens in.
   */
  private newGroup(): HTMLElement {
    const kinds: Array<{ command: CommandId; labelKey: string; icon: IconNode; text: boolean }> = [
      { command: 'file.new', labelKey: 'welcome.new', icon: KIND_ICONS.grid, text: false },
      { command: 'file.newCsv', labelKey: 'welcome.newCsv', icon: KIND_ICONS.csv, text: false },
      { command: 'file.newTsv', labelKey: 'welcome.newTsv', icon: KIND_ICONS.tsv, text: false },
      { command: 'file.newJsonl', labelKey: 'welcome.newJsonl', icon: KIND_ICONS.jsonl, text: false },
      { command: 'file.newMarkdown', labelKey: 'welcome.newMarkdown', icon: KIND_ICONS.markdown, text: true },
      { command: 'file.newJson', labelKey: 'welcome.newJson', icon: KIND_ICONS.json, text: true },
      { command: 'file.newYaml', labelKey: 'welcome.newYaml', icon: KIND_ICONS.yaml, text: true },
      { command: 'file.newText', labelKey: 'welcome.newText', icon: KIND_ICONS.text, text: true },
    ];
    const items = kinds
      .filter(({ command }) => isCommandAvailable(command))
      .map(({ command, labelKey, icon, text }) =>
        this.button(
          'choice',
          command,
          labelKey,
          icon,
          `choice-tile welcome-new ${text ? 'welcome-text-action' : 'welcome-action'}`,
        ),
      );
    return this.group('welcome-new-heading', 'welcome.newTitle', 'welcome-new-group', items);
  }

  /** List the newest recent files (both places together), with Show All for the rest. */
  private async fillRecent(section: HTMLElement, renderId: number): Promise<void> {
    let entries: RecentFileChoice[];
    try {
      entries = await this.commands.recentFiles();
    } catch {
      return;
    }
    if (renderId !== this.renderId || entries.length === 0) {
      return;
    }
    entries = entries.slice().sort((a, b) => b.openedAt - a.openedAt);
    const list = el('ul', { className: 'choice-list welcome-recent-list' });
    for (const entry of entries.slice(0, RECENT_SHOWN)) {
      const when = formatShortDateTime(entry.openedAt);
      const button = choiceButton({
        name: entry.name,
        note: entry.where === 'drive' ? `${t('dialog.recentFiles.drive')} · ${when}` : when,
        icon: fileIcon(entry.name),
        className: 'choice-line welcome-recent-file',
        onClick: () => void this.commands.openRecentFile(entry.id),
      });
      list.append(el('li', {}, [button]));
    }
    const all = linkButton({
      label: t('welcome.recentAll'),
      className: 'welcome-recent-all',
      onClick: () => void this.commands.run('file.openRecent'),
    });
    section.append(
      el('div', { className: 'welcome-recent-header' }, [
        el('h2', {
          className: 'welcome-group-title',
          text: t('dialog.recentFiles.title'),
          attrs: { id: 'welcome-recent-heading' },
        }),
        all,
      ]),
      list,
    );
    section.hidden = false;
  }
}
