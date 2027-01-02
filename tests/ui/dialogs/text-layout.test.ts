// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Format > Alignment & Merging > Text Wrapping & Direction…: what it offers, and what it says was changed. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TextLayoutChoice } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { chooseTextLayout } from '../../../src/ui/dialogs/text-layout';

const PLAIN: TextLayoutChoice = { long: 'sheet', indent: 0, rotation: null, spread: null };

function open(current: Partial<TextLayoutChoice> = {}, hasEllipsis = true) {
  const result = chooseTextLayout({ ...PLAIN, ...current }, hasEllipsis);
  const popover = document.querySelector<HTMLElement>('.text-layout-popover')!;
  const field = (name: string): HTMLInputElement | HTMLSelectElement =>
    popover.querySelector(`#text-layout-${name}`)!;
  return {
    field,
    angleShown: () => !field('angle').closest<HTMLElement>('[hidden]'),
    apply: (values: Record<string, string>) => {
      for (const [name, value] of Object.entries(values)) {
        field(name).value = value;
        field(name).dispatchEvent(new Event('change'));
      }
      [...popover.querySelectorAll('button')]
        .find((button) => button.textContent === t('dialog.textLayout.apply'))!
        .click();
      return result;
    },
  };
}

beforeEach(() => setLocale('en'));
afterEach(() => document.body.replaceChildren());

describe('the text layout popover', () => {
  it('starts from the look of the cell', () => {
    const { field, angleShown } = open({ long: 'wrap', indent: 2, rotation: 'stacked', spread: 'justify' });
    expect(['long', 'indent', 'turn', 'spread'].map((name) => field(name).value)).toEqual([
      'wrap',
      '2',
      'stacked',
      'justify',
    ]);
    expect(angleShown()).toBe(false);
  });

  it('says only what was changed', async () => {
    expect(await open({ long: 'wrap', indent: 2 }).apply({ turn: 'up90' })).toEqual({ rotation: 90 });
    document.body.replaceChildren();
    expect(await open({ rotation: 45, spread: 'fill' }).apply({ turn: 'none', spread: '' })).toEqual({
      rotation: null,
      spread: null,
    });
    document.body.replaceChildren();
    expect(await open().apply({})).toEqual({});
  });

  it('asks for the degrees of any other turn, and keeps them in range', async () => {
    const typed = open({ rotation: 30 });
    expect(typed.field('turn').value).toBe('typed');
    expect(typed.field('angle').value).toBe('30');
    expect(typed.angleShown()).toBe(true);
    expect(await typed.apply({ angle: '-120', indent: '9999' })).toEqual({ rotation: -90, indent: 250 });
    document.body.replaceChildren();
    // No turn at all is no rotation.
    expect(await open({ rotation: 30 }).apply({ angle: '0' })).toEqual({ rotation: null });
  });
});
