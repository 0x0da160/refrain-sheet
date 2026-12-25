// SPDX-License-Identifier: MIT
/**
 * What the sparkline of a cell shows, and where: every place is a share of
 * the cell's room for it, from the left and from the top, so whatever shows
 * cells (the grid, a print, a picture) draws the same.
 */
import type { FormulaValue } from '../../formula/value';
import { areasOf } from '../rules/area';
import type { Worksheet } from '../worksheet';
import { DEFAULT_SPARKLINE_WIDTH, type SparklineLimit, type SparklineMark, type Sparklines } from './rule';
import { sourceCells } from './source';

export interface SparklinePicture {
  /** The line, in parts where there is a gap; each is its points. */
  lines: Array<Array<readonly [x: number, y: number]>>;
  dots: Array<{ x: number; y: number; color: string }>;
  bars: Array<{ x: number; y: number; width: number; height: number; color: string }>;
  axis: { y: number; color: string } | null;
  /** The color of the line, and how thick it is, in points. */
  color: string;
  width: number;
}

/** The room between a sparkline and the edges of its cell, px. */
export const SPARKLINE_INSET = 3;

/** How thick its line is, and how large a point on it, px. */
export const lineWidth = ({ width }: SparklinePicture): number => (width * 4) / 3;
export const dotSize = (picture: SparklinePicture): number => 2 * lineWidth(picture) + 2;

/** What a sparkline asks of the workbook it is in. */
export interface SparklineBook {
  readonly revisionCounter: number;
  sheetByName(name: string): Worksheet | null;
  evaluateInSheet(sheet: Worksheet, row: number, col: number): FormulaValue;
  isLineHidden(sheet: Worksheet, axis: 'row' | 'col', line: number): boolean;
}

/** Most values one sparkline shows, and most that are looked at for the limits all cells share. */
const MAX_POINTS = 5000;
const MAX_SHARED = 1_000_000;

interface Point {
  /** Where it stands across, from 0 to 1. */
  at: number;
  value: number | null;
}

/** The numbers in the cells that `source`, written for the first cell of `own`, names for a cell; null for a blank or an error. */
function numbersOf(
  book: SparklineBook,
  home: Worksheet,
  own: Sparklines,
  source: string,
  [row, col]: readonly [number, number],
): Array<number | null> {
  const cells = sourceCells(own, source, row, col);
  const sheet = cells && (cells.sheet === undefined ? home : book.sheetByName(cells.sheet));
  if (!sheet) {
    return [];
  }
  const { top, left } = cells;
  const bottom = Math.min(cells.bottom, sheet.rowCount - 1);
  const right = Math.min(cells.right, sheet.columnCount - 1);
  const isLeftOut = (axis: 'row' | 'col', line: number): boolean =>
    !own.withHidden && book.isLineHidden(sheet, axis, line);
  const out: Array<number | null> = [];
  for (let r = top; r <= bottom && out.length < MAX_POINTS; r++) {
    if (isLeftOut('row', r)) continue;
    for (let c = left; c <= right && out.length < MAX_POINTS; c++) {
      if (isLeftOut('col', c)) continue;
      out.push(numberIn(book.evaluateInSheet(sheet, r, c), own));
    }
  }
  return out;
}

/** What a value counts as: text is drawn at 0, and an error like a blank cell that is left out. */
function numberIn(value: FormulaValue, { blanks }: Sparklines): number | null {
  switch (value.type) {
    case 'number':
      return Number.isFinite(value.value) ? value.value : null;
    case 'empty':
      return blanks === 'zero' ? 0 : null;
    case 'error':
      return null;
    default:
      return 0;
  }
}

const known = new WeakMap<Sparklines, { revision: number; limits: readonly [number, number] }>();

/** The smallest and the largest value of all cells of `own`. */
function sharedLimits(book: SparklineBook, home: Worksheet, own: Sparklines): readonly [number, number] {
  const kept = known.get(own);
  if (kept?.revision === book.revisionCounter) {
    return kept.limits;
  }
  let [min, max, left] = [Infinity, -Infinity, MAX_SHARED];
  for (const { top, left: from, bottom, right } of areasOf(own)) {
    for (let row = top; row <= bottom && left > 0; row++) {
      for (let col = from; col <= right && left > 0; col++) {
        const numbers = numbersOf(book, home, own, own.source, [row, col]);
        left -= numbers.length + 1;
        for (const value of numbers) {
          if (value !== null) [min, max] = [Math.min(min, value), Math.max(max, value)];
        }
      }
    }
  }
  known.set(own, { revision: book.revisionCounter, limits: [min, max] });
  return [min, max];
}

/** The points of a cell from left to right: evenly apart, or as far as their dates are. */
function pointsOf(values: Array<number | null>, dates: ReadonlyArray<number | null> | null): Point[] {
  if (!dates) {
    const last = Math.max(1, values.length - 1);
    return values.map((value, i) => ({ at: values.length === 1 ? 0.5 : i / last, value }));
  }
  const dated = values
    .flatMap((value, i) => (typeof dates[i] === 'number' ? { day: dates[i], value } : []))
    .sort((a, b) => a.day - b.day);
  const [first, last] = [dated[0]?.day ?? 0, dated[dated.length - 1]?.day ?? 0];
  return dated.map(({ day, value }) => ({ at: last > first ? (day - first) / (last - first) : 0.5, value }));
}

