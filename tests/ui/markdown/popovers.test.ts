// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The Markdown sheet's small list popovers (`src/ui/markdown/popovers.ts`): what they offer, mark and return. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import { chooseMarkdownLineSpacing, chooseMarkdownTableEdit } from '../../../src/ui/markdown/popovers';

beforeEach(() => setLocale('en'));

afterEach(() => {
  document.body.textContent = '';
});

function options(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.markdown-spacing-popover [role="menuitemradio"]')];
}

describe('Line Spacing…', () => {
  it('offers narrow, standard and wide, with the keyboard on the one in use', async () => {
    const chosen = chooseMarkdownLineSpacing('standard');
    await Promise.resolve();
    expect(options().map((option) => option.textContent)).toEqual(['Narrow', 'Standard', 'Wide']);
    expect(options().map((option) => option.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(document.activeElement).toBe(options()[1]);

    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(options()[2]);
    options()[2].click();
    expect(await chosen).toBe('wide');
    expect(options()).toEqual([]);
  });

  it('returns nothing when closed with Escape', async () => {
    const chosen = chooseMarkdownLineSpacing('wide');
    await Promise.resolve();
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await chosen).toBeNull();
  });
});

describe('Table Rows & Columns…', () => {
  const items = (): HTMLButtonElement[] => [
    ...document.querySelectorAll<HTMLButtonElement>('.markdown-table-popover [role="menuitem"]'),
  ];

  it('offers what can be done beside the caret’s cell, by the names it has on a sheet of cells', async () => {
    const chosen = chooseMarkdownTableEdit({ row: 0, column: 0, rows: 1, columns: 2 });
    await Promise.resolve();
    expect(items().map((item) => item.querySelector('.label')!.textContent)).toEqual([
      'Insert Rows Above',
      'Insert Rows Below',
      'Delete Rows',
      'Insert Columns Left',
      'Insert Columns Right',
      'Delete Columns',
    ]);
    expect(items().map((item) => item.disabled)).toEqual([false, false, true, false, false, false]);
    // The arrows go past what cannot be done.
    expect(document.activeElement).toBe(items()[0]);
    for (const step of [1, 3]) {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
      expect(document.activeElement).toBe(items()[step]);
    }
    items()[5].click();
    expect(await chosen).toBe('deleteColumn');
  });
});
