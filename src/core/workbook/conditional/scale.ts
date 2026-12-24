// SPDX-License-Identifier: MIT
/**
 * What the rules that show numbers by their size make of one number: a
 * background between two colors, a bar, or an icon. The limits of a rule are
 * numbers here, worked out in `./engine.ts`.
 */
import { ICON_SETS } from './icons';
import type { ColorScaleRule, DataBarRule, IconChoice, IconSetRule } from './rule';

const channels = (hex: string): number[] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
};

/** The color `t` (0 to 1) of the way from one `#rrggbb` color to another. */
export function colorBetween(from: string, to: string, t: number): string {
  const part = Math.max(0, Math.min(1, t));
  const end = channels(to);
  const mixed = channels(from).map((c, i) => Math.round(c + (end[i] - c) * part));
  return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** The color of `value` on a scale whose stops are at `at`. */
export function scaleColor({ stops }: ColorScaleRule, at: readonly number[], value: number): string {
  const last = stops.length - 1;
  // The last color goes first: it is the one where every number is the same.
  if (value >= at[last]) {
    return stops[last].color.toLowerCase();
  }
  if (value <= at[0]) {
    return stops[0].color.toLowerCase();
  }
  const next = Math.max(
    1,
    at.findIndex((limit) => value < limit),
  );
  const [low, high] = [at[next - 1], at[next]];
  const part = high > low ? (value - low) / (high - low) : 0;
  return colorBetween(stops[next - 1].color, stops[next].color, part);
}

/** How far a bar stays from the edges of its cell, px. */
export const BAR_INSET = 2;
/** The end of the color of a bar that fades away: how much of it is left, as `#rrggbb` takes it. */
export const FADED = '1a';

/** A bar in a cell; places are parts of the room for bars from its left. */
export interface CellBar {
  /** Where it begins, and where it ends: before that when it goes to the left. */
  from: number;
  to: number;
  color: string;
  gradient: boolean;
  border?: string;
  /** The line where 0 is, in the color of the text when it names none. */
  axis?: { at: number; color?: string };
}

/** How far `value` is from `zero` to `end`, 0 to 1. */
function reach(value: number, zero: number, end: number): number {
  return end === zero ? 1 : Math.max(0, Math.min(1, (value - zero) / (end - zero)));
}

/**
 * The bar of `value` where the shortest one ends at `low` and the longest one
 * at `high`. With numbers on both sides of 0 the bars of those below it go
 * the other way, from a line between the two.
 */
export function barOf(rule: DataBarRule, low: number, high: number, value: number): CellBar {
  const [least, most] = [(rule.shortest ?? 0) / 100, (rule.longest ?? 100) / 100];
  const length = (part: number): number => least + (most - least) * part;
  const isNegative = value < 0;
  const place = (at: number): number => (rule.fromRight ? 1 - at : at);
  const look = {
    color: (isNegative && rule.negativeColor) || rule.color,
    gradient: rule.gradient === true,
  };
  const border = rule.border === undefined ? undefined : (isNegative && rule.negativeBorder) || rule.border;
  const bar = (from: number, to: number): CellBar => ({
    from: place(from),
    to: place(to),
    ...look,
    ...(border === undefined ? {} : { border }),
  });
  if (rule.axis === 'none') {
    return bar(0, length(value < low ? 0 : reach(value, low, high)));
  }
  const zero = rule.axis === 'middle' ? 0.5 : low >= 0 ? 0 : high <= 0 ? 1 : -low / (high - low);
  const drawn = isNegative
    ? bar(zero, zero - zero * (low < 0 ? length(reach(-value, Math.max(0, -high), -low)) : 0))
    : bar(zero, zero + (1 - zero) * (value < low ? least : length(reach(value, Math.max(0, low), high))));
  const hasAxis = zero > 0 && (low < 0 || rule.axis === 'middle');
  const color = rule.axisColor === undefined ? {} : { color: rule.axisColor };
  return hasAxis ? { ...drawn, axis: { at: place(zero), ...color } } : drawn;
}

/** The icon beside `value` where the icons after the first begin at `at`, or null for none. */
export function iconFor(rule: IconSetRule, at: readonly number[], value: number): IconChoice | null {
  let index = 0;
  rule.limits.forEach(({ above }, i) => {
    if (above ? value > at[i] : value >= at[i]) index = i + 1;
  });
  if (rule.icons) {
    return rule.icons[rule.reverse ? rule.limits.length - index : index];
  }
  return { set: rule.set, index: rule.reverse ? ICON_SETS[rule.set].length - 1 - index : index };
}
