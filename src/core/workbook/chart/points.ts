// SPDX-License-Identifier: MIT
/**
 * The points of a scatter chart (`src/core/workbook/sheet/charts.ts`): where each value of a
 * series is along the axis at the bottom, which goes by numbers there and
 * not by the names of categories.
 */
import type { NumberFormat } from '../cell/style';
import type { ChartCell } from './data';
import type { ChartData } from '../sheet/charts';

type Series = ChartData['series'][number];
/** Where the values of a series are, and how these numbers are written. */
export type Places = Pick<Series, 'x' | 'xFormat'>;

/** 1, 2, 3 and so on. */
const counted = (length: number): number[] => Array.from({ length }, (_, i) => i + 1);

/** `numbers`, unless some of what they are read from is text, or none is a number: then the points are counted. */
const placed = (numbers: ReadonlyArray<number | null>, hasText: boolean): Array<number | null> =>
  hasText || numbers.every((n) => n === null) ? counted(numbers.length) : numbers.slice();

/** The places that `cells` say. */
export function placesIn(cells: readonly ChartCell[]): Places {
  const numbers = cells.map(({ value }) =>
    value.type === 'number' && Number.isFinite(value.value) ? value.value : null,
  );
  const hasText = cells.some(({ value }) => value.type === 'string' && value.value.trim() !== '');
  const format: NumberFormat | undefined = hasText
    ? undefined
    : cells.find((_, i) => numbers[i] !== null)?.format;
  return { x: placed(numbers, hasText), ...(format ? { xFormat: format } : {}) };
}

/** The places that `texts`, typed or kept in place of cells, say. */
export function placesOf(texts: readonly string[]): Array<number | null> {
  const numbers = texts.map((text) => {
    const value = text.trim() === '' ? NaN : Number(text);
    return Number.isFinite(value) ? value : null;
  });
  return placed(
    numbers,
    texts.some((text, i) => numbers[i] === null && text.trim() !== ''),
  );
}

/** `places` for a series of `count` values; the last ones have none where there are more values than places. */
export const spread = ({ x = [], xFormat }: Places, count: number): Places => ({
  x: Array.from({ length: count }, (_, i) => x[i] ?? null),
  ...(xFormat ? { xFormat } : {}),
});

/** `data` with places for the series that have none, from the names of its categories. */
export function withPlaces(data: ChartData): ChartData {
  if (data.series.every(({ x }) => x)) {
    return data;
  }
  const x = placesOf(data.categories);
  return { ...data, series: data.series.map((own) => (own.x ? own : { ...own, x })) };
}

/**
 * The points of `data` as rows, each with a place and the value of every
 * series there, and after it how large its bubble is when they have sizes:
 * the rows of one series after those of another where they are not at the
 * same places.
 */
export function pointRows(data: ChartData, hasSizes = false): Array<Array<number | null>> {
  const { series } = withPlaces(data);
  const groups: Series[][] = [];
  for (const own of series) {
    const same = groups.find(([first]) => first.x!.every((x, i) => x === own.x![i]));
    if (same) same.push(own);
    else groups.push([own]);
  }
  return groups.flatMap((group) =>
    group[0].x!.flatMap((x, i) => {
      const values = series.flatMap((own) => {
        const isHere = group.includes(own);
        return [
          isHere ? own.values[i] : null,
          ...(hasSizes ? [isHere ? (own.sizes?.[i] ?? null) : null] : []),
        ];
      });
      return x === null && values.every((v) => v === null) ? [] : [[x, ...values]];
    }),
  );
}
