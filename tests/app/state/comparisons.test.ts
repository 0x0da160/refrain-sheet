// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { changedSinceRead, comparedName, type ComparedFile } from '../../../src/app/state/comparisons';
import { doc } from '../../support/helpers';

function setup() {
  const state = new AppState();
  const files = ['a.csv', 'b.csv', 'c.csv'].map((name): ComparedFile => {
    const tab = state.addTab(name, doc(`${name}\n`), null);
    return { tab, loaded: null, sheetId: null, read: null };
  });
  return { state, files, comparisons: state.comparisons };
}

describe('ComparisonsState', () => {
  it('stands in front only while no file does', () => {
    const { state, files, comparisons } = setup();
    const opened = comparisons.open(files[0], files[1]);
    expect(state.activeTab).toBeNull();
    expect(comparisons.active).toBe(opened);
    state.activateTab(files[2].tab!.id);
    expect(comparisons.active).toBeNull();
    comparisons.activate(opened.id);
    expect(comparisons.active).toBe(opened);
    expect(state.activeTab).toBeNull();
  });

  it('brings the next comparison to the front when one is closed, and then the last file', () => {
    const { state, files, comparisons } = setup();
    const first = comparisons.open(files[0], files[1]);
    const second = comparisons.open(files[1], files[2]);
    comparisons.activate(first.id);
    comparisons.close(first.id);
    expect(comparisons.active).toBe(second);
    comparisons.close(second.id);
    expect(comparisons.list).toEqual([]);
    expect(state.activeTab?.name).toBe('c.csv');
  });

  it('leaves the file in front alone when a comparison behind it is closed', () => {
    const { state, files, comparisons } = setup();
    const opened = comparisons.open(files[0], files[1]);
    state.activateTab(files[0].tab!.id);
    comparisons.close(opened.id);
    expect(state.activeTab?.name).toBe('a.csv');
  });

  it('keeps showing a file whose tab was closed, and gives the tab back', () => {
    const { state, files, comparisons } = setup();
    const [a, b] = files;
    const opened = comparisons.open(a, b);
    state.closeTab(a.tab!.id);
    expect(comparedName(opened.left)).toBe('a.csv');
    state.closedTab.restore(a.tab!);
    expect(state.activeTab).toBe(a.tab);
    expect(state.tabs).toHaveLength(3);
    // An open file is only brought to the front.
    state.closedTab.restore(b.tab!);
    expect(state.activeTab).toBe(b.tab);
    expect(state.tabs).toHaveLength(3);
  });

  it('swaps the sides and tells the views', () => {
    const { state, files, comparisons } = setup();
    const opened = comparisons.open(files[0], files[1]);
    const told = vi.fn();
    state.subscribe(told);
    comparisons.swap(opened);
    expect([opened.left, opened.right].map(comparedName)).toEqual(['b.csv', 'a.csv']);
    expect(told).toHaveBeenCalled();
  });

  it('knows a file that was edited since it was compared', () => {
    const { state, files } = setup();
    const [a] = files;
    const tab = a.tab!;
    expect(changedSinceRead(a)).toBe(false);
    a.read = { doc: tab.doc, revision: tab.doc.revisionCounter };
    expect(changedSinceRead(a)).toBe(false);
    state.editCell(tab, 0, 0, 'other');
    expect(changedSinceRead(a)).toBe(true);
  });
});
