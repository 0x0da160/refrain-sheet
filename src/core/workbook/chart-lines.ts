// SPDX-License-Identifier: MIT
/**
 * How the lines of a chart look, as far as that is set by hand
 * (`ChartSpec.lines`, `sheet-charts.ts`). What is left out is as usual: a
 * straight line without gaps, with a circle at each value.
 */

/** What a line can have at its values. */
export const MARKERS = [
  ...(['circle', 'square', 'diamond', 'triangle', 'x', 'plus', 'star', 'dash', 'dot'] as const),
] as const;
type Marker = (typeof MARKERS)[number];

export const LINE_DASHES = ['dash', 'dot', 'dashDot'] as const;
type LineDash = (typeof LINE_DASHES)[number];

export interface ChartLine {
  marker?: Exclude<Marker, 'circle'> | 'none';
  /** Its gaps; `none`: no line, only the marks. */
  dash?: LineDash | 'none';
  /** How wide it is, in points; left out: {@link LINE_WIDTH}. */
  width?: number;
  /** A curve through the values. */
  smooth?: true;
}

/** The usual width of a line, and the least and the greatest one, in points. */
export const LINE_WIDTH = 1.5;
export const [MIN_LINE_WIDTH, MAX_LINE_WIDTH] = [0.25, 20];

const isOneOf = (value: unknown, all: readonly string[]): boolean =>
  value === undefined || (typeof value === 'string' && all.includes(value));

const lineValid = (line: ChartLine | null): boolean =>
  line === null ||
  (typeof line === 'object' &&
    !Array.isArray(line) &&
    isOneOf(line.marker, ['none', ...MARKERS.slice(1)]) &&
    isOneOf(line.dash, ['none', ...LINE_DASHES]) &&
    (line.width === undefined ||
      (Number.isFinite(line.width) && line.width >= MIN_LINE_WIDTH && line.width <= MAX_LINE_WIDTH)) &&
    (line.smooth === undefined || line.smooth === true));

export const linesValid = (lines: ReadonlyArray<ChartLine | null>, limit: number): boolean =>
  Array.isArray(lines) && lines.length <= limit && lines.every(lineValid);

type Lined = Readonly<{ lines?: ReadonlyArray<ChartLine | null> }>;

/** What is set for the line number `index`. */
export const lineOf = ({ lines }: Lined, index: number): ChartLine => lines?.[index] ?? {};

/** `lines` with only what is not as usual, and without the last ones of which all is; undefined when that is all of them. */
export function tidyLines(lines: ReadonlyArray<ChartLine | null>): Array<ChartLine | null> | undefined {
  const all = lines.map((line): ChartLine | null => {
    const own = Object.entries(line ?? {}).filter(
      ([key, value]) => value !== undefined && !(key === 'width' && value === LINE_WIDTH),
    );
    return own.length > 0 ? Object.fromEntries(own) : null;
  });
  while (all.length > 0 && all[all.length - 1] === null) all.pop();
  return all.length > 0 ? all : undefined;
}
