// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The Markdown sheet's small list popovers (`src/ui/markdown/popovers.ts`): what they offer, mark and return. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import {
  chooseMarkdownCopy,
  chooseMarkdownLineSpacing,
  chooseMarkdownTableEdit,
  chooseMarkdownTableView,
  chooseMarkdownTextWidth,
} from '../../../src/ui/markdown/popovers';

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

/** The items of an open list, as a person reads them: its group headings between the choices. */
function shownIn(popover: string): string[] {
  return [...document.querySelectorAll<HTMLElement>(`.${popover} :is(.menu-heading, .item)`)].map(
    (item) => `${item.classList.contains('item') ? '' : '# '}${item.textContent}`,
  );
}

const itemNamed = (name: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>('.anchored-popover .item')].find(
    (item) => item.textContent === name,
  )!;

describe('Text Width…', () => {
  it('offers named widths, and going back to the standard one only from another', async () => {
    const chosen = chooseMarkdownTextWidth('standard');
    await Promise.resolve();
    expect(shownIn('markdown-width-popover')).toEqual([
      'Narrow',
      'Standard',
      'Wide',
      'Full Width',
      'Reset to Standard',
    ]);
    expect(document.activeElement).toBe(itemNamed('Standard'));
    expect(itemNamed('Reset to Standard').disabled).toBe(true);
    expect(itemNamed('Reset to Standard').dataset.tooltip).toBe('The text is at the standard width now.');
    itemNamed('Full Width').click();
    expect(await chosen).toBe('full');
  });

  it('shows a width set by dragging as the current one', async () => {
    const chosen = chooseMarkdownTextWidth(52.5);
    await Promise.resolve();
    const own = itemNamed('Set by Dragging (52.5 characters)');
    expect(own.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(own);
    itemNamed('Reset to Standard').click();
    expect(await chosen).toBe('standard');
  });
});

describe('Table View…', () => {
  it('offers fitting or scrolling wide tables, and enlarging the picked one', async () => {
    const chosen = chooseMarkdownTableView('scroll', true);
    await Promise.resolve();
    expect(shownIn('markdown-table-view-popover')).toEqual([
      '# Wide Tables',
      'Fit to the Text Width',
      'Widen and Scroll Sideways',
      '# This Table',
      'Enlarge in a Window',
    ]);
    expect(document.activeElement).toBe(itemNamed('Widen and Scroll Sideways'));
    itemNamed('Enlarge in a Window').click();
    expect(await chosen).toBe('enlarge');
  });

  it('says to click in a table first when none is picked', async () => {
    const chosen = chooseMarkdownTableView('fit', false);
    await Promise.resolve();
    expect(itemNamed('Enlarge in a Window').disabled).toBe(true);
    expect(itemNamed('Enlarge in a Window').dataset.tooltip).toBe('Click in a cell of a table first.');
    itemNamed('Fit to the Text Width').click();
    expect(await chosen).toBe('fit');
  });
});

describe('Copy Table or Document As…', () => {
  it('offers the picked table first, then the whole document, in three forms each', async () => {
    const chosen = chooseMarkdownCopy('table');
    await Promise.resolve();
    expect(shownIn('markdown-copy-popover')).toEqual([
      '# This Table',
      'Table (for Spreadsheets)',
      'Markdown',
      'Backlog Notation',
      '# Whole Document',
      'Formatted (for Documents and Email)',
      'Markdown',
      'Backlog Notation',
    ]);
    // Up and Down go through both groups.
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    (document.activeElement as HTMLElement).click();
    expect(await chosen).toEqual({ scope: 'document', format: 'backlog' });
  });

  it('offers only the document when nothing is picked', async () => {
    const chosen = chooseMarkdownCopy(null);
    await Promise.resolve();
    expect(shownIn('markdown-copy-popover')[0]).toBe('# Whole Document');
    expect(shownIn('markdown-copy-popover')).toHaveLength(4);
    itemNamed('Markdown').click();
    expect(await chosen).toEqual({ scope: 'document', format: 'markdown' });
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
