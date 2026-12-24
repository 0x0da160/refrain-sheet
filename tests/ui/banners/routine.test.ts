// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The routine banner above the table (`src/ui/banners/routine.ts`): shown
 * while the active tab is a CSV file, as opened, whose headings a routine
 * kept on this device holds; it offers Run Steps and never runs anything on
 * its own. Any change to the file, or closing it, hides it for that file.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import { saveCsvSteps } from '../../../src/app/saved-csv-steps';
import { AppState } from '../../../src/app/state';
import type { CsvSteps } from '../../../src/core/csv/steps';
import { RoutineBanner } from '../../../src/ui/banners/routine';
import { asCsv, doc } from '../../support/helpers';

const ROUTINE: CsvSteps = {
  name: 'Monthly members',
  headerRow: true,
  steps: [{ tool: 'trim', columns: [{ heading: 'name' }] }],
  match: { headings: ['id', 'name'] },
};

const MEMBERS = 'id,name\r\n1, Ann \r\n2,Bob\r\n';

function setup() {
  const state = new AppState();
  const run = vi.fn();
  const banner = new RoutineBanner(state, run);
  document.body.append(banner.element);
  state.subscribe(() => banner.render());
  return { state, banner, run };
}

const button = (banner: RoutineBanner, className: string): HTMLButtonElement =>
  banner.element.querySelector<HTMLButtonElement>(`.${className}`)!;

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  setLocale('en');
});

describe('the routine banner', () => {
  it('names the routine for a file with its headings and offers to run it', () => {
    saveCsvSteps(ROUTINE);
    const { state, banner, run } = setup();
    const tab = state.addTab('members.csv', doc(MEMBERS), null, true);
    banner.render();
    expect(banner.element.hidden).toBe(false);
    expect(banner.element.textContent).toContain(t('routineBanner.title', { name: 'Monthly members' }));
    expect(button(banner, 'banner-action').textContent).toBe(t('routineBanner.run'));
    button(banner, 'banner-action').click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(asCsv(tab.doc).getValue(1, 1)).toBe(' Ann ');
    // Used once, it goes for that file.
    expect(banner.element.hidden).toBe(true);
  });

  it('stays hidden for other headings, plain steps and no open file', () => {
    saveCsvSteps({ ...ROUTINE, match: undefined });
    const { state, banner } = setup();
    banner.render();
    expect(banner.element.hidden).toBe(true);
    state.addTab('members.csv', doc(MEMBERS), null, true);
    banner.render();
    expect(banner.element.hidden).toBe(true);
    saveCsvSteps(ROUTINE);
    state.addTab('other.csv', doc('code,name\r\n1,a\r\n'), null, true);
    banner.render();
    expect(banner.element.hidden).toBe(true);
  });

  it('hides once the file changes, and for a file closed only', () => {
    saveCsvSteps(ROUTINE);
    const { state, banner } = setup();
    const first = state.addTab('members.csv', doc(MEMBERS), null, true);
    state.setReadOnly(first, false);
    banner.render();
    expect(banner.element.hidden).toBe(false);
    state.editCell(first, 1, 0, '9');
    expect(banner.element.hidden).toBe(true);
    const second = state.addTab('again.csv', doc(MEMBERS), null, true);
    banner.render();
    expect(banner.element.hidden).toBe(false);
    button(banner, 'banner-close').click();
    expect(banner.element.hidden).toBe(true);
    state.addTab('third.csv', doc(MEMBERS), null, true);
    banner.render();
    expect(banner.element.hidden).toBe(false);
    state.activateTab(second.id);
    banner.render();
    expect(banner.element.hidden).toBe(true);
  });

  it('does not offer a routine saved after the file was first shown', () => {
    const { state, banner } = setup();
    state.addTab('members.csv', doc(MEMBERS), null, true);
    banner.render();
    saveCsvSteps(ROUTINE);
    banner.render();
    expect(banner.element.hidden).toBe(true);
  });
});
