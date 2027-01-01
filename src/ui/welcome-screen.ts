// SPDX-License-Identifier: MIT
import { isCommandAvailable, isMinimalEdition } from '../app/edition';
import { BookOpen, Cloud, FolderOpen, GitCompare, ShieldCheck, type IconNode } from 'lucide';
import type { CommandId, Commands } from '../app/commands';
import type { RecentFileChoice } from '../app/ports/ui-port';
import { formatShortDateTime, t } from '../app/i18n';
import { APP_VERSION_DISPLAY } from '../app/version';
import { createAppLogotype } from './app-icon';
import { el, clearChildren } from './dom';
import { barButton, linkButton, oneAtATime } from './components/button';
import { choiceButton } from './components/choice';
import { fileIcon, KIND_ICONS } from './kind-icons';
import { VERSION_COMMAND, versionItem } from './version-item';

/** How many recent files the home screen lists; the rest are behind "Show all". */
const RECENT_SHOWN = 5;
/** The longest wait for them, as in `.welcome-waiting` (src/styles/welcome-screen.css). */
const RECENT_WAIT_MS = 300;

/** Something to press: the command it runs, its words and its icon. */
interface Entry {
  command: CommandId;
  labelKey: string;
  icon: IconNode;
}

/** Every kind of document File > New makes: the tables first (`.welcome-action`), then the texts. */
const NEW_KINDS: ReadonlyArray<Entry & { text?: boolean }> = [
  { command: 'file.new', labelKey: 'welcome.new', icon: KIND_ICONS.grid },
  { command: 'file.newCsv', labelKey: 'welcome.newCsv', icon: KIND_ICONS.csv },
  { command: 'file.newTsv', labelKey: 'welcome.newTsv', icon: KIND_ICONS.tsv },
  { command: 'file.newJsonl', labelKey: 'welcome.newJsonl', icon: KIND_ICONS.jsonl },
  { command: 'file.newMarkdown', labelKey: 'welcome.newMarkdown', icon: KIND_ICONS.markdown, text: true },
  { command: 'file.newJson', labelKey: 'welcome.newJson', icon: KIND_ICONS.json, text: true },
  { command: 'file.newYaml', labelKey: 'welcome.newYaml', icon: KIND_ICONS.yaml, text: true },
  { command: 'file.newText', labelKey: 'welcome.newText', icon: KIND_ICONS.text, text: true },
];

/** A document of each kind of work to try things on, with its format at the end of the line. */
const SAMPLES: ReadonlyArray<Entry & { formatKey: string }> = [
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
    command: 'help.sampleNotes',
    labelKey: 'welcome.sampleNotes',
    formatKey: 'welcome.newMarkdown',
    icon: KIND_ICONS.markdown,
  },
];

const isOffered = ({ command }: Entry): boolean => isCommandAvailable(command);

