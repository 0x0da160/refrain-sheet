// SPDX-License-Identifier: MIT
import { isCommandAvailable, isMinimalEdition } from '../app/edition';
import {
  BookOpen,
  CircleHelp,
  Cloud,
  FolderOpen,
  GitCompare,
  Settings,
  ShieldCheck,
  TableProperties,
  type IconNode,
} from 'lucide';
import type { CommandId, Commands } from '../app/commands';
import type { RecentFileChoice } from '../app/ports/ui-port';
import { formatShortDateTime, t } from '../app/i18n';
import { APP_VERSION_DISPLAY } from '../app/version';
import { createAppLogotype } from './app-icon';
import { el, clearChildren } from './dom';
import { barButton, iconButton, linkButton, oneAtATime } from './components/button';
import { choiceButton } from './components/choice';
import { fileIcon, KIND_ICONS } from './kind-icons';
import { tooltipAttrs } from './tooltip';
import { VERSION_COMMAND, versionItem } from './version-item';

/** How many recent files the home screen lists; the rest are behind "Show all". */
const RECENT_SHOWN = 5;
/** The longest wait for them, as in `.welcome-waiting` (src/styles/welcome-screen.css). */
const RECENT_WAIT_MS = 300;

/**
 * The home screen: shown on first launch and restored whenever the last
 * document tab is closed, so the application never sits on an empty tab strip
 * or a blank grid. The recent files first, for someone coming back to one
 * (design system D-67); then two groups of entry points side by side (D-112) —
 * Open (a file, one to check, two to compare, Google Drive, a JSON table with
 * the "?" that explains it) and New (every kind File > New makes) — with a
 * sample of each of those kinds under them, and the drag & drop hint. What the
 * Open buttons are for is in their tooltips. Under the logotype are the version,
 * the Getting Started guide and Settings, and no text that says what the app
 * is (D-91): someone who comes back every day has read it, and someone new
 * finds what to do in the guide. Application-level preferences live outside the
 * tab lifecycle and are unaffected; the screen simply re-renders in the active
 * locale.
 */
