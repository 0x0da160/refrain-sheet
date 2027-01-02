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
import type { OrderReason } from '../../../src/core/compare/file-order';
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

async function setup(left = LEFT, right = RIGHT, orderedBy: OrderReason | null = null) {
  const state = new AppState();
  const ui = stubUi();
  const commands = new Commands(state, ui, document);
  const view = new CompareView(state, commands);
  document.body.append(view.element, view.settings.element);
  state.subscribe(() => view.refresh());
  const files = [left, right].map((content, i): ComparedFile => {
    const tab = state.addTab(`${i}.csv`, doc(content), null);
    return { tab, loaded: null, sheetId: null, read: null };
  });
  const comparison = state.comparisons.open(files[0], files[1], orderedBy);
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
  const get = (selector: string): HTMLElement => {
    const node = element.querySelector<HTMLElement>(selector);
    if (!node) throw new Error(`nothing at ${selector}`);
    return node;
  };
  /** The entry of the list of what was found that is named `name`. */
  const finding = (name: string): HTMLElement => {
    const row = [...element.querySelectorAll<HTMLElement>('.finding')].find(
      (node) => node.querySelector('.finding-row-name')?.textContent === name,
    );
    if (!row) throw new Error(`no finding named ${name}`);
    return row;
  };
  const press = (name: string): void => finding(name).querySelector<HTMLElement>('.finding-row')!.click();
  return { state, ui, commands, view, element, comparison, segment, status, texts, get, finding, press };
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

  it('sets the headings of amounts at the right, over their values', async () => {
    const { element } = await setup();
    const head = element.querySelector('.compare-row.head .compare-cells')!;
    const atRight = [...head.querySelectorAll('.compare-cell')].map((cell) => [
      cell.textContent,
      cell.classList.contains('number'),
    ]);
    expect(atRight).toEqual([
      ['id', false],
      ['name', false],
      ['count', true],
    ]);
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

  it('says how the files are named, and how much was compared', async () => {
    const { texts, status } = await setup();
    expect(texts('.compare-file-name')).toEqual(['0.csv', '1.csv']);
    expect(status()).toBe('5 row(s) compared, 3 with a difference');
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

describe('what was found', () => {
  it('is told in a sentence, and then one by one in groups', async () => {
    const { texts, get } = await setup();
    expect(get('.compare-verdict h2').textContent).toBe(
      'Found 1 cell(s) with another value, 1 row(s) added, 1 row(s) removed.',
    );
    expect(texts('.compare-group h3')).toEqual(['Other values', 'Rows']);
    expect(texts('.finding-row-name')).toEqual(['name', 'Added', 'Removed']);
    expect(texts('.finding-row-amount')).toEqual(['1 cell(s)', '1 row(s)', '1 row(s)']);
    expect(get('.compare-decisions').textContent).toContain(
      'Rows with the same "id" were compared with each other.',
    );
  });

  it('shows the rows of one finding alone when it is pressed, and all again', async () => {
    const { element, get, press, finding, texts, status } = await setup();
    press('Removed');
    expect(finding('Removed').querySelector('[aria-pressed="true"]')).not.toBeNull();
    expect(get('.compare-focus').textContent).toContain('Showing only: Rows › Removed');
    expect(texts('.compare-row.changed, .compare-row.added')).toEqual([]);
    expect(get('.compare-row.at').classList.contains('removed')).toBe(true);
    expect(status()).toContain('Row 4 of Before N3 Cy');
    press('Removed');
    expect(element.querySelector('.compare-focus')).toBeNull();
    press('name');
    get('#compare-show-all').click();
    expect(element.querySelectorAll('.compare-row.changed, .compare-row.added')).toHaveLength(2);
  });

  it('leads to a value that only its file writes in another way', async () => {
    const { get, press, element } = await setup(LEFT, LEFT.replace('Bob', '"Bob"'));
    expect(get('.compare-verdict h2').textContent).toBe(
      'All values are the same. Only how the files are written differs.',
    );
    // No row differs by its values, so none is shown before it is asked for.
    expect(element.querySelector('.compare-row')).toBeNull();
    press('Values in quotation marks');
    expect(get('.compare-row.style').textContent).toContain('"Bob"');
  });

  it('leaves a column out from its entry, and compares it again', async () => {
    const { texts, get, press, finding } = await setup();
    press('name');
    get('#compare-skip-column').click();
    await vi.waitFor(() => expect(texts('.compare-group h3')).toEqual(['Rows', 'Not compared']));
    expect(get('.compare-verdict').textContent).toContain('Not compared: "name".');
    expect(finding('name').querySelector('.finding-row')).not.toBeNull();
    get('#compare-all-columns').click();
    await vi.waitFor(() => expect(texts('.compare-group h3')).toEqual(['Other values', 'Rows']));
  });

  it('shows or hides the values that only write the same another way', async () => {
    const { get, element } = await setup(LEFT, LEFT.replace('Ann', 'ANN').replace('Di', 'Ed'));
    const eye = (): HTMLElement => get('#compare-kind-style');
    expect([eye().getAttribute('aria-pressed'), eye().getAttribute('aria-label')]).toEqual([
      'true',
      'Hide: Writing only',
    ]);
    expect(element.querySelector('.compare-row.style')).not.toBeNull();
    eye().click();
    expect(eye().getAttribute('aria-pressed')).toBe('false');
    expect(element.querySelector('.compare-row.style')).toBeNull();
  });

  it('says what the order of the files was decided by, with a way to turn it round', async () => {
    const { get, element, comparison, texts } = await setup(LEFT, RIGHT, 'modified');
    expect(get('.compare-decisions').textContent).toContain(
      'Going by the time the files were last changed, "0.csv" was taken as Before.',
    );
    get('#compare-swap-order').click();
    await vi.waitFor(() => expect(texts('.compare-file-name')).toEqual(['1.csv', '0.csv']));
    expect(comparison.orderedBy).toBeNull();
    await vi.waitFor(() => expect(element.querySelector('.compare-decisions')).not.toBeNull());
    expect(element.querySelector('#compare-swap-order')).toBeNull();
  });

  it('offers headings where it took the tables as having none', async () => {
    const { get, element, texts } = await setup('1,5\n2,6\n3,7\n', '1,8\n2,6\n3,7\n4,9\n');
    expect(texts('.finding-row-name')).toContain('Column B');
    get('#compare-use-headings').click();
    await vi.waitFor(() => expect(element.querySelector('#compare-use-headings')).toBeNull());
    expect(texts('.finding-row-name')).toContain('5');
  });

  it('is handed on as a record, a text or a CSV file', async () => {
    const { get, commands, comparison } = await setup();
    const handed = vi.spyOn(commands.compare, 'makeRecord').mockResolvedValue();
    const copied = vi.spyOn(commands.compare, 'copyAsText').mockResolvedValue();
    const exported = vi.spyOn(commands.compare, 'exportCsv').mockResolvedValue();
    get('#compare-make-record').click();
    get('#compare-copy-text').click();
    get('#compare-export').click();
    expect(handed).toHaveBeenCalledWith(comparison, expect.objectContaining({ as: 'table', match: 'auto' }));
    for (const call of [copied, exported]) {
      expect(call).toHaveBeenCalledWith(comparison, expect.objectContaining({ as: 'table' }));
    }
  });

  it('is folded under its sentence until it is asked for', async () => {
    const { get } = await setup();
    const toggle = (): HTMLElement => get('#compare-findings-toggle');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    toggle().click();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(get('.compare-findings').classList.contains('open')).toBe(true);
    expect(document.getElementById(toggle().getAttribute('aria-controls')!)).not.toBeNull();
  });
});

describe('two files without a difference', () => {
  it('says so, and still shows the rows on request', async () => {
    const { element, get, texts } = await setup(LEFT, LEFT);
    expect(get('.compare-verdict').textContent).toBe(
      `${t('compare.verdict.identical')}${t('compare.findings.more')}`,
    );
    expect(texts('.finding')).toEqual([]);
    expect(element.querySelector('#compare-export')).toBeNull();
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
