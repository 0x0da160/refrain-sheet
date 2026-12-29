// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Help ▸ Release Notes (src/ui/dialogs/release-notes.ts), and the version that opens it wherever it
 * stands (src/ui/version-item.ts).
 */
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setMinimalEditionForTests } from '../../../src/app/edition';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { ReleaseNotesVersion } from '../../../src/app/release-notes';
import { AppState } from '../../../src/app/state';
import { APP_VERSION_DISPLAY, displayVersion } from '../../../src/app/version';
import { APP_VERSION } from '../../../src/core/app-identity';
import { Dialogs } from '../../../src/ui/dialogs';
import { StatusBar } from '../../../src/ui/status-bar';
import { WelcomeScreen } from '../../../src/ui/welcome-screen';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  setMinimalEditionForTests(false);
  globalThis.refrainReleaseNotes = undefined;
  document.body.replaceChildren();
});

/** What the build's script does with the notes (scripts/lib/release-notes.mjs). */
function ship(versions: ReleaseNotesVersion[]): void {
  const bytes = Buffer.from(JSON.stringify(versions));
  globalThis.refrainReleaseNotes = {
    size: bytes.length,
    data: deflateRawSync(bytes).toString('base64'),
  };
}

const version = (number: string | null, en: string, ja?: string): ReleaseNotesVersion => ({
  version: number,
  date: number && '2026-01-02',
  changes: [{ kind: 'added', notes: [{ en, ...(ja ? { ja } : {}) }] }],
});

/** The open panel's body, once it shows what `ship` was given. */
async function openPanel(): Promise<HTMLElement> {
  void new Dialogs().showAbout('releaseNotes');
  const body = document.querySelector<HTMLElement>('.side-panel .release-notes')!;
  await vi.waitFor(() => expect(body.textContent).not.toBe(t('releaseNotes.loading')));
  return body;
}

const headings = (body: HTMLElement): string[] =>
  [...body.querySelectorAll('h3.release-title')].map((title) => title.textContent);