export class WelcomeScreen {
  readonly element: HTMLElement;
  /** Bumped on every render, so a slow recent-files lookup never fills a newer screen. */
  private renderId = 0;
  /** Done when the recent files of the last render are in, or there are none to wait for. */
  private filled: Promise<void> = Promise.resolve();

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
          this.about(),
        ]),
        recent,
        el('div', { className: 'welcome-groups' }, [
          this.openGroup(drive),
          this.newGroup(),
          this.sampleGroup(),
        ]),
        el('p', {
          className: 'welcome-drop',
          text: t('welcome.drop'),
        }),
      ]),
    );
    // The recent files go above the rest, so the screen waits a moment for
    // them rather than moving under the pointer when they arrive.
    const waits = visible && this.commands.isEnabled('file.openRecent');
    this.element.classList.toggle('welcome-waiting', waits);
    if (waits) {
      const renderId = this.renderId;
      this.filled = this.fillRecent(recent, renderId).finally(() => {
        if (renderId === this.renderId) this.element.classList.remove('welcome-waiting');
      });
    }
  }

  /** The logotype once nothing on the screen moves any more, or null while the screen is hidden. */
  async settledLogotype(): Promise<HTMLElement | null> {
    await Promise.race([this.filled, new Promise((done) => setTimeout(done, RECENT_WAIT_MS))]);
    return this.element.hidden ? null : this.element.querySelector<HTMLElement>('.welcome-logotype');
  }

  /** A group of entry points under its own heading. */
  private group(id: string, titleKey: string, className: string, buttons: HTMLElement[]): HTMLElement {
    return el('section', { className: `welcome-group ${className}`, attrs: { 'aria-labelledby': id } }, [
      el('h2', { className: 'welcome-group-title', text: t(titleKey), attrs: { id } }),
      el('div', { className: 'welcome-group-items' }, buttons),
    ]);
  }

  /** A large button of the Open group; what it is for is in its tooltip. */
  private openButton(
    command: CommandId,
    labelKey: string,
    noteKey: string,
    icon: IconNode,
  ): HTMLButtonElement {
    return choiceButton({
      name: t(labelKey),
      icon,
      className: `choice-job welcome-open${command === 'file.open' ? ' primary' : ''}`,
      attrs: tooltipAttrs(t(noteKey)),
      onClick: () => void this.commands.run(command),
    });
  }

  /** Whether this build offers Google Drive here: the Open group then has its button. */
  private driveShown(): boolean {
    return isCommandAvailable('drive.open') && this.commands.driveAvailable();
  }

  /** Under the logotype: the version, the Getting Started guide and Settings; the CSV-only edition has its name there. */
  private about(): HTMLElement {
    return el('div', { className: 'welcome-about' }, [
      el('div', {}, [
        versionItem('welcome-version', [el('span', { text: APP_VERSION_DISPLAY })], () => {
          void this.commands.run(VERSION_COMMAND);
        }),
        isCommandAvailable('help.gettingStarted')
          ? barButton({
              label: t('menu.help.gettingStarted'),
              icon: BookOpen,
              className: 'welcome-guide',
              onClick: () => void this.commands.run('help.gettingStarted'),
            })
          : el('span', { text: t('app.minimalEdition') }),
      ]),
      barButton({
        label: t('dialog.settings.title'),
        icon: Settings,
        className: 'welcome-settings',
        onClick: () => void this.commands.run('app.settings'),
      }),
    ]);
  }

  /** Open: the file picker first, then the other things a file is opened for, where this build has them. */
  private openGroup(drive: boolean): HTMLElement {
    const openNote = isMinimalEdition() ? 'welcome.open.noteMinimal' : 'welcome.open.note';
    const items: HTMLElement[] = [this.openButton('file.open', 'welcome.open', openNote, FolderOpen)];
    if (isCommandAvailable('file.openAndCheck')) {
      items.push(this.openButton('file.openAndCheck', 'menu.file.check', 'welcome.check.note', ShieldCheck));
    }
    if (isCommandAvailable('data.compareDiff')) {
      items.push(
        this.openButton('data.compareDiff', 'menu.data.compareDiff', 'welcome.compare.note', GitCompare),
      );
    }
    if (drive) {
      items.push(this.openButton('drive.open', 'welcome.openDrive', 'welcome.openDrive.note', Cloud));
    }
    if (isCommandAvailable('file.importJsonTable')) {
      // The "?" says which JSON it reads, before a file is chosen.
      items.push(
        el('div', { className: 'welcome-open-row' }, [
          this.openButton(
            'file.importJsonTable',
            'welcome.importJsonTable',
            'welcome.importJsonTable.note',
            TableProperties,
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
    return this.group('welcome-open-heading', 'welcome.openTitle', 'welcome-open-group', items);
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
        choiceButton({
          name: t(labelKey),
          icon,
          className: `choice-tile welcome-new ${text ? 'welcome-text-action' : 'welcome-action'}`,
          onClick: () => void this.commands.run(command),
        }),
      );
    return this.group('welcome-new-heading', 'welcome.newTitle', 'welcome-new-group', items);
  }

  /** Try a sample: a small document of each kind New makes, with the format under its name. */
  private sampleGroup(): HTMLElement {
    const samples: Array<{ command: CommandId; labelKey: string; formatKey: string; icon: IconNode }> = [
      {
        command: 'help.sampleSales',
        labelKey: 'welcome.sampleSales',
        formatKey: 'welcome.new',
        icon: KIND_ICONS.rsf,
      },
      {
        command: 'help.sampleRegulars',
        labelKey: 'welcome.sampleRegulars',
        formatKey: 'welcome.newCsv',
        icon: KIND_ICONS.csv,
      },
      {
        command: 'help.sampleStock',
        labelKey: 'welcome.sampleStock',
        formatKey: 'welcome.newTsv',
        icon: KIND_ICONS.tsv,
      },
      {
        command: 'help.sampleDiary',
        labelKey: 'welcome.sampleDiary',
        formatKey: 'welcome.newJsonl',
        icon: KIND_ICONS.jsonl,
      },
      {
        command: 'help.sampleNotes',
        labelKey: 'welcome.sampleNotes',
        formatKey: 'welcome.newMarkdown',
        icon: KIND_ICONS.markdown,
      },
      {
        command: 'help.sampleBooks',
        labelKey: 'welcome.sampleBooks',
        formatKey: 'welcome.newJson',
        icon: KIND_ICONS.json,
      },
      {
        command: 'help.sampleRecipe',
        labelKey: 'welcome.sampleRecipe',
        formatKey: 'welcome.newYaml',
        icon: KIND_ICONS.yaml,
      },
      {
        command: 'help.sampleNotice',
        labelKey: 'welcome.sampleNotice',
        formatKey: 'welcome.newText',
        icon: KIND_ICONS.text,
      },
    ];
    const items = samples
      .filter(({ command }) => isCommandAvailable(command))
      .map(({ command, labelKey, formatKey, icon }) =>
        choiceButton({
          name: t(labelKey),
          note: t(formatKey),
          icon,
          className: 'welcome-sample',
          onClick: () => void this.commands.run(command),
        }),
      );
    return this.group('welcome-samples-heading', 'welcome.trySample', 'welcome-samples-group', items);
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
        onClick: oneAtATime(() => this.commands.openRecentFile(entry.id)),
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
