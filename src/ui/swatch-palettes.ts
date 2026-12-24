// SPDX-License-Identifier: MIT
/**
 * The two palettes the color picker offers (design system D-13, D-71): nine
 * hues in seven steps, light to dark, plus white and black. `standard` is
 * muted, with steps that weigh the same in every hue; `vivid` is as bright
 * and as saturated as a screen can show each hue. Colors put into a document
 * are data, drawn the same in every theme.
 *
 * The design system's `--swatch-*` and `--swatch-vivid-*` tokens are where
 * the values are made; they are kept here too because the picker must draw
 * before, and without, a stylesheet. tests/ui/document-colors.test.ts keeps
 * the two equal.
 */
import type { SwatchPaletteId } from '../app/prefs/color';

/** The hues of every palette, in the order they are shown. */
export const SWATCH_HUES = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'violet',
  'pink',
] as const;

export type SwatchHue = (typeof SWATCH_HUES)[number];

/** How many steps each hue has. */
export const SWATCH_STEPS = 7;

/** Each palette, hue by hue in {@link SWATCH_HUES} order, then white and black. */
export const SWATCH_COLORS: Readonly<Record<SwatchPaletteId, readonly string[]>> = {
  standard: [
    // gray
    '#eef4fc',
    '#dbe0e8',
    '#b9bec6',
    '#979ca3',
    '#767b82',
    '#54585f',
    '#31363c',
    // red
    '#ffefed',
    '#ffd4ce',
    '#f8a59b',
    '#e0796f',
    '#c35047',
    '#93332d',
    '#5b1f1a',
    // orange
    '#fff0e7',
    '#ffd6bc',
    '#f0ad7f',
    '#d88445',
    '#b95e00',
    '#874300',
    '#542700',
    // yellow
    '#faf4dd',
    '#ece0b3',
    '#d2bd70',
    '#b59a26',
    '#917900',
    '#695700',
    '#403400',
    // green
    '#e6fae9',
    '#c4eccb',
    '#8ed09c',
    '#59b26f',
    '#1b9247',
    '#006b2e',
    '#01421a',
    // teal
    '#ddfafa',
    '#b1edec',
    '#65d2d2',
    '#00b2b2',
    '#008c8c',
    '#006566',
    '#003e3e',
    // blue
    '#ebf5ff',
    '#cae2ff',
    '#8ec2fd',
    '#5b9fe9',
    '#287ccf',
    '#0e599d',
    '#083662',
    // violet
    '#f5f1ff',
    '#e5d8ff',
    '#c7aff5',
    '#a888e0',
    '#8962c5',
    '#644395',
    '#3d285c',
    // pink
    '#ffeef5',
    '#ffd1e5',
    '#efa3c7',
    '#d678a7',
    '#b94f87',
    '#8a3362',
    '#561e3c',
    // white, black
    '#ffffff',
    '#000000',
  ],
  vivid: [
    // gray
    '#f7f7f7',
    '#e3e3e3',
    '#c7c7c7',
    '#a3a3a3',
    '#747474',
    '#484848',
    '#1f1f1f',
    // red
    '#ffdfdf',
    '#ffb9ba',
    '#ff7d80',
    '#ff1a25',
    '#df0913',
    '#ad0009',
    '#6f0003',
    // orange
    '#ffebd5',
    '#ffd29e',
    '#ffb160',
    '#ff881a',
    '#db640e',
    '#a14206',
    '#662703',
    // yellow
    '#fefdd3',
    '#fef997',
    '#ffef62',
    '#fed917',
    '#eeae00',
    '#9b6400',
    '#643900',
    // green
    '#daffe0',
    '#a9fcba',
    '#65f289',
    '#23d756',
    '#00a936',
    '#007523',
    '#004818',
    // teal
    '#d3fdff',
    '#9bf9fc',
    '#4eeef0',
    '#00d2da',
    '#00a1b5',
    '#006f83',
    '#004552',
    // blue
    '#d9efff',
    '#a8dcff',
    '#54c0ff',
    '#0097f8',
    '#006ae5',
    '#003fd0',
    '#001e94',
    // violet
    '#eee1ff',
    '#dcbfff',
    '#c28dff',
    '#a54dff',
    '#8700f6',
    '#6100bf',
    '#3b0083',
    // pink
    '#ffe2f1',
    '#ffbee1',
    '#ff83cb',
    '#fe29ab',
    '#d40a7c',
    '#a10054',
    '#6a0035',
    // white, black
    '#ffffff',
    '#000000',
  ],
};

/** The color of `hue` at `step` (1 the lightest, 7 the darkest) in a palette. */
export function swatchColor(palette: SwatchPaletteId, hue: SwatchHue, step: number): string {
  return SWATCH_COLORS[palette][SWATCH_HUES.indexOf(hue) * SWATCH_STEPS + step - 1]!;
}
