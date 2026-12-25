// SPDX-License-Identifier: MIT
/** The bubbles of a bubble chart (`plot.ts`), the larger ones behind the others. */
import { clearness, labelPlaceOf, pointColor } from '../../core/workbook/sheet/charts';
import type { Plot } from './axes';
import { besideMark, titled } from './parts';
import { type Drawing, labelOf, placeOf, tip } from './values';
import { svgNode } from '../svg';

/** How wide the largest bubble is at the usual size, as a part of the shorter side of the chart. */
const LARGEST = 0.22;

/** How large each bubble is drawn: its radius, 0 for none. */
export function bubbleSizes({ spec, data, f, marks }: Drawing): { radius(si: number, i: number): number } {
  const { scale = 100, byWidth } = spec.bubbles ?? {};
  const most = data.series.reduce(
    (max, { sizes }, si) =>
      (sizes ?? [1]).reduce<number>((own, v, i) => Math.max(own, sizes && !marks[si][i] ? 0 : (v ?? 0)), max),
    0,
  );
  const largest = (Math.min(f.w, f.h) * LARGEST * (scale / 100)) / 2;
  return {
    radius: (si, i) => {
      const { sizes } = data.series[si];
      const part = Math.max(0, sizes ? (sizes[i] ?? 0) : 1) / (most || 1);
      return largest * (byWidth ? part : Math.sqrt(part));
    },
  };
}

export function bubbles(drawing: Drawing, plot: Plot): void {
  const { spec, data, marks, f, labels } = drawing;
  const { radius } = bubbleSizes(drawing);
  const all = marks.flatMap((own, si) =>
    own.flatMap((mark, i) => {
      const r = radius(si, i);
      return mark?.value == null || r <= 0 || !plot.shows(si, placeOf(drawing, si, i), mark.to)
        ? []
        : [{ mark, si, i, r }];
    }),
  );
  const lined = plot.lined();
  const look = {
    'fill-opacity': 1 - clearness(spec, 'bubble') / 100,
    stroke: '#ffffff',
    'stroke-width': f.z,
  };
  for (const { mark, si, i, r } of all.sort((a, b) => b.r - a.r)) {
    const [cx, cy] = plot.at(si, placeOf(drawing, si, i), mark.to);
    const fill = pointColor(spec, data.series.length, si, i);
    lined.append(titled(svgNode('circle', { cx, cy, r, fill, ...look }), tip(drawing, si, i, mark)));
    const text = labelOf(drawing, si, i);
    if (text !== '') {
      labels.append(besideMark(labelPlaceOf(spec, si), text, [cx, cy], r, plot.size, f.z));
    }
  }
}