describe('Release Notes', () => {
  it('list the series in use from the newest version, with a mark on this one', async () => {
    ship([version(APP_VERSION, 'Now.'), version(APP_VERSION.replace(/\d+$/, '99'), 'Another.')]);
    const body = await openPanel();
    expect(headings(body)).toEqual([
      `v${APP_VERSION}${t('releaseNotes.current')}January 2, 2026`,
      `v${APP_VERSION.replace(/\d+$/, '99')}January 2, 2026`,
    ]);
    expect(body.querySelector('h4')!.textContent).toBe(t('releaseNotes.kind.added'));
    expect(body.querySelector('li')!.textContent).toBe('Now.');
    expect(body.textContent).not.toContain(t('releaseNotes.noChanges', { version: APP_VERSION }));
  });

  it('put what this build has beyond its version first, and say what that means', async () => {
    ship([version(null, 'Merged.'), version(APP_VERSION, 'Now.')]);
    const body = await openPanel();
    const first = body.querySelector('section')!;
    expect(first.querySelector('h3 span')!.textContent).toBe(`v${APP_VERSION}+`);
    expect(first.querySelector('.dialog-note')!.textContent).toBe(
      t('releaseNotes.unreleased', { version: APP_VERSION }),
    );
    expect(first.querySelector('li')!.textContent).toBe('Merged.');
  });

  it('keep an older series folded, and build it once when it is unfolded', async () => {
    ship([version(APP_VERSION, 'Now.'), version('0.0.2', 'Second.'), version('0.0.1', 'First.')]);
    const body = await openPanel();
    const series = body.querySelector('details')!;
    expect(series.querySelector('summary')!.textContent).toContain('v0.0 (January 2026)');
    expect(series.textContent).not.toContain('Second.');
    const toggle = async (open: boolean): Promise<void> => {
      const toggled = new Promise((resolve) => series.addEventListener('toggle', resolve, { once: true }));
      series.open = open;
      await toggled;
    };
    await toggle(true);
    await toggle(false);
    await toggle(true);
    expect([...series.querySelectorAll('h3')].map((h3) => h3.textContent)).toEqual([
      'v0.0.2January 2, 2026',
      'v0.0.1January 2, 2026',
    ]);
    expect(body.textContent).toContain(t('releaseNotes.oldest', { version: '0.0.1' }));
  });

  it('say so when this version changed nothing a user would notice', async () => {
    ship([version('0.0.1', 'First.')]);
    const body = await openPanel();
    expect(body.textContent).toContain(t('releaseNotes.noChanges', { version: APP_VERSION }));
  });

  it('are in the language of the app, or marked as English where there is only that', async () => {
    setLocale('ja');
    ship([version(null, 'Both.', '両方。'), version(APP_VERSION, 'Only `=A1` and **bold**.')]);
    const body = await openPanel();
    const [both, one] = body.querySelectorAll('li');
    expect(both.textContent).toBe('両方。');
    expect(both.hasAttribute('lang')).toBe(false);
    expect(one.textContent).toBe('Only =A1 and bold.');
    expect(one.lang).toBe('en');
    expect(one.querySelector('code')!.textContent).toBe('=A1');
    expect(one.querySelector('strong')!.textContent).toBe('bold');
  });

  it('show text, never HTML', async () => {
    ship([version(APP_VERSION, '<img src=x onerror=alert(1)>')]);
    const body = await openPanel();
    expect(body.querySelector('li img')).toBeNull();
    expect(body.querySelector('li')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('say so when their script did not arrive', async () => {
    const body = await openPanel();
    expect(body.textContent).toBe(t('releaseNotes.failed'));
  });
});

describe('the version', () => {
  /** What opens the release notes on each surface: a press on the version. */
  function surfaces(): { ui: UiPort; versions: Record<string, HTMLElement> } {
    const ui = stubUi();
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const welcome = new WelcomeScreen(commands);
    welcome.refresh(true);
    const statusBar = new StatusBar(state, () => undefined, vi.fn(), commands);
    document.body.append(welcome.element, statusBar.element);
    const inTheBar = statusBar.element.querySelector<HTMLElement>('.status-version')!;
    state.addTab('data.csv', doc('a,b\n'), null);
    statusBar.render();
    statusBar.element.querySelector<HTMLButtonElement>('.status-more')!.click();
    const rows = [...document.querySelectorAll('.status-details-popover tr')];
    const dialogs = new Dialogs();
    dialogs.run = (id) => void commands.run(id);
    void dialogs.showAbout();
    return {
      ui,
      versions: {
        home: welcome.element.querySelector<HTMLElement>('.welcome-version')!,
        bar: inTheBar,
        details: rows[rows.length - 1].querySelector<HTMLElement>('td')!,
        about: document.querySelector<HTMLElement>('.about-version')!,
      },
    };
  }

  it('opens the release notes on the home screen, the status bar, Details and About', () => {
    const { ui, versions } = surfaces();
    for (const [where, element] of Object.entries(versions)) {
      expect(element.textContent, where).toContain(APP_VERSION_DISPLAY);
      const button = element.closest('button') ?? element.querySelector('button');
      expect(button?.dataset.tooltip, where).toBe(t('releaseNotes.show'));
      button!.click();
    }
    expect(ui.showAbout).toHaveBeenCalledTimes(4);
    expect(ui.showAbout).toHaveBeenCalledWith('releaseNotes');
  });

  it('is plain text in the CSV-only edition, which has no release notes', () => {
    setMinimalEditionForTests(true);
    for (const [where, element] of Object.entries(surfaces().versions)) {
      expect(element.textContent, where).toContain(APP_VERSION_DISPLAY);
      expect(element.closest('button') ?? element.querySelector('button'), where).toBeNull();
    }
  });

  it('has a "+" while the build has changes no release has', () => {
    expect(displayVersion('1.2.3', 0)).toBe('v1.2.3');
    expect(displayVersion('1.2.3', 4)).toBe('v1.2.3+');
  });
});
