// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The notes banner above the table (`src/ui/notes-banner.ts`): shown while
 * the active tab is a CSV file whose top rows are notes (lines starting with
 * `#`), with where the table starts, Remove Notes, and a button that closes
 * it for that file. It never deletes anything on its own.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../src/app/i18n';
import { AppState } from '../../src/app/state';
import { NotesBanner } from '../../src/ui/notes-banner';
import { subscribeSurfaces } from '../../src/ui/shell/refresh';
import type { Surfaces } from '../../src/ui/shell/surfaces';
import { asCsv, doc } from '../helpers';

const GA4 = '# Report\r\n# Start date: 20260101\r\n# End date: 20261210\r\nname,count\r\na,1\r\nb,2';

function setup() {
  const state = new AppState();
  const remove = vi.fn();
  const banner = new NotesBanner(state, remove);
  document.body.append(banner.element);
  state.subscribe(() => banner.render());
  return { state, banner, remove };
}

const button = (banner: NotesBanner, className: string): HTMLButtonElement =>
  banner.element.querySelector<HTMLButtonElement>(`.${className}`)!;

beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
});

describe('the notes banner', () => {
  it('says how many rows are notes and where the table starts', () => {
    const { state, banner } = setup();
    state.addTab('ga4.csv', doc(GA4), null, true);
    banner.render();
    expect(banner.element.hidden).toBe(false);
    expect(banner.element.textContent).toContain(t('leadingNotes.banner.title', { n: 3 }));
    expect(banner.element.textContent).toContain(t('leadingNotes.banner.hint', { first: 4 }));
    expect(button(banner, 'notes-banner-remove').textContent).toBe(t('leadingNotes.banner.remove'));
    expect(button(banner, 'notes-banner-remove').title).toBe(
      t('leadingNotes.banner.removeTitle', { n: 3, first: 4 }),
    );
    expect(button(banner, 'notes-banner-close').getAttribute('aria-label')).toBe(
      t('leadingNotes.banner.close'),
    );
  });

  it('stays hidden for a file without notes and with no file open', () => {
    const { state, banner } = setup();
    banner.render();
    expect(banner.element.hidden).toBe(true);
    state.addTab('plain.csv', doc('#,name\n1,a\n'), null, true);
    banner.render();
    expect(banner.element.hidden).toBe(true);
  });

  it('asks the command to remove the notes, and deletes nothing itself', () => {
    const { state, banner, remove } = setup();
    const tab = state.addTab('ga4.csv', doc(GA4), null, true);
    banner.render();
    button(banner, 'notes-banner-remove').click();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(asCsv(tab.doc).rowCount).toBe(6);
  });

  it('hides once the notes are deleted', () => {
    const { state, banner } = setup();
    const tab = state.addTab('ga4.csv', doc(GA4), null, true);
    state.setReadOnly(tab, false);
    banner.render();
    state.deleteRowBlocks(tab, [{ index: 0, count: 3 }]);
    expect(banner.element.hidden).toBe(true);
  });

  it('closes for that file only', () => {
    const { state, banner } = setup();
    const first = state.addTab('ga4.csv', doc(GA4), null, true);
    banner.render();
    button(banner, 'notes-banner-close').click();
    expect(banner.element.hidden).toBe(true);
    state.addTab('other.csv', doc(GA4), null, true);
    banner.render();
    expect(banner.element.hidden).toBe(false);
    state.activateTab(first.id);
    banner.render();
    expect(banner.element.hidden).toBe(true);
  });
});

/** A stand-in for every surface: any property is another stand-in, and calling one does nothing. */
function standIn(): unknown {
  const parts: Record<PropertyKey, unknown> = {};
  return new Proxy(() => undefined, { get: (_, key) => (parts[key] ??= standIn()) });
}

describe('the shell and the notes banner', () => {
  it('repaints the banner when the document changes, so it goes once the notes are deleted', () => {
    const state = new AppState();
    const banner = new NotesBanner(state, vi.fn());
    const surfaces = new Proxy({ notesBanner: banner } as Record<PropertyKey, unknown>, {
      get: (target, key) => (target[key] ??= standIn()),
    }) as unknown as Surfaces;
    subscribeSurfaces(state, surfaces, document.createElement('div'), document.createElement('div'));
    const tab = state.addTab('ga4.csv', doc(GA4), null, true);
    state.setReadOnly(tab, false);
    expect(banner.element.hidden).toBe(false);
    state.deleteRowBlocks(tab, [{ index: 0, count: 3 }]);
    expect(banner.element.hidden).toBe(true);
    state.undo(tab);
    expect(banner.element.hidden).toBe(false);
  });
});
