// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../../src/app/i18n';

/** A device that has only `installed`: any other name measures as the generic font behind it. */
function deviceWith(installed: string[]): void {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText(this: { font: string }) {
      const names = this.font.replace('64px ', '').split(', ');
      const shown = names.find((name) => installed.includes(name.replaceAll('"', '')));
      return { width: (shown ?? names[names.length - 1]).length };
    },
  } as unknown as null);
}

beforeEach(async () => {
  vi.resetModules();
  // The modules a test imports now are new ones, with no texts yet.
  await (await import('../../src/app/i18n')).loadCatalogs();
  setLocale('en');
});

afterEach(() => vi.restoreAllMocks());

describe('the spreadsheet fonts a device offers', () => {
  it('lists the fonts the device has, by group, with its own fonts in each', async () => {
    deviceWith(['Hiragino Sans']);
    const { offeredSheetFonts } = await import('../../src/ui/device-fonts');
    expect(offeredSheetFonts([])).toEqual([
      { labelKey: 'font.group.monospace', fonts: ['mono'] },
      { labelKey: 'font.group.proportional', fonts: ['hiragino', 'system'] },
    ]);
  });

  it('keeps the font in use, saying that another one shows in its place', async () => {
    deviceWith(['Hiragino Sans']);
    const { offeredSheetFonts, sheetFontName } = await import('../../src/ui/device-fonts');
    expect(offeredSheetFonts(['biz-ud', undefined])[0].fonts).toEqual(['biz-ud', 'mono']);
    expect(sheetFontName('biz-ud')).toBe('BIZ UD Gothic (shown in another font)');
    expect(sheetFontName('hiragino')).toBe('Hiragino Sans');
  });

  it('knows a font by any of its names', async () => {
    deviceWith(['ＭＳ ゴシック']);
    const { deviceHasSheetFont } = await import('../../src/ui/device-fonts');
    expect(deviceHasSheetFont('ms')).toBe(true);
    expect(deviceHasSheetFont('ms-p')).toBe(false);
  });

  it('offers every font where text cannot be measured', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { offeredSheetFonts } = await import('../../src/ui/device-fonts');
    const fonts = offeredSheetFonts([]).flatMap((group) => group.fonts);
    expect(fonts).toHaveLength(11);
  });
});
