// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The toolbar over text selected in the cell editor: its ready-made and recent text colors. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberColor, setSwatchPalette } from '../../src/app/prefs/color';
import { setLocale } from '../../src/app/i18n';
import { RichTextToolbar } from '../../src/ui/rich-text-toolbar';
import { swatchColor } from '../../src/ui/swatch-palettes';

const anchor = { left: 0, top: 100, bottom: 120 };
const state = { on: [], fontFamily: null, fontSize: null };

describe('rich text toolbar', () => {
  beforeEach(() => {
    setLocale('en');
    localStorage.clear();
  });
  afterEach(() => document.body.replaceChildren());

  it('offers text colors from the palette chosen in the color picker, and recent ones', () => {
    const onAction = vi.fn();
    const toolbar = new RichTextToolbar(onAction, () => {});
    const pick = (name: string): void => {
      toolbar.show(anchor, state);
      document.querySelector<HTMLButtonElement>(`button[aria-label="Text Color: ${name}"]`)!.click();
    };
    pick('Red');
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'color', color: swatchColor('standard', 'red', 6) });
    setSwatchPalette('vivid');
    pick('Red');
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'color', color: swatchColor('vivid', 'red', 6) });
    rememberColor('#123456');
    pick('#123456');
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'color', color: '#123456' });
  });

  it('has a button for every look, pressed where the selected text has it', () => {
    const onAction = vi.fn();
    const toolbar = new RichTextToolbar(onAction, () => {});
    toolbar.show(anchor, { ...state, on: ['strike', 'super'] });
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')];
    expect(buttons.map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')])).toEqual([
      ['Bold', 'false'],
      ['Italic', 'false'],
      ['Underline', 'false'],
      ['Strikethrough', 'true'],
      ['Superscript', 'true'],
      ['Subscript', 'false'],
    ]);
    buttons[5]!.click();
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'toggle', key: 'sub' });
  });
});
