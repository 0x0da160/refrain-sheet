// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A long list of choices gets a search field (`searchable-select.ts`): the
 * `<select>` keeps the value and fires `change`, and a button over it opens
 * the app's own list instead of the system's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale } from '../../src/app/i18n';
import { Dialogs } from '../../src/ui/dialogs';
import { formField } from '../../src/ui/dialogs/form-layout';
import { timeZoneDetails } from '../../src/ui/dialogs/timezone-choices';
import { shimDialogElement } from '../support/dialog-shim';

const locale = getLocale();

beforeEach(() => {
  setLocale('en');
  document.body.textContent = '';
  shimDialogElement();
});

afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

function selectOf(names: string[]): HTMLSelectElement {
  const select = document.createElement('select');
  select.append(...names.map((name) => new Option(name, name.toLowerCase())));
  return select;
}

const COLUMNS = Array.from({ length: 20 }, (_, i) => `Column ${i + 1}`);

/** A labelled field for `select` on the page, and its button once it has one. */
function field(select: HTMLSelectElement): HTMLButtonElement | null {
  document.body.append(formField('Column', select));
  return document.querySelector<HTMLButtonElement>('.searchable-select-button');
}

const rows = (): string[] =>
  [...document.querySelectorAll('.select-list-option')].map((row) => row.textContent!);

function search(text: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('.select-list-input')!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input;
}

const press = (target: Element, key: string): boolean =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

describe('a long list of choices', () => {
  it('is narrowed by what is typed, and Enter takes the first match', () => {
    const select = selectOf(COLUMNS);
    const changed = vi.fn();
    select.addEventListener('change', changed);
    const button = field(select)!;
    expect(button.getAttribute('aria-label')).toBe('Column: Column 1');
    button.click();
    expect(rows()).toHaveLength(20);
    const input = search('ｃｏｌｕｍｎ 2');
    expect(rows()).toEqual(['Column 2', 'Column 12', 'Column 20']);
    press(input, 'ArrowDown');
    press(input, 'Enter');
    expect(select.value).toBe('column 12');
    expect(changed).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-label')).toBe('Column: Column 12');
    expect(document.querySelector('.select-list')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('says so when nothing matches, and Escape closes it with no change', () => {
    const select = selectOf(COLUMNS);
    field(select)!.click();
    const input = search('zzz');
    expect(document.querySelector('.select-list-none')!.textContent).toBe('Nothing matches "zzz".');
    const outer = vi.fn();
    document.body.addEventListener('keydown', outer);
    press(input, 'Enter');
    press(input, 'Escape');
    document.body.removeEventListener('keydown', outer);
    expect(document.querySelector('.select-list')).toBeNull();
    expect(select.value).toBe('column 1');
    // The dialog around it does not hear Escape, so it stays open.
    expect(outer).not.toHaveBeenCalled();
  });

  it('starts searching with the letter typed on the closed list', () => {
    const button = field(selectOf(COLUMNS))!;
    press(button, '7');
    expect(document.querySelector<HTMLInputElement>('.select-list-input')!.value).toBe('7');
    expect(rows()).toEqual(['Column 7', 'Column 17']);
  });

  it('keeps the groups of the list, and takes a click', () => {
    const select = selectOf([]);
    for (const name of ['File', 'Edit']) {
      const group = document.createElement('optgroup');
      group.label = name;
      group.append(...COLUMNS.slice(0, 8).map((text) => new Option(`${name} ${text}`, `${name}-${text}`)));
      select.append(group);
    }
    field(select)!.click();
    search('column 8');
    expect([...document.querySelectorAll('.select-list-heading')].map((h) => h.textContent)).toEqual([
      'File',
      'Edit',
    ]);
    document.querySelectorAll<HTMLElement>('.select-list-option')[1].click();
    expect(select.value).toBe('Edit-Column 8');
  });

  it('replaces the plain list when the choices are filled in later, and only a long one', async () => {
    const select = selectOf(COLUMNS.slice(0, 5));
    expect(field(select)).toBeNull();
    select.append(...COLUMNS.slice(5).map((name) => new Option(name, name)));
    await Promise.resolve();
    expect(document.querySelector('.searchable-select-button')).not.toBeNull();
  });

  it('follows the select when it is turned off or its focus is asked for', async () => {
    const select = selectOf(COLUMNS);
    const button = field(select)!;
    select.focus();
    expect(document.activeElement).toBe(button);
    select.disabled = true;
    await Promise.resolve();
    expect(button.disabled).toBe(true);
  });
});

describe('the time zone list', () => {
  it('finds a zone by its offset, its name, and the city in the reader’s language', async () => {
    const chosen = new Dialogs().chooseTimezone('UTC', null);
    document.querySelector<HTMLButtonElement>('.searchable-select-button')!.click();
    for (const query of ['tokyo', 'Japan', 'osaka']) {
      search(query);
      expect(rows().map((row) => row.slice(0, 10))).toEqual(['Asia/Tokyo']);
    }
    search('+9');
    expect(rows().some((row) => row.startsWith('Asia/Tokyo'))).toBe(true);
    expect(rows().some((row) => row.includes('-09:00'))).toBe(false);
    press(search('new york'), 'Enter');
    document.querySelector<HTMLButtonElement>('dialog button.primary')!.click();
    await expect(chosen).resolves.toBe('America/New_York');
  });

  it('gives the offset and the name beside each zone', () => {
    expect(timeZoneDetails('Asia/Tokyo').note).toBe('UTC+09:00 Japan Standard Time');
    expect(timeZoneDetails('UTC').note).toContain('UTC+00:00');
    setLocale('ja');
    expect(timeZoneDetails('Asia/Tokyo')).toEqual({
      note: 'UTC+09:00 日本標準時',
      words: expect.stringContaining('東京') as string,
    });
  });
});