/**
 * The home screen: shown on first launch and restored whenever the last
 * document tab is closed, so the application never sits on an empty tab strip
 * or a blank grid. First the jobs people come for, a card each (D-112): open a
 * file, check one before sending it, compare two, and Google Drive where this
 * build has it. Then the recent files, for someone coming back to one (D-67),
 * or samples until there are any; the kinds of new document in one quiet row;
 * and the drag & drop hint. Under the logotype are the version and the Getting
 * Started guide, and no text that says what the app is (D-91): someone who
 * comes back every day has read it, and someone new finds what to do in the
 * guide. Application-level preferences live outside the tab lifecycle and are
 * unaffected; the screen simply re-renders in the active locale.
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
    const samples = this.samples();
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
        el('div', { className: 'welcome-jobs' }, this.jobs()),
        recent,
        samples,
        this.newKinds(),
        el('p', { className: 'welcome-drop', text: t('welcome.drop') }),
      ]),
    );
    // The recent files come where the samples are, so the screen waits a moment
    // for them rather than changing under the pointer when they arrive.
    const waits = visible && this.commands.isEnabled('file.openRecent');
    this.element.classList.toggle('welcome-waiting', waits);
    if (waits) {
      const renderId = this.renderId;
      this.filled = this.fillRecent(recent, samples, renderId).finally(() => {
        if (renderId === this.renderId) this.element.classList.remove('welcome-waiting');
      });
    }
  }

  /** The logotype once nothing on the screen moves any more, or null while the screen is hidden. */
  async settledLogotype(): Promise<HTMLElement | null> {
    await Promise.race([this.filled, new Promise((done) => setTimeout(done, RECENT_WAIT_MS))]);
    return this.element.hidden ? null : this.element.querySelector<HTMLElement>('.welcome-logotype');
  }

  private run(command: CommandId): () => void {
    return () => void this.commands.run(command);
  }

  /** Under the logotype: the version, and the Getting Started guide; the CSV-only edition has its name there. */
  private about(): HTMLElement {
    return el('div', { className: 'welcome-about' }, [
      versionItem('welcome-version', [el('span', { text: APP_VERSION_DISPLAY })], this.run(VERSION_COMMAND)),
      isCommandAvailable('help.gettingStarted')
        ? barButton({
            label: t('menu.help.gettingStarted'),
            icon: BookOpen,
            className: 'welcome-guide',
            onClick: this.run('help.gettingStarted'),
          })
        : el('span', { text: t('app.minimalEdition') }),
    ]);
  }

  /** The jobs to start with, a card each that says what it does. Opening a file is the filled one. */
  private jobs(): HTMLElement[] {
    const openNote = isMinimalEdition() ? 'welcome.open.noteMinimal' : 'welcome.open.note';
    const jobs: Array<Entry & { noteKey: string }> = [
      { command: 'file.open', labelKey: 'welcome.open', noteKey: openNote, icon: FolderOpen },
      {
        command: 'file.openAndCheck',
        labelKey: 'menu.file.check',
        noteKey: 'welcome.check.note',
        icon: ShieldCheck,
      },
      {
        command: 'data.compareDiff',
        labelKey: 'menu.data.compareDiff',
        noteKey: 'welcome.compare.note',
        icon: GitCompare,
      },
      {
        command: 'drive.open',
        labelKey: 'welcome.openDrive',
        noteKey: 'welcome.openDrive.note',
        icon: Cloud,
      },
    ];
    return jobs
      .filter((job) => isOffered(job) && (job.command !== 'drive.open' || this.commands.driveAvailable()))
      .map(({ command, labelKey, noteKey, icon }) =>
        choiceButton({
          name: t(labelKey),
          note: t(noteKey),
          icon,
          className: `choice-job welcome-open${command === 'file.open' ? ' primary' : ''}`,
          onClick: this.run(command),
        }),
      );
  }

  /** New: every kind in one row of quiet buttons, which wraps in a narrow window. */
  private newKinds(): HTMLElement {
    const id = 'welcome-new-heading';
    return el('section', { className: 'welcome-new', attrs: { 'aria-labelledby': id } }, [
      el('h2', { className: 'welcome-title', text: t('welcome.newTitle'), attrs: { id } }),
      el(
        'div',
        { className: 'welcome-new-kinds' },
        NEW_KINDS.filter(isOffered).map(({ command, labelKey, icon, text }) =>
          barButton({
            label: t(labelKey),
            icon,
            className: text ? 'welcome-text-action' : 'welcome-action',
            onClick: this.run(command),
          }),
        ),
      ),
    ]);
  }

  /** Try a sample: for someone with no file to open yet. */
  private samples(): HTMLElement {
    const id = 'welcome-samples-heading';
    return el('section', { className: 'welcome-samples', attrs: { 'aria-labelledby': id } }, [
      el('h2', { className: 'welcome-title', text: t('welcome.trySample'), attrs: { id } }),
      el(
        'div',
        { className: 'welcome-sample-list' },
        SAMPLES.filter(isOffered).map(({ command, labelKey, formatKey, icon }) =>
          choiceButton({
            name: t(labelKey),
            note: t(formatKey),
            icon,
            className: 'choice-line welcome-sample',
            onClick: this.run(command),
          }),
        ),
      ),
    ]);
  }

  /** List the newest recent files (both places together) instead of the samples, with Show All for the rest. */
  private async fillRecent(section: HTMLElement, samples: HTMLElement, renderId: number): Promise<void> {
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
      onClick: this.run('file.openRecent'),
    });
    section.append(
      el('div', { className: 'welcome-recent-header' }, [
        el('h2', {
          className: 'welcome-title',
          text: t('dialog.recentFiles.title'),
          attrs: { id: 'welcome-recent-heading' },
        }),
        all,
      ]),
      list,
    );
    section.hidden = false;
    samples.hidden = true;
  }
}
