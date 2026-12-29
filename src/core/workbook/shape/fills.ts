// SPDX-License-Identifier: MIT
/**
 * The patterns that shapes and the marks of charts are filled with, each two
 * colors in a tile of 8 by 8 pixels. The names are those of the spreadsheet
 * format's drawings, which has other ones than for cells
 * (`src/core/workbook/cell/fill.ts`).
 */
import { type FillGradient, gradientValid } from '../cell/fill';
import { normalizeHexColor } from '../cell/style';

/** The rows of each tile from the top down, two hexadecimal digits for the pixels of one. */
const TILES = {
  pct5: '8000000008000000',
  pct10: '8000080080000800',
  pct20: '8800220088002200',
  pct25: '8822882288228822',
  pct30: 'aa44aa11aa44aa11',
  pct40: 'aa55aa51aa55aa15',
  pct50: 'aa55aa55aa55aa55',
  pct60: 'ee55bb55ee55bb55',
  pct70: '77dd77dd77dd77dd',
  pct75: '77ffddff77ffddff',
  pct80: 'ffeffffeffeffffe',
  pct90: 'ffffffeffffffffe',
  horz: 'ff00000000000000',
  vert: '8080808080808080',
  ltHorz: 'ff000000ff000000',
  ltVert: '8888888888888888',
  dkHorz: 'ffff0000ffff0000',
  dkVert: 'cccccccccccccccc',
  narHorz: 'ff00ff00ff00ff00',
  narVert: 'aaaaaaaaaaaaaaaa',
  dashHorz: 'f00000000f000000',
  dashVert: '8080808008080808',
  cross: 'ff80808080808080',
  dnDiag: '8040201008040201',
  upDiag: '0102040810204080',
  ltDnDiag: '8844221188442211',
  ltUpDiag: '1122448811224488',
  dkDnDiag: 'cc663399cc663399',
  dkUpDiag: '3366cc993366cc99',
  wdDnDiag: 'c1e070381c0e0783',
  wdUpDiag: '83070e1c3870e0c1',
  dashDnDiag: '0000884422110000',
  dashUpDiag: '0000112244880000',
  diagCross: '8142241818244281',
  smCheck: '9966669999666699',
  lgCheck: 'f0f0f0f00f0f0f0f',
  smGrid: 'ff888888ff888888',
  lgGrid: 'ff80808080808080',
  dotGrid: 'aa00800080008000',
  smConfetti: '8008400210012004',
  lgConfetti: 'c0cc0c30330360c6',
  horzBrick: 'ff808080ff080808',
  diagBrick: '0102040818244281',
  solidDmnd: '10387cfe7c381000',
  openDmnd: '8244281028448201',
  dotDmnd: '8000220008002200',
  plaid: 'aa55aa55f0f0f0f0',
  sphere: '77898f8f7798f8f8',
  weave: '8854224588142251',
  divot: '0010081000800180',
  shingle: '038448300c020101',
  wave: '001825c0001825c0',
  trellis: 'ff66ff99ff66ff99',
  zigZag: '8142241881422418',
} as const satisfies Readonly<Record<string, string>>;

export type DrawnPattern = keyof typeof TILES;

/** The side of every tile, in pixels. */
export const DRAWN_TILE = 8;

export const isDrawnPattern = (name: unknown): name is DrawnPattern =>
  typeof name === 'string' && Object.prototype.hasOwnProperty.call(TILES, name);

/** The runs of pixels in the tile of `pattern` that have the color of the pattern. */
export const drawnPieces = (pattern: DrawnPattern): Array<{ x: number; y: number; width: number }> =>
  Array.from({ length: DRAWN_TILE }, (_, y) => {
    const row = parseInt(TILES[pattern].slice(y * 2, y * 2 + 2), 16)
      .toString(2)
      .padStart(DRAWN_TILE, '0');
    return [...row.matchAll(/1+/g)].map((run) => ({ x: run.index, y, width: run[0].length }));
  }).flat();

/** A pattern in the color that a thing has otherwise, on the color `back`. */
export interface PatternFill {
  pattern: DrawnPattern;
  /** `#rrggbb`. */
  back: string;
}

/** A fill of more than one color. The thing keeps one color beside it, for readers that do not know this. */
export type DrawnFill = PatternFill | FillGradient;

export const isPatternFill = (fill: DrawnFill): fill is PatternFill => 'pattern' in fill;

export const patternValid = ({ pattern, back }: PatternFill): boolean =>
  isDrawnPattern(pattern) && typeof back === 'string' && normalizeHexColor(back) === back;

export const drawnFillValid = (fill: DrawnFill): boolean =>
  typeof fill === 'object' &&
  fill !== null &&
  (isPatternFill(fill) ? patternValid(fill) : gradientValid(fill));
