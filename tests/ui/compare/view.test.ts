// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The tab that compares two files, as it is drawn and used. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import * as phoneLayout from '../../../src/app/phone-layout';
import { getComparePreferences, setComparePreferences } from '../../../src/app/prefs/compare';
import { AppState } from '../../../src/app/state';
import type { ComparedFile } from '../../../src/app/state/comparisons';
import { CompareView } from '../../../src/ui/compare';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const locale = getLocale();
const preferences = { ...getComparePreferences() };
beforeEach(() => {
  setLocale('en');
  document.body.textContent = '';
});
afterEach(() => {
  setLocale(locale);
  setComparePreferences(preferences);
  vi.restoreAllMocks();
});

const LEFT = 'id,name,count\nN1,Ann,1\nN2,Bob,2\nN3,Cy,3\nN4,Di,4\n';
const RIGHT = 'id,name,count\nN1,Ann,1\nN2,<b>Rob</b>,2\nN4,Di,4\nN5,Ed,5\n';

async function setup(left = LEFT, right = RIGHT) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const view = new CompareView(state, commands);
  document.body.append(view.element, view.settings.element);
  state.subscribe(() => view.refresh());
  const files = [left, right].map((content, i): ComparedFile => {
    const tab = state.addTab(`${i}.csv`, doc(content), null);
    return { tab, loaded: null, sheetId: null, read: null };
  });
  const comparison = state.comparisons.open(files[0], files[1]);
  await vi.waitFor(() =>
    expect(view.element.querySelector('.compare-body')!.childElementCount).toBeGreaterThan(0),
  );
  const { element } = view;
  const segment = (name: string): void => {
    const input = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (node) => node.closest('label')?.textContent === name || node.nextElementSibling?.textContent === name,
    );
    input!.click();
  };
  const status = (): string => element.querySelector('.compare-status')!.textContent;
  const texts = (selector: string): string[] =>
    [...element.querySelectorAll(selector)].map((node) => node.textContent);
  return { state, view, element, comparison, segment, status, texts };
}

const press = (key: string): boolean =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, cancelable: true }));

describe('side by side', () => {
  it('draws each row once for both files, with values as text', async () => {
    const { element, texts } = await setup();
    const rows = [...element.querySelectorAll('.compare-row:not(.head)')];
    expect(rows.map((row) => row.className.split(' ')[1])).toEqual([
      'same',
      'changed',
      'removed',
      'same',
      'added',
    ]);
    expect(rows[1].querySelectorAll('.compare-cells')).toHaveLength(2);
    expect(element.querySelector('.compare-row b')).toBeNull();
    expect(texts('.compare-row.changed mark')).toEqual(expect.arrayContaining(['Bob']));
    // The added row leaves the side of the earlier file empty.
    expect(rows[4].querySelector('.void')).not.toBeNull();
  });

  it('goes from change to change with the buttons and the keys', async () => {
    const { element, status } = await setup();
    element.querySelector<HTMLElement>('#compare-next')!.click();
    expect(element.querySelector('.compare-row.at')?.classList.contains('changed')).toBe(true);
    expect(status()).toContain('Bob → ');
    press('ArrowDown');
    expect(element.querySelector('.compare-row.at')?.classList.contains('removed')).toBe(true);
    press('ArrowUp');
    press('ArrowUp');
    expect(element.querySelector('.compare-row.at')?.classList.contains('added')).toBe(true);
  });

  it('says how the files are named and what was found, and hides a kind', async () => {
    const { element, texts } = await setup();
    expect(texts('.compare-file-name')).toEqual(['0.csv', '1.csv']);
    const removed = element.querySelector<HTMLElement>('#compare-kind-removed')!;
    expect(removed.getAttribute('aria-pressed')).toBe('true');
    removed.click();
    expect(element.querySelector('#compare-kind-removed')!.getAttribute('aria-pressed')).toBe('false');
    expect(element.querySelector('.compare-row.removed')).toBeNull();
  });

  it('puts the later file first when the two are swapped', async () => {
    const { element, texts, comparison } = await setup();
    element.querySelector<HTMLElement>('#compare-swap')!.click();
    await vi.waitFor(() => expect(texts('.compare-file-name')).toEqual(['1.csv', '0.csv']));
    await vi.waitFor(() => expect(element.querySelector('.compare-row.changed')).not.toBeNull());
    expect(comparison.left.tab?.name).toBe('1.csv');
    expect(element.querySelector('.compare-row.changed .compare-cells')!.textContent).toContain('Rob');
  });
});

