// SPDX-License-Identifier: MIT
/**
 * Help ▸ Release Notes: what changed in each version, newest first, as a side
 * panel beside the sheet (design system D-46). Pressing the app's version,
 * wherever it stands, opens it too. The series of the version in use is
 * open, the older ones are folded and built when they are unfolded.
 *
 * The hosted app is ahead of its version number between two releases
 * (`UNRELEASED_CHANGES`, src/app/version.ts). What it has already stands first,
 * under the version as the app shows it then, `v0.15.1+`, since the next number
 * does not exist yet.
 */
import { ScrollText } from 'lucide';
import { getLocale, t } from '../../app/i18n';
import { loadReleaseNotes, type ReleaseNote, type ReleaseNotesVersion } from '../../app/release-notes';
import { APP_VERSION_DISPLAY, displayVersion } from '../../app/version';
import { APP_VERSION } from '../../core/app-identity';
import { disclosure } from '../components/disclosure';
import { emptyState } from '../components/empty-state';
import { el } from '../dom';
import { markedText } from '../formatted-text';
import { formSection } from './form-layout';
import { openSidePanel } from './side-panel';

/** A version, not the changes made since the last one. */
type DatedRelease = ReleaseNotesVersion & { version: string; date: string };

const isRelease = (one: ReleaseNotesVersion): one is DatedRelease =>
  one.version !== null && one.date !== null;

/** `0.15` of `0.15.1`. */
const seriesOf = (version: string): string => version.split('.').slice(0, 2).join('.');

/** A changelog's date, which has no time zone, in the UI language. */
function formatDate(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(getLocale(), { ...options, timeZone: 'UTC' });
}

/** One change in the UI language, or in English, and marked so, where it has no other text. */
function noteItem(note: ReleaseNote): HTMLElement {
  const locale = getLocale();
  const text = note[locale];
  const item = el('li', text === undefined ? { attrs: { lang: 'en' } } : {}, [markedText(text ?? note.en)]);
  if (note.items) {
    item.append(el('ul', { className: 'help-list' }, note.items.map(noteItem)));
  }
  return item;
}

/** The changes of one version, by kind. */
function changeLists({ changes }: ReleaseNotesVersion): HTMLElement[] {
  return changes.map(({ kind, notes }) =>
    el('div', { className: 'release-changes' }, [
      el('h4', { className: 'form-subtitle', text: t(`releaseNotes.kind.${kind}`) }),
      el('ul', { className: 'help-list' }, notes.map(noteItem)),
    ]),
  );
}

/** A heading: a version, whether it is the one in use, and more. */
function versionTitle(version: string, ...more: HTMLElement[]): HTMLElement {
  return el('h3', { className: 'form-section-title release-title' }, [
    el('span', { text: version }),
    ...(version === APP_VERSION_DISPLAY
      ? [el('span', { className: 'badge badge-success', text: t('releaseNotes.current') })]
      : []),
    ...more,
  ]);
}

/** A version: its number, its date and its changes. */
function versionSection(release: DatedRelease): HTMLElement {
  const date = formatDate(release.date, { dateStyle: 'long' });
  return el('section', { className: 'form-section' }, [
    versionTitle(displayVersion(release.version, 0), el('span', { className: 'release-date', text: date })),
    ...changeLists(release),
  ]);
}

/** What this build has and no release has yet. */
function unreleasedSection(release: ReleaseNotesVersion): HTMLElement {
  return el('section', { className: 'form-section' }, [
    versionTitle(displayVersion(APP_VERSION, release.changes.length)),
    el('p', { className: 'dialog-note', text: t('releaseNotes.unreleased', { version: APP_VERSION }) }),
    ...changeLists(release),
  ]);
}

/** An older series, folded. Its versions are built the first time it is unfolded. */
function foldedSeries(series: string, releases: readonly DatedRelease[]): HTMLElement {
  const date = formatDate(releases[0].date, { year: 'numeric', month: 'long' });
  const { element, body } = disclosure(t('releaseNotes.series', { series, date }));
  element.addEventListener('toggle', () => body.append(...releases.map(versionSection)), { once: true });
  return element;
}

/** Everything the panel says about `all` (newest first). */
function contents(all: readonly ReleaseNotesVersion[]): HTMLElement[] {
  const releases = all.filter(isRelease);
  const series = new Map<string, DatedRelease[]>();
  for (const release of releases) {
    const name = seriesOf(release.version);
    series.set(name, [...(series.get(name) ?? []), release]);
  }
  const inUse = series.get(seriesOf(APP_VERSION)) ?? [];
  series.delete(seriesOf(APP_VERSION));
  return [
    ...all.filter((one) => one.version === null).map(unreleasedSection),
    // A release with internal changes alone has no section in the changelog.
    ...(inUse.some(({ version }) => version === APP_VERSION)
      ? []
      : [el('p', { text: t('releaseNotes.noChanges', { version: APP_VERSION }) })]),
    ...inUse.map(versionSection),
    ...(series.size > 0
      ? [
          formSection(
            t('releaseNotes.older'),
            [...series].map(([name, list]) => foldedSeries(name, list)),
          ),
        ]
      : []),
    el('p', {
      className: 'dialog-note',
      text: t('releaseNotes.oldest', { version: releases[releases.length - 1]?.version ?? APP_VERSION }),
    }),
  ];
}

export function showReleaseNotesPanel(): Promise<void> {
  return openSidePanel<void>(
    { title: t('releaseNotes.title'), icon: ScrollText, fallback: undefined, key: 'help.releaseNotes' },
    (body) => {
      body.classList.add('release-notes');
      body.append(emptyState(t('releaseNotes.loading')));
      void loadReleaseNotes().then(
        (releases) => body.replaceChildren(...contents(releases)),
        () => body.replaceChildren(emptyState(t('releaseNotes.failed'))),
      );
    },
  );
}
