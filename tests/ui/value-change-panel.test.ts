// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data > Check Values > Check Values Other Software Changes…: the side panel
 * that lists the values of a CSV file which a spreadsheet would read as
 * something else than the text they are.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../src/app/commands';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { AppState } from '../../src/app/state';
import { RsfDocument } from '../../src/core/rsf/document';
import { Grid } from '../../src/ui/grid';
import { ValueChangePanel } from '../../src/ui/value-change-panel';
import { doc } from '../support/helpers';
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

function setup(text: string) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  const csv = doc(text, { encoding: 'utf-8', delimiter: ',' });
  const tab = state.addTab('list.csv', csv, null);
  const panel = new ValueChangePanel(state, grid);
  document.body.append(grid.element, panel.element);
  return { state, tab, csv, panel };
}

/** Lets a check of a small file, which waits for nothing but itself, come to its end. */
async function shown(panel: ValueChangePanel): Promise<void> {
  await vi.waitFor(() => expect(panel.message.textContent).not.toMatch(/^Checking values/));
}

const entries = (panel: ValueChangePanel) =>
  Array.from(panel.element.querySelectorAll('.result-row')).map((row) => [
    row.querySelector('.result-row-ref')?.textContent,
    row.querySelector('.result-row-text')?.textContent,
  ]);
const refs = (panel: ValueChangePanel) => entries(panel).map(([ref]) => ref);
const kind = (id: string) => t(`panel.valueChanges.kind.${id}`);
const line = (id: string, value: string) => t('panel.checkChars.group', { kind: kind(id), chars: value });
const kindBox = (panel: ValueChangePanel, id: string) =>
  panel.element.querySelector<HTMLInputElement>(`#value-change-${id}`)!;
const columns = (panel: ValueChangePanel) =>
  Array.from(panel.columnSelect.options).map(({ text, value }) => [value, text]);

const FILE = 'code,when,note\n0123,1-2,=x\n"007",May,a\n12,12E5,1234567890123\n';

describe('ValueChangePanel', () => {
  it('lists each value with the kind of change, and counts them by kind and by column', async () => {
    const { panel } = setup(FILE);
    panel.open();
    await shown(panel);
    expect(panel.message.textContent).toBe(t('panel.valueChanges.count', { n: 6 }));
    expect(entries(panel)).toEqual([
      ['A2', line('leadingZero', '0123')],
      ['B2', line('date', '1-2')],
      ['C2', line('sign', '=x')],
      ['A3', line('leadingZero', '007')],
      ['B4', line('exponent', '12E5')],
      ['C4', line('longNumber', '1234567890123')],
    ]);
    expect(kindBox(panel, 'leadingZero').parentElement?.textContent).toBe(
      t('panel.checkChars.kindCount', { kind: kind('leadingZero'), n: 2 }),
    );
    expect(columns(panel)).toEqual([
      ['', t('panel.checkChars.kindCount', { kind: t('panel.valueChanges.allColumns'), n: 6 })],
      ['0', expect.stringContaining('code')],
      ['1', expect.stringContaining('when')],
      ['2', expect.stringContaining('note')],
    ]);
  });

  it('lists one column, and only the kinds that are chosen', async () => {
    const { panel } = setup(FILE);
    panel.open();
    await shown(panel);
    panel.columnSelect.value = '1';
    panel.columnSelect.dispatchEvent(new Event('change'));
    expect(refs(panel)).toEqual(['B2', 'B4']);
    expect(kindBox(panel, 'leadingZero').parentElement?.textContent).toContain('0');
    kindBox(panel, 'date').click();
    expect(refs(panel)).toEqual(['B4']);
    kindBox(panel, 'exponent').click();
    expect(panel.message.textContent).toBe(t('panel.valueChanges.none'));
    for (const id of ['leadingZero', 'longNumber', 'sign', 'fullDate']) {
      kindBox(panel, id).click();
    }
    expect(panel.message.textContent).toBe(t('panel.valueChanges.noKinds'));
    expect(entries(panel)).toEqual([]);
  });

  it('checks again after a change, and keeps the chosen column while it has such values', async () => {
    const { state, tab, panel } = setup(FILE);
    panel.open();
    await shown(panel);
    panel.columnSelect.value = '0';
    panel.columnSelect.dispatchEvent(new Event('change'));
    expect(state.editCell(tab, 1, 0, 'x', 'history.editCell')).toBe(true);
    panel.render();
    await shown(panel);
    expect(refs(panel)).toEqual(['A3']);
    expect(state.editCell(tab, 2, 0, 'y', 'history.editCell')).toBe(true);
    panel.render();
    await shown(panel);
    expect(panel.columnSelect.value).toBe('');
    expect(refs(panel)).toEqual(['B2', 'C2', 'B4', 'C4']);
  });

  it('goes to the cell of an entry, and changes nothing', async () => {
    const { state, csv, tab, panel } = setup(FILE);
    state.setReadOnly(tab, true);
    panel.open();
    await shown(panel);
    panel.element.querySelectorAll<HTMLElement>('.result-row')[4].click();
    expect(tab.selection).toMatchObject({ row: 3, col: 1 });
    expect(tab.doc).toBe(csv);
    expect(csv.isDirty).toBe(false);
  });

  it('says that there are none, and that a spreadsheet is not checked', async () => {
    const { state, panel } = setup('a,b\n1,x\n');
    panel.open();
    await shown(panel);
    expect(panel.message.textContent).toBe(t('panel.valueChanges.none'));
    state.addTab('book.rsf', RsfDocument.empty('book.rsf', 2, 2, 'Sheet1'), null);
    panel.render();
    expect(panel.message.textContent).toBe(t('panel.valueChanges.csvOnly'));
    expect(panel.columnSelect.disabled).toBe(true);
    expect(kindBox(panel, 'date').disabled).toBe(true);
  });

  it('checks a large file a slice at a time, then keeps its list until Check Again', async () => {
    const rows = Array.from({ length: 12_000 }, (_, i) => (i === 11_999 ? '01,x' : 'a,b'));
    const { state, tab, panel } = setup(`${rows.join('\n')}\n`);
    panel.open();
    expect(panel.message.textContent).toMatch(/^Checking values… \d+%$/);
    await vi.waitFor(() => expect(refs(panel)).toEqual(['A12000']));
    expect(state.editCell(tab, 0, 0, '02', 'history.editCell')).toBe(true);
    panel.render();
    // Not checked again on its own: the old list stays, marked as out of date.
    expect(refs(panel)).toEqual(['A12000']);
    expect(panel.recheckButton.parentElement?.hidden).toBe(false);
    panel.recheckButton.click();
    await vi.waitFor(() => expect(refs(panel)).toEqual(['A1', 'A12000']));
    expect(panel.recheckButton.parentElement?.hidden).toBe(true);
  });

  it('reads its texts again in the language that is chosen', async () => {
    const { panel } = setup(FILE);
    panel.open();
    await shown(panel);
    setLocale('ja');
    panel.refresh();
    await shown(panel);
    expect(panel.element.getAttribute('aria-label')).toBe(t('panel.valueChanges.title'));
    expect(panel.message.textContent).toBe(t('panel.valueChanges.count', { n: 6 }));
    expect(refs(panel)).toHaveLength(6);
  });
});