describe('the other ways to show it', () => {
  it('one table holds both values in a cell', async () => {
    const { segment, texts } = await setup();
    segment(t('compare.layout.one'));
    expect(texts('.compare-row.changed del')).toEqual(['Bob']);
    expect(texts('.compare-row.changed ins')).toEqual(['<b>Rob</b>']);
    expect(getComparePreferences().layout).toBe('one');
  });

  it('the list has a line for each changed value', async () => {
    const { segment, element } = await setup();
    segment(t('compare.layout.list'));
    expect(element.querySelectorAll('.compare-line:not(.head)')).toHaveLength(3);
  });

  it('one over the other shows one file at a time', async () => {
    const { segment, element } = await setup();
    segment(t('compare.layout.flip'));
    expect(element.querySelector('.compare-row.changed')!.textContent).toContain('Rob');
    segment(t('compare.left'));
    expect(element.querySelector('.compare-row.changed')!.textContent).toContain('Bob');
  });

  it('as text compares the lines of the files', async () => {
    const { segment, element } = await setup();
    segment(t('compare.as.text'));
    await vi.waitFor(() => expect(element.querySelector('.compare-text')).not.toBeNull());
    expect(element.querySelector('.compare-text')!.textContent).toContain('N2,Bob,2');
  });
});

describe('at a phone’s width', () => {
  it('shows a card for each changed row, with the buttons at the bottom', async () => {
    vi.spyOn(phoneLayout, 'isPhoneWidth').mockReturnValue(true);
    const { element, view, texts, status } = await setup();
    expect(element.querySelector('.compare-bar')).toBeNull();
    expect(texts('.compare-card .compare-card-name')).toEqual(['N2', 'N3', 'N5']);
    expect(texts('.compare-card:first-child .compare-value')).toEqual(['Bob', '<b>Rob</b>']);
    element.querySelector<HTMLElement>('#compare-phone-next')!.click();
    expect(status()).toContain('Row 3 N2');
    element.querySelector<HTMLElement>('#compare-phone-settings')!.click();
    expect(view.settings.isOpen).toBe(true);
    expect(view.settings.element.querySelectorAll('input[type="radio"]').length).toBeGreaterThan(4);
  });
});

describe('two files without a difference', () => {
  it('says so, and still shows the rows on request', async () => {
    const { element } = await setup(LEFT, LEFT);
    expect(element.querySelector('.compare-same-title')!.textContent).toBe(t('compare.verdict.identical'));
    const [button] = [...element.querySelectorAll('button')].filter(
      (node) => node.textContent === t('compare.seeRows'),
    );
    button.click();
    expect(element.querySelectorAll('.compare-row:not(.head)')).toHaveLength(4);
  });
});

describe('a comparison behind a file', () => {
  it('is put away, and compares an edited file again when it comes back', async () => {
    const { state, view, element, comparison } = await setup();
    const { tab } = comparison.right;
    state.activateTab(tab!.id);
    expect(element.hidden).toBe(true);
    expect(view.settings.isOpen).toBe(false);
    state.editCell(tab!, 1, 1, 'Zoe');
    state.comparisons.activate(comparison.id);
    expect(element.hidden).toBe(false);
    await vi.waitFor(() => expect(element.querySelectorAll('.compare-row.changed')).toHaveLength(2));
  });
});

describe('the settings', () => {
  it('match the rows by a column the user picks, and leave columns out', async () => {
    const { element, view } = await setup();
    element.querySelector<HTMLElement>('#compare-settings')!.click();
    const panel = view.settings.element;
    const match = panel.querySelector<HTMLSelectElement>('#compare-match')!;
    expect(match.selectedOptions[0].textContent).toContain('id');
    match.value = 'order';
    match.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(element.querySelectorAll('.compare-row.changed')).toHaveLength(3));
  });
});
