// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The tab of a comparison, after the tabs of the files. */
import { beforeEach, describe, expect, it } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import type { ComparedFile } from '../../../src/app/state/comparisons';
import { TabBar } from '../../../src/ui/tab-bar';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

beforeEach(() => {
  document.body.textContent = '';
});

function setup() {
  const state = new AppState();
  const bar = new TabBar(state, new Commands(state, stubUi(), document));
  state.subscribe(() => bar.render());
  document.body.append(bar.element);
  const files = ['a.csv', 'b.csv'].map((name): ComparedFile => {
    const tab = state.addTab(name, doc(`${name}\n`), null);
    return { tab, loaded: null, sheetId: null, read: null };
  });
  const comparison = state.comparisons.open(files[0], files[1]);
  const tabs = (): HTMLElement[] => [...bar.element.querySelectorAll<HTMLElement>('[role="tab"]')];
  const front = (): string | undefined =>
    tabs().find((tab) => tab.getAttribute('aria-selected') === 'true')?.dataset.tabId;
  return { state, comparison, tabs, front, files };
}

describe('the tab of a comparison', () => {
  it('stands last, named after both files, and is the one selected', () => {
    const { tabs, front, comparison } = setup();
    expect(tabs()).toHaveLength(3);
    expect(tabs()[2].textContent).toContain(t('compare.tab', { left: 'a.csv', right: 'b.csv' }));
    expect(front()).toBe(comparison.id);
  });

  it('is reached by a press and by the arrow keys, as the files are', () => {
    const { state, tabs, front, comparison, files } = setup();
    tabs()[1].click();
    expect(front()).toBe(files[1].tab!.id);
    tabs()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(state.comparisons.active).toBe(comparison);
    tabs()[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(state.activeTab).toBe(files[1].tab);
  });

  it('is closed by its button, which leaves the files open', () => {
    const { state, tabs } = setup();
    const button = tabs()[2].parentElement!.querySelector<HTMLElement>(
      `[aria-label^="${t('tab.closeComparison')}"]`,
    )!;
    button.click();
    expect(state.comparisons.list).toEqual([]);
    expect(tabs()).toHaveLength(2);
    expect(state.activeTab?.name).toBe('b.csv');
  });
});
