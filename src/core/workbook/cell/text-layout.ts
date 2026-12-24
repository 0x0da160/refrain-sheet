// SPDX-License-Identifier: MIT
/** How the text of a cell is laid out in it, beyond which side it is at. */

/**
 * How text takes up the width of its cell, instead of standing at a side:
 * - `across`: in the middle of its cell and the blank ones after it that say
 *   the same.
 * - `fill`: repeated as often as it fits.
 * - `justify`: wrapped, each line but the last stretched to both sides.
 * - `distributed`: wrapped, every line stretched to both sides.
 */
export type TextSpread = 'across' | 'fill' | 'justify' | 'distributed';
export const TEXT_SPREADS: readonly TextSpread[] = ['across', 'fill', 'justify', 'distributed'];
/** The side nearest to each, which a cell has beside it for a reader that predates it. */
export const SPREAD_SIDE: Readonly<Record<TextSpread, 'left' | 'center'>> = {
  across: 'center',
  fill: 'left',
  justify: 'left',
  distributed: 'center',
};

/** Text raised or lowered, and smaller; `baseline` is a plain part of such a text. */
export type TextScript = 'super' | 'sub' | 'baseline';
export const TEXT_SCRIPTS: readonly TextScript[] = ['super', 'sub', 'baseline'];
/** The size of raised and lowered text, of that of the text around it. */
export const SCRIPT_SIZE = 0.67;

export const isMovedText = (script: TextScript | undefined): script is 'super' | 'sub' =>
  script === 'super' || script === 'sub';

/**
 * The turn of a cell's text: degrees counterclockwise, or `stacked` with
 * its letters upright under each other.
 */
export type TextRotation = number | 'stacked';
export const MAX_ROTATION = 90;

export const isTextRotation = (value: unknown): value is TextRotation =>
  value === 'stacked' ||
  (typeof value === 'number' && Number.isInteger(value) && value !== 0 && Math.abs(value) <= MAX_ROTATION);

/** The most steps text can stand away from its side. */
export const MAX_INDENT = 250;

export const isIndent = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_INDENT;
