// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data > Check Values > Check Characters…: the side panel that lists a CSV
 * file's cells holding characters that may not save or import cleanly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { RsfDocument } from '../../src/core/rsf/document';
import { CharCheckPanel } from '../../src/ui/char-check-panel';
import { Grid } from '../../src/ui/grid';
import { doc, enc } from '../support/helpers';
import { stubUi } from '../support/stub-ui';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);
});
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

function setup(text: string | Uint8Array, encoding?: 'utf-8' | 'shift_jis') {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  document.body.append(grid.element);
  const csv = doc(text, encoding ? { encoding } : undefined);
  const tab = state.addTab('list.csv', csv, null);
  const panel = new CharCheckPanel(state, grid);
  document.body.append(panel.element);
  return { state, commands, tab, csv, panel };
}

const items = (panel: CharCheckPanel) =>
  Array.from(panel.element.querySelectorAll('.result-row')).map((li) => [
    li.querySelector('.result-row-ref')?.textContent,
    li.querySelector('.result-row-text')?.textContent,
  ]);

const message = (panel: CharCheckPanel) => panel.message.textContent;

const kind = (key: string) => t(`panel.checkChars.kind.${key}`);
const line = (key: string, chars: string) => t('panel.checkChars.group', { kind: kind(key), chars });

/** The checkbox of one kind. */
function kindBox(panel: CharCheckPanel, key: string): HTMLInputElement {
  return panel.element.querySelector<HTMLInputElement>(`input[data-kind="${key}"]`)!;
}

describe('CharCheckPanel', () => {
  it('lists each cell with its characters by kind, starting from the file encoding', () => {
    const { panel } = setup(enc('name,kana\n①㈱,ｶﾅ\nok,x　y\n', 'shift_jis'), 'shift_jis');
    panel.open();
    expect(panel.encodingSelect.value).toBe('shift_jis');
    expect(message(panel)).toBe(t('panel.checkChars.count', { n: 2 }));
    expect(items(panel)).toEqual([
      ['A2', line('vendor', '① ㈱')],
      ['B2', line('halfwidthKana', 'ｶ ﾅ')],
    ]);
    // The checkbox labels carry each kind's number of cells.
    expect(kindBox(panel, 'vendor').parentElement?.textContent).toBe(
      t('panel.checkChars.kindCount', { kind: kind('vendor'), n: 1 }),
    );
  });

  it('shows invisible characters as code points', () => {
    const { panel } = setup('id\nA​B\n');
    panel.open();
    expect(items(panel)).toEqual([['A2', line('invisible', 'U+200B')]]);
  });

  it('checks against another encoding when one is chosen', () => {
    const { panel } = setup('name\n𠮷野家\n😀\n');
    panel.open();
    expect(message(panel)).toBe(t('panel.checkChars.none'));
    panel.encodingSelect.value = 'shift_jis';
    panel.encodingSelect.dispatchEvent(new Event('change'));
    expect(items(panel)).toEqual([
      ['A2', line('unrepresentable', '𠮷')],
      ['A3', line('unrepresentable', '😀')],
    ]);
  });

  it('filters by kind without checking again, and says when no kind is chosen', () => {
    const { panel } = setup('①,ｱ\n');
    panel.open();
    expect(items(panel).map(([ref]) => ref)).toEqual(['A1', 'B1']);
    kindBox(panel, 'halfwidthKana').click();
    expect(items(panel).map(([ref]) => ref)).toEqual(['A1']);
    kindBox(panel, 'vendor').click();
    kindBox(panel, 'invisible').click();
    kindBox(panel, 'unrepresentable').click();
    expect(message(panel)).toBe(t('panel.checkChars.noKinds'));
    expect(items(panel)).toEqual([]);
  });

  it('drops a fixed cell as soon as the file changes', () => {
    const { state, tab, panel } = setup('ｱ,ｲ\n');
    panel.open();
    expect(state.editCell(tab, 0, 0, 'ア')).toBe(true);
    panel.render();
    expect(items(panel).map(([ref]) => ref)).toEqual(['B1']);
  });

  it('clicking an entry selects its cell without editing anything', () => {
    const { state, tab, csv, panel } = setup('a,b\nc,ｱ\n');
    panel.open();
    panel.element.querySelector<HTMLElement>('.result-row')!.click();
    expect(state.activeTab?.selection).toMatchObject({ row: 1, col: 1 });
    expect(tab.doc).toBe(csv);
    expect(csv.isDirty).toBe(false);
  });

  it('types into the cell after a press on its entry, and keeps the keyboard on the list for a key', () => {
    const { panel } = setup('a,ｱ\n');
    panel.open();
    const row = panel.element.querySelector<HTMLElement>('.result-row')!;
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(document.activeElement).toBe(row);
    row.click();
    expect(document.activeElement?.className).toContain('sink');
  });

  it('says it works on CSV files only on a spreadsheet tab', () => {
    const { state, panel } = setup('a\n');
    panel.open();
    state.addTab('book.rsf', RsfDocument.empty('book.rsf', 2, 2, 'Sheet1'), null);
    panel.render();
    expect(message(panel)).toBe(t('panel.checkChars.csvOnly'));
    expect(panel.encodingSelect.disabled).toBe(true);
  });

  it('checks a large file a slice at a time, then keeps its list until Check Again', async () => {
    const rows = Array.from({ length: 12_000 }, (_, i) => (i === 11_999 ? '①,x' : 'a,b'));
    const { state, tab, panel } = setup(`${rows.join('\n')}\n`);
    panel.open();
    // The first slice runs at once; the rest wait for the browser.
    expect(message(panel)).toMatch(/^Checking characters… \d+%$/);
    expect(items(panel)).toEqual([]);
    await vi.waitFor(() => expect(items(panel).map(([ref]) => ref)).toEqual(['A12000']));
    expect(state.editCell(tab, 0, 0, 'ｱ')).toBe(true);
    panel.render();
    // Not checked again on its own: the old list stays, marked as out of date.
    expect(items(panel).map(([ref]) => ref)).toEqual(['A12000']);
    expect(panel.recheckButton.parentElement?.hidden).toBe(false);
    panel.recheckButton.click();
    await vi.waitFor(() => expect(items(panel).map(([ref]) => ref)).toEqual(['A1', 'A12000']));
    expect(panel.recheckButton.parentElement?.hidden).toBe(true);
  });
});
