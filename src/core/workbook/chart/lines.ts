// SPDX-License-Identifier: MIT
/**
 * How the lines of a chart look, as far as that is set by hand
 * (`ChartSpec.lines`, `src/core/workbook/sheet/charts.ts`). What is left out is as usual: a
 * straight line without gaps, with a circle at each value.
 */

/** What a line can have at its values. */
export const MARKERS = [
  ...(['circle', 'square', 'diamond', 'triangle', 'x', 'plus', 'star', 'dash', 'dot'] as const),
] as const;
type Marker = (typeof MARKERS)[number];

export const LINE_DASHES = ['dash', 'dot', 'dashDot'] as const;
type LineDash = (typeof LINE_DASHES)[number];

/** How a line looks. */
export interface LineLook {
  marker?: Exclude<Marker, 'circle'> | 'none';
  /** Its gaps; `none`: no line, only the marks. */
  dash?: LineDash | 'none';
  /** How wide it is, in points; left out: {@link LINE_WIDTH}. */
  width?: number;
  /** A curve through the values. */
  smooth?: true;
}

/** What is set for a line. A scatter chart has only the marks where nothing is, and a line where `dash` is set. */
export interface ChartLine extends Omit<LineLook, 'dash'> {
  dash?: LineLook['dash'] | 'solid';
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
    isOneOf(line.dash, ['none', 'solid', ...LINE_DASHES]) &&
    (line.width === undefined ||
      (Number.isFinite(line.width) && line.width >= MIN_LINE_WIDTH && line.width <= MAX_LINE_WIDTH)) &&
    (line.smooth === undefined || line.smooth === true));

export const linesValid = (lines: ReadonlyArray<ChartLine | null>, limit: number): boolean =>
  Array.isArray(lines) && lines.length <= limit && lines.every(lineValid);

type Lined = Readonly<{ type: string; lines?: ReadonlyArray<ChartLine | null> }>;

/** The gaps of a line of a chart of `type` for which none are set. */
const usualDash = (type: string): LineLook['dash'] => (type === 'scatter' ? 'none' : undefined);

/** How the line number `index` of a chart looks. */
export function lineOf({ type, lines }: Lined, index: number): LineLook {
  const { dash: own, ...look } = lines?.[index] ?? {};
  const dash = own === undefined ? usualDash(type) : own === 'solid' ? undefined : own;
  return { ...look, ...(dash ? { dash } : {}) };
}

/**
 * What to set for the lines of a chart of `type` to have them look like
 * `looks`: what is not as usual, up to the last line that has some of that;
 * undefined when none has.
 */
export function linesFor(
  type: string,
  looks: ReadonlyArray<LineLook | null>,
): Array<ChartLine | null> | undefined {
  const all = looks.map((look): ChartLine | null => {
    if (look === null) {
      return null;
    }
    const dash = look.dash === usualDash(type) ? undefined : (look.dash ?? 'solid');
    const own = Object.entries({ ...look, dash }).filter(
      ([key, value]) => value !== undefined && !(key === 'width' && value === LINE_WIDTH),
    );
    return own.length > 0 ? Object.fromEntries(own) : null;
  });
  while (all.length > 0 && all[all.length - 1] === null) all.pop();
  return all.length > 0 ? all : undefined;
}
