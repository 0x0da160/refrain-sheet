// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// The document-colour constants in src/ui/swatch-palettes.ts and
// src/ui/document-colors.ts must match the design system they come from
// (design-system/app/css/app-tokens.css), and the swatch <datalist> must
// offer the palette chosen in the color picker.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setSwatchPalette, SWATCH_PALETTES } from '../../src/app/prefs/color';
import { RsfDocument } from '../../src/core/rsf/document';
import {
  CF_DEFAULT_BACKGROUND,
  CF_DEFAULT_BAR_COLOR,
  CF_DEFAULT_NEGATIVE_BAR_COLOR,
  CF_DEFAULT_SCALE_MAX_COLOR,
  CF_DEFAULT_SCALE_MID_COLOR,
  CF_DEFAULT_SCALE_MIN_COLOR,
  CF_DEFAULT_TEXT,
  documentColorsOf,
  ensureSwatchList,
  SWATCH_LIST_ID,
} from '../../src/ui/document-colors';
import { SWATCH_COLORS, SWATCH_HUES, swatchColor } from '../../src/ui/swatch-palettes';

const appTokens = readFileSync(join(__dirname, '../../design-system/app/css/app-tokens.css'), 'utf8');

const brand = readFileSync(join(__dirname, '../../design-system/brand/css/refrain-brand.css'), 'utf8');

function token(name: string, source = appTokens): string | undefined {
  const m = new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(source);
  return m?.[1].toLowerCase();
}

describe('document colours (design system D-13)', () => {
  it.each(SWATCH_PALETTES)('has the design system values in the %s palette, each exactly once', (id) => {
    const prefix = id === 'standard' ? '--swatch' : `--swatch-${id}`;
    const names = SWATCH_HUES.flatMap((hue) =>
      [1, 2, 3, 4, 5, 6, 7].map((step) => `${prefix}-${hue}-${step}`),
    );
    expect(SWATCH_COLORS[id]).toEqual(
      [...names, '--swatch-white', '--swatch-black'].map((name) => token(name)),
    );
    expect(new Set(SWATCH_COLORS[id]).size).toBe(65);
    expect(swatchColor(id, 'red', 4)).toBe(token(`${prefix}-red-4`));
  });

  it('uses the design system conditional-format defaults', () => {
    expect(CF_DEFAULT_BACKGROUND).toBe(token('--cf-highlight-bg'));
    expect(CF_DEFAULT_TEXT).toBe(token('--cf-highlight-text'));
    expect(CF_DEFAULT_SCALE_MIN_COLOR).toBe(token('--cf-scale-min'));
    expect(CF_DEFAULT_SCALE_MID_COLOR).toBe(token('--amber-100', brand));
    expect(CF_DEFAULT_SCALE_MAX_COLOR).toBe(token('--cf-scale-max'));
    expect(CF_DEFAULT_BAR_COLOR).toBe(token('--blue-300', brand));
    expect(CF_DEFAULT_NEGATIVE_BAR_COLOR).toBe(token('--red-300', brand));
  });

  it('offers the chosen palette in one shared datalist', () => {
    const offered = (): string[] => {
      expect(ensureSwatchList()).toBe(SWATCH_LIST_ID);
      const lists = document.querySelectorAll(`datalist#${SWATCH_LIST_ID}`);
      expect(lists).toHaveLength(1);
      return [...lists[0].querySelectorAll('option')].map((o) => o.value);
    };
    expect(offered()).toEqual(SWATCH_COLORS.standard);
    setSwatchPalette('vivid');
    expect(offered()).toEqual(SWATCH_COLORS.vivid);
    setSwatchPalette('standard');
  });

  it('lists the colors a workbook uses, most used first', () => {
    const book = RsfDocument.empty('book.rsf', 4, 4, 'Sheet1');
    book.setCellStyleOn(undefined, 0, 0, { textColor: '#AA0000', borderTop: '#00aa00' });
    book.setCellStyleOn(undefined, 1, 0, { backgroundColor: '#00aa00', textColor: '#aa0000' });
    book.setCellStyleOn(undefined, 2, 0, { borderLeft: '#00aa00' });
    book.sheets[0].tabColor = '#0000aa';
    expect(documentColorsOf(book)).toEqual(['#00aa00', '#aa0000', '#0000aa']);
    book.sheets[0].tabColor = undefined;
    book.setCellStyleOn(undefined, 0, 0, {
      backgroundColor: '#000001',
      fillPattern: 'gray125',
      patternColor: '#000002',
      borderDiagonal: '#000003',
      diagonal: 'up',
    });
    book.setCellStyleOn(undefined, 1, 0, {
      fillGradient: {
        angle: 0,
        stops: [
          { at: 0, color: '#000004' },
          { at: 1, color: '#000005' },
        ],
      },
    });
    book.setCellStyleOn(undefined, 2, 0, {});
    expect(documentColorsOf(book)).toEqual(['#000001', '#000002', '#000003', '#000004', '#000005']);
    book.setCellStyleOn(undefined, 0, 0, null);
    book.setCellStyleOn(undefined, 1, 0, null);
    const box = { top: 0, left: 0, bottom: 1, right: 0 };
    const cells = { top: 0, left: 1, bottom: 0, right: 1, source: '=A1:A4' };
    const marks = { high: '#000007', low: undefined };
    book.setSparklinesOn(undefined, [{ ...cells, kind: 'line', color: '#000006', marks, axis: '#000008' }]);
    expect(documentColorsOf(book)).toEqual(['#000006', '#000008', '#000007']);
    book.setSparklinesOn(undefined, []);
    book.setConditionalFormatsOn(undefined, [
      {
        ...box,
        rule: { kind: 'repeat', which: 'unique', style: { textColor: '#00000a', borderTop: '#00000b' } },
      },
      {
        ...box,
        rule: {
          kind: 'colorScale',
          stops: [
            { type: 'min', color: '#00000c' },
            { type: 'max', color: '#00000a' },
          ],
        },
      },
      { ...box, rule: { kind: 'dataBar', min: { type: 'min' }, max: { type: 'max' }, color: '#00000d' } },
    ]);
    expect(documentColorsOf(book)).toEqual(['#00000a', '#00000b', '#00000c', '#00000d']);
  });
});