/** The sparkline of a cell of `own`, or null when it has no values to show. */
export function sparklinePicture(
  book: SparklineBook,
  home: Worksheet,
  own: Sparklines,
  row: number,
  col: number,
): SparklinePicture | null {
  const cell = [row, col] as const;
  const read = numbersOf(book, home, own, own.source, cell);
  const dates = own.dates ? numbersOf(book, home, own, own.dates, cell) : null;
  const points = pointsOf(read, dates);
  if (own.reverse) {
    points.forEach((point) => (point.at = 1 - point.at));
    points.reverse();
  }
  const values = points.flatMap(({ value }) => value ?? []);
  if (values.length === 0) {
    return null;
  }
  const reach = [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))] as const;
  const shared = own.min === 'same' || own.max === 'same' ? sharedLimits(book, home, own) : reach;
  const limitOf = (side: 0 | 1, limit: SparklineLimit | undefined): number =>
    typeof limit === 'number' ? limit : limit === 'same' ? shared[side] : reach[side];
  const limits = [limitOf(0, own.min), limitOf(1, own.max)] as const;
  const colorOf = colorsOf(own, points, reach);
  return own.kind === 'line' ? lineOf(own, points, limits, colorOf) : barsOf(own, points, limits, colorOf);
}

type ColorOf = (i: number) => string | undefined;

/** The color of its own that the value at a place has. */
function colorsOf(
  own: Sparklines,
  points: readonly Point[],
  [low, high]: readonly [number, number],
): ColorOf {
  const there = points.flatMap(({ value }, i) => (value === null ? [] : i));
  // The first value is the first one of the cells, also when that is on the right.
  const ends = own.reverse ? [there[there.length - 1], there[0]] : [there[0], there[there.length - 1]];
  const { marks = {} } = own;
  const is: Record<Exclude<SparklineMark, 'all'>, (i: number, value: number) => boolean> = {
    first: (i) => i === ends[0],
    last: (i) => i === ends[1],
    high: (_i, value) => value === high,
    low: (_i, value) => value === low,
    negative: (_i, value) => value < 0,
  };
  const kinds = (['first', 'last', 'high', 'low', 'negative'] as const).filter((kind) => marks[kind]);
  return (i) => {
    const { value } = points[i];
    const kind = value === null ? undefined : kinds.find((name) => is[name](i, value));
    return kind ? marks[kind] : own.kind === 'line' ? marks.all : undefined;
  };
}

/** How far down a value is between limits; in the middle when these are the same. */
const downOf = (value: number, [min, max]: readonly [number, number]): number =>
  max > min ? Math.min(1, Math.max(0, (max - value) / (max - min))) : 0.5;

const axisOf = (own: Sparklines, limits: readonly [number, number]): SparklinePicture['axis'] =>
  own.axis !== undefined && limits[0] < 0 && limits[1] > 0 ? { y: downOf(0, limits), color: own.axis } : null;

function lineOf(
  own: Sparklines,
  points: readonly Point[],
  limits: readonly [number, number],
  colorOf: ColorOf,
): SparklinePicture {
  const lines: SparklinePicture['lines'] = [];
  const dots: SparklinePicture['dots'] = [];
  let line: SparklinePicture['lines'][number] | null = null;
  points.forEach(({ at, value }, i) => {
    if (value === null) {
      if (own.blanks !== 'span') line = null;
      return;
    }
    const y = downOf(value, limits);
    if (line) line.push([at, y]);
    else lines.push((line = [[at, y]]));
    const color = colorOf(i);
    if (color) dots.push({ x: at, y, color });
  });
  // A point with a gap on both sides is no line, but still there.
  const alone = lines.filter((part) => part.length === 1).map(([[x, y]]) => ({ x, y, color: own.color }));
  return {
    lines: lines.filter((part) => part.length > 1),
    dots: [...alone, ...dots],
    bars: [],
    axis: axisOf(own, limits),
    color: own.color,
    width: own.width ?? DEFAULT_SPARKLINE_WIDTH,
  };
}

/** The part of its place that a bar takes, and how far below the smallest value, above 0, the bars of a cell begin. */
const BAR_SHARE = 0.8;
const FOOT = 0.1;

function barsOf(
  own: Sparklines,
  points: readonly Point[],
  [min, max]: readonly [number, number],
  colorOf: ColorOf,
): SparklinePicture {
  // Every bar can be seen: the shortest has some height, too.
  const foot = max > min ? (max - min) * FOOT : Math.abs(max) || 1;
  const limits: readonly [number, number] =
    own.kind === 'winLoss'
      ? [-1, 1]
      : [
          min >= 0 && typeof own.min !== 'number' ? Math.max(0, min - foot) : min,
          max <= 0 && typeof own.max !== 'number' ? Math.min(0, max + foot) : max,
        ];
  const base = downOf(Math.min(limits[1], Math.max(limits[0], 0)), limits);
  // Bars stand in the middle of places of one width, those by dates in the one of the days nearest to each other.
  const gaps = points.slice(1).map(({ at }, i) => at - points[i].at);
  const step = Math.min(1, ...gaps.filter((gap) => gap > 0));
  const place = points.length === 1 ? 1 : step / (1 + step);
  const bars = points.flatMap(({ at, value }, i) => {
    if (!value) {
      return [];
    }
    const y = downOf(own.kind === 'winLoss' ? Math.sign(value) : value, limits);
    return {
      x: points.length === 1 ? (1 - BAR_SHARE) / 2 : at * (1 - place) + (place * (1 - BAR_SHARE)) / 2,
      y: Math.min(y, base),
      width: place * BAR_SHARE,
      height: Math.abs(y - base),
      color: colorOf(i) ?? own.color,
    };
  });
  return {
    lines: [],
    dots: [],
    bars,
    axis: axisOf(own, limits),
    color: own.color,
    width: DEFAULT_SPARKLINE_WIDTH,
  };
}
