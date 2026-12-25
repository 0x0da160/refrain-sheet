// SPDX-License-Identifier: MIT
/**
 * Fills that are more than one color: a pattern of a second color over the
 * background, or a gradient. A cell keeps its `backgroundColor` beside
 * either, as the nearest single color, so a reader that predates them shows
 * that.
 */

/**
 * Each pattern as a tile of pixels, `#` in the pattern's color. The names
 * are those of the spreadsheet format, in the order its applications list
 * them.
 */
const TILES = {
  darkGray: ['###.', '#.##'],
  mediumGray: ['#.', '.#'],
  lightGray: ['#...', '..#.'],
  gray125: ['#...', '....', '..#.', '....'],
  gray0625: ['#.......', '........', '....#...', '........'],
  darkHorizontal: ['#', '#', '.', '.'],
  darkVertical: ['##..'],
  darkDown: ['##..', '.##.', '..##', '#..#'],
  darkUp: ['..##', '.##.', '##..', '#..#'],
  darkGrid: ['##..', '##..', '..##', '..##'],
  darkTrellis: ['####', '.##.', '####', '#..#'],
  lightHorizontal: ['#', '.', '.', '.'],
  lightVertical: ['#...'],
  lightDown: ['#...', '.#..', '..#.', '...#'],
  lightUp: ['...#', '..#.', '.#..', '#...'],
  lightGrid: ['####', '#...', '#...', '#...'],
  lightTrellis: ['#...', '.#.#', '..#.', '.#.#'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type FillPattern = keyof typeof TILES;
export const FILL_PATTERNS = Object.keys(TILES) as readonly FillPattern[];

export const isFillPattern = (name: string): name is FillPattern =>
  (FILL_PATTERNS as readonly string[]).includes(name);

/** A piece of a pattern's tile, in pixels. */
export interface TilePiece {
  x: number;
  y: number;
  width: number;
}

/** The tile a pattern repeats: its size, and the pieces of it in the pattern's color. */
export function patternTile(pattern: FillPattern): { width: number; height: number; pieces: TilePiece[] } {
  const rows: readonly string[] = TILES[pattern];
  const pieces = rows.flatMap((row, y) =>
    [...row.matchAll(/#+/g)].map((run) => ({ x: run.index, y, width: run[0].length })),
  );
  return { width: rows[0].length, height: rows.length, pieces };
}

/** One color of a gradient, `at` its start (0) to its end (1). */
export interface GradientStop {
  at: number;
  /** `#rrggbb`. */
  color: string;
}

export interface FillGradient {
  /** The direction of a gradient in one line, in degrees clockwise from left to right; absent for one from `center`. */
  angle?: number;
  /** Where a gradient outward begins: how far from the left and the top, each 0 to 1. */
  center?: { x: number; y: number };
  stops: GradientStop[];
}

/** The most colors a gradient may have. */
export const MAX_GRADIENT_STOPS = 32;

/** Whether `gradient` is one that can be drawn, for one out of a file. */
export function gradientValid({ angle, center, stops }: FillGradient): boolean {
  const isShare = (value: unknown): boolean => typeof value === 'number' && value >= 0 && value <= 1;
  return (
    Array.isArray(stops) &&
    stops.length >= 2 &&
    stops.length <= MAX_GRADIENT_STOPS &&
    stops.every(({ at, color }) => isShare(at) && /^#[0-9a-f]{6}$/.test(color)) &&
    (center === undefined ? Number.isFinite(angle) : isShare(center.x) && isShare(center.y))
  );
}

export const gradientsEqual = (a: FillGradient | undefined, b: FillGradient | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));

/**
 * What the gridline between a filled cell and the one beside it (to its
 * right, or below it) is drawn in: nothing over the cell's own fill, the fill
 * of the other one next to a cell without, and as usual (null) without either.
 */
export const gridlineOver = (own: string | null, beside: string | null | undefined): string | null =>
  own ? 'transparent' : (beside ?? null);
