// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The Markdown sheet's small list popovers (`src/ui/markdown/popovers.ts`): what they offer, mark and return. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import { chooseMarkdownLineSpacing } from '../../../src/ui/markdown/popovers';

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
