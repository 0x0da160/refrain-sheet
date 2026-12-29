// SPDX-License-Identifier: MIT
/**
 * The values of a chart as a table below its plot (`axes.ts`): a column for
 * each category, under its band where bars stand, and a row for each series.
 */
import { hasTable } from '../../core/workbook/sheet/charts';
import { legendEntry, seriesEntries, swatchOf } from './legend';
import { formatNumber, type Frame, fit, GRID, label, seriesName, widthOf, wrapped } from './parts';
import { type Drawing, placeOf } from './values';
import { svgNode } from '../svg';

/** The room of a table, on the screen. */
export interface TableRoom {
  /** How high its letters are. */
  size: number;
  /** The names of the categories in lines, and how high the row with these is. */
  head: string[][];
  headH: number;
  /** How high a row of values is, and how many there are. */
  rowH: number;
  rows: number;
}

/** How small the letters of a table get where its columns are narrow, for those of the chart. */
const SMALLEST = 0.65;
/** How much of the chart a table takes at most, down and for the names of the series. */
const [MOST_DOWN, MOST_ACROSS] = [0.5, 0.35];

export const heightOf = ({ headH, rowH, rows }: TableRoom): number => headH + rowH * rows;

const entriesOf = ({ spec, data, words }: Drawing): ReturnType<typeof seriesEntries> =>
  seriesEntries(
    spec,
    data.series.map((_, i) => seriesName(data, i, words)),
  );

/** How wide the names of the series beside the table are; 0 for a chart without one. */
export function besideTable(drawing: Drawing): number {
  const { spec, f } = drawing;
  if (!hasTable(spec)) {
    return 0;
  }
  const entries = entriesOf(drawing);
  const key = spec.table!.keys ? swatchOf(entries, f) + 4 * f.z : 0;
  const longest = Math.max(...entries.map(({ name }) => widthOf(name, f.text)));
  return Math.min(longest + key + 8 * f.z, f.w * MOST_ACROSS);
}

/** How the values of the series `si` are written. */
function textsOf({ data, words }: Drawing, si: number): string[] {
  const { values, format } = data.series[si];
  return values.map((v) => (v === null ? '' : formatNumber(v, format, words).trim()));
}

/** The room of the table with columns that are `band` wide; nothing for a chart without one. */
export function roomOfTable(drawing: Drawing, band: number): TableRoom | null {
  const { spec, data, f } = drawing;
  if (!hasTable(spec)) {
    return null;
  }
  const { z, text } = f;
  const room = band - 4 * z;
  const widest = data.series.reduce(
    (most, _, si) => textsOf(drawing, si).reduce((own, value) => Math.max(own, widthOf(value, 1)), most),
    1,
  );
  const size = Math.min(text, Math.max(text * SMALLEST, room / widest));
  // Columns as narrow as a letter have nothing to say.
  const head = room < size ? [] : data.categories.map((name) => wrapped(name, room, size, 3));
  const lines = head.reduce((most, own) => Math.max(most, own.length), 0);
  const [headH, rowH] = [lines * size * 1.2 + 4 * z, size * 1.2 + 4 * z];
  const rows = Math.max(1, Math.floor((f.h * MOST_DOWN - headH) / rowH));
  return { size, head, headH, rowH, rows: Math.min(rows, data.series.length) };
}

/** The table with its first column of values at `left` and its top at `top`, `width` wide without the names. */
export function drawTable(
  drawing: Drawing,
  room: TableRoom,
  { left, top, width }: Record<'left' | 'top' | 'width', number>,
): void {
  const { spec, data, f, bands } = drawing;
  const { svg, z } = f;
  const { size, head, headH, rowH, rows } = room;
  const lies = spec.type === 'horizontalBar';
  const count = lies ? Math.max(1, data.categories.length) : bands.count;
  const band = width / count;
  const [right, bottom, from] = [left + width, top + heightOf(room), left - besideTable(drawing)];
  tableLines(drawing, room, { left, top, right, bottom, from }, count);
  // The columns are under the bands, whichever way these run.
  const columnOf = (i: number): number => {
    const n = lies ? i : Math.floor(placeOf(drawing, 0, i));
    return left + ((!lies && spec.reverse ? count - 1 - n : n) + 0.5) * band;
  };
  head.forEach((lines, i) =>
    lines.forEach((text, n) =>
      svg.append(label(text, columnOf(i), top + 2 * z + (n + 0.95) * size * 1.2, size)),
    ),
  );
  const own: Pick<Frame, 'svg' | 'paint' | 'z' | 'text'> = { ...f, text: size };
  const all = entriesOf(drawing);
  const swatch = spec.table!.keys ? swatchOf(all, own) : 0;
  all.slice(0, rows).forEach((entry, si) => {
    const y = top + headH + si * rowH;
    const baseline = y + rowH / 2 + size * 0.35;
    if (swatch > 0) {
      const px = left - from - swatch - 8 * z;
      legendEntry(own, entry, from + 2 * z, y + (rowH - size * 0.9) / 2, swatch, px);
    } else {
      const look = { 'text-anchor': 'start' };
      svg.append(label(fit(entry.name, left - from - 6 * z, size), from + 3 * z, baseline, size, look));
    }
    if (head.length > 0) {
      textsOf(drawing, si).forEach((text, i) => {
        if (text !== '') svg.append(label(fit(text, band - 2 * z, size), columnOf(i), baseline, size));
      });
    }
  });
}

/** The lines of the table: around it, between its rows and between its columns, as far as it has these. */
function tableLines(
  { spec, f }: Drawing,
  { headH, rowH, rows }: TableRoom,
  { left, top, right, bottom, from }: Record<'left' | 'top' | 'right' | 'bottom' | 'from', number>,
  count: number,
): void {
  const { rows: hasRows, columns, outline } = spec.table!;
  const inner = top + headH;
  // Nothing is over the names of the series.
  const d = [
    ...(outline ? [`M${left},${top} H${right} V${bottom} H${from} V${inner} H${left} Z`] : []),
    ...(hasRows ? Array.from({ length: rows }, (_, n) => `M${from},${inner + n * rowH} H${right}`) : []),
    ...(columns
      ? Array.from({ length: count }, (_, n) => `M${left + (n * (right - left)) / count},${top} V${bottom}`)
      : []),
  ].join('');
  if (d !== '') f.svg.append(svgNode('path', { d, fill: 'none', stroke: GRID, 'stroke-width': 1 }));
}
