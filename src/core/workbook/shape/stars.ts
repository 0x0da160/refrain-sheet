// SPDX-License-Identifier: MIT
/** Stars, bursts, waves and scrolls, and the signs of arithmetic. */
import { around, onGrid, REACH } from './basic';
import { type Draw, outline, type Pen, type Point, seenAs, type TextArea } from './pen';

const RADIANS = Math.PI / 180;

/** A star of `tips`, whose notches lie on an ellipse as large as the handle says; `reach` widens it to the box's edges. */
const star =
  (tips: number, [wide, high]: readonly [number, number] = [1, 1]): Draw =>
  (f) => {
    const size = f.share(0, 0.5) * 2;
    const step = 360 / tips;
    const notches = around(
      f,
      Array.from({ length: tips }, (_, i) => -90 + step * (i + 0.5)),
      wide,
      high,
      size,
    );
    const outer = around(
      f,
      Array.from({ length: tips }, (_, i) => -90 + step * i),
      wide,
      high,
    );
    // The text stays between the notches: as large a box as an ellipse through them holds.
    const middle = f.vc * high;
    const [dx, dy] = [f.hc * wide * size * Math.SQRT1_2, f.vc * high * size * Math.SQRT1_2];
    return outline(f.pen().polygon(...outer.flatMap((tip, i) => [tip, notches[i]])), [
      Math.max(0, f.hc - dx),
      Math.max(0, middle - dy),
      Math.min(f.w, f.hc + dx),
      Math.min(f.h, middle + dy),
    ]);
  };

const BURST = [
  ...([
    [10800, 5800],
    [14522, 0],
    [14155, 5325],
    [18380, 4457],
    [16702, 7315],
    [21097, 8137],
  ] as const),
  ...([
    [17607, 10475],
    [21600, 13290],
    [16837, 12942],
    [18145, 18095],
    [14020, 14457],
  ] as const),
  ...([
    [13247, 19737],
    [10532, 14935],
    [8485, 21600],
    [7715, 15627],
    [4762, 17617],
    [5667, 13937],
  ] as const),
  ...([
    [135, 14587],
    [3722, 11775],
    [0, 8615],
    [4627, 7617],
    [370, 2295],
    [7312, 6320],
    [8352, 2295],
  ] as const),
];
const SLANTED_BURST = [
  ...([
    [11462, 4342],
    [14790, 0],
    [14525, 5777],
    [18007, 3172],
    [16380, 6532],
    [21600, 6645],
  ] as const),
  ...([
    [16985, 9402],
    [18270, 11290],
    [16380, 12310],
    [18877, 15632],
    [14640, 14350],
  ] as const),
  ...([
    [14942, 17370],
    [12180, 15935],
    [11612, 18842],
    [9872, 17370],
    [8700, 19712],
    [7527, 18125],
  ] as const),
  ...([
    [4917, 21600],
    [4805, 18240],
    [1285, 17825],
    [3330, 15370],
    [0, 12877],
    [3935, 11592],
  ] as const),
  ...([
    [1172, 8270],
    [5372, 7817],
    [4502, 3625],
    [8550, 6382],
    [9722, 1887],
  ] as const),
];
const burst =
  (points: ReadonlyArray<Point>, [left, top, right, bottom]: TextArea): Draw =>
  (f) =>
    outline(f.pen().polygon(...onGrid(f, 21_600, points)), [
      (f.w * left) / 21_600,
      (f.h * top) / 21_600,
      (f.w * right) / 21_600,
      (f.h * bottom) / 21_600,
    ]);

/** Two edges that swing `swings` times, the upper one from the left and the lower one back. */
const waving =
  (swings: 1 | 2): Draw =>
  (f) => {
    const y = f.h * f.share(0, swings === 1 ? 0.2 : 0.125);
    const slant = 2 * f.w * f.share(1, 0.1, -0.1);
    const swing = (y * 10) / 3;
    const [left, right] = [Math.max(0, -slant), f.w - Math.max(0, slant)];
    const across = (right - left) / (3 * swings);
    const edge = (pen: Pen, from: number, at: number, way: 1 | -1): void => {
      for (let i = 0; i < swings; i += 1) {
        const x = from + way * 3 * across * i;
        pen.curve(
          [x + way * across, at - way * swing],
          [x + way * 2 * across, at + way * swing],
          [x + way * 3 * across, at],
        );
      }
    };
    const pen = f.pen().move(left, y);
    edge(pen, left, y, 1);
    pen.line([f.w - left, f.h - y]);
    edge(pen, f.w - left, f.h - y, -1);
    return outline(pen.close(), [Math.abs(slant), 2 * y, f.w - Math.abs(slant), f.h - 2 * y]);
  };

const verticalScroll: Draw = (f) => {
  const { w, h } = f;
  const roll = f.ss * f.share(0, 0.25);
  const [half, quarter] = [roll / 2, roll / 4];
  const [x, y] = [w - roll, h - roll];
  const sheet = f
    .pen()
    .move(half, h)
    .arc(half, half, 90, -90 - 180)
    .line([roll, y], [roll, half]);
  sheet
    .arc(half, half, 180, 90)
    .line([w - half, 0])
    .arc(half, half, 270, 180)
    .line([x, roll], [x, h - half]);
  const curls = f
    .pen()
    .move(roll + half, 0)
    .arc(half, half, 270, 180)
    .arc(quarter, quarter, 90, 180);
  curls.line([2 * roll, half]).close();
  curls
    .move(roll, h - half)
    .arc(half, half, 0, -270)
    .arc(quarter, quarter, 270, 180)
    .close();
  const line = f
    .pen()
    .move(roll, y)
    .line([roll, half])
    .arc(half, half, 180, 90)
    .line([w - half, 0]);
  line
    .arc(half, half, 270, 180)
    .line([x, roll], [x, h - half])
    .arc(half, half, 0, 90)
    .line([half, h]);
  line.arc(half, half, 90, 180).close();
  line
    .move(roll + half, 0)
    .arc(half, half, 270, 180)
    .arc(quarter, quarter, 90, 180)
    .line([2 * roll, half]);
  line.move(x, roll).line([roll + half, roll]);
  line
    .move(half, y)
    .arc(quarter, quarter, 270, 180)
    .line([roll, h - half])
    .move(half, h)
    .arc(half, half, 90, -90);
  line.line([roll, y]);
  return {
    parts: [
      { d: sheet.arc(half, half, 0, 90).close().data, stroke: false },
      { d: curls.data, fill: 'darkenLess', stroke: false },
      { d: line.data, fill: 'none' },
    ],
    text: [roll, roll, x, y],
  };
};

/** The two bands of a ribbon folded back behind the middle one; `down` hangs the ends below it. */
const ribbon: Draw = (f) => {
  const { w, h } = f;
  const y = h * f.share(0, 1 / 3);
  const half = (w * f.share(1, 0.75, 0.25)) / 2;
  const [fold, eighth] = [w / 32, w / 8];
  const ry = y / 4;
  const [left, right] = [f.hc - half, f.hc + half];
  const [low, middle] = [h - y, (h - y) / 2];
  const all = f
    .pen()
    .move(0, 0)
    .line([left + fold * 3, 0])
    .arc(fold, ry, 270, 180)
    .line([left + fold, 2 * ry]);
  all
    .arc(fold, ry, 270, -180)
    .line([right - fold, y])
    .arc(fold, ry, 90, -180)
    .line([right - 3 * fold, 2 * ry]);
  all.arc(fold, ry, 90, 180).line([w, 0], [w - eighth, middle], [w, low], [right, low], [right, h - ry]);
  all
    .arc(fold, ry, 0, 90)
    .line([left + fold, h])
    .arc(fold, ry, 90, 90)
    .line([left, low], [0, low], [eighth, middle]);
  const behind = f
    .pen()
    .move(left + 4 * fold, ry)
    .arc(fold, ry, 0, 90)
    .line([left + fold, 2 * ry]);
  behind
    .arc(fold, ry, 270, -180)
    .line([left + 4 * fold, y])
    .close();
  behind
    .move(right - 4 * fold, ry)
    .arc(fold, ry, 180, -90)
    .line([right - fold, 2 * ry]);
  behind
    .arc(fold, ry, 270, 180)
    .line([right - 4 * fold, y])
    .close();
  const line = all.close();
  const seams = f
    .pen()
    .move(left + 4 * fold, ry)
    .line([left + 4 * fold, y])
    .move(right - 4 * fold, y);
  seams
    .line([right - 4 * fold, ry])
    .move(left, low)
    .line([left, y - ry])
    .move(right, y - ry)
    .line([right, low]);
  return {
    parts: [
      { d: line.data, stroke: false },
      { d: behind.data, fill: 'darkenLess', stroke: false },
      { d: line.data + seams.data, fill: 'none' },
    ],
    text: [left, y, right, h],
  };
};

// ----- Signs of arithmetic -----

/** How far the signs reach to each side of the middle, as a share of the box. */
const SIGN_REACH = 0.36745;

const mathPlus: Draw = (f) => {
  const [dx, dy] = [f.w * SIGN_REACH, f.h * SIGN_REACH];
  const a = (f.ss * f.share(0, 0.7349)) / 2;
  const { hc, vc } = f;
  return outline(
    f.pen().polygon(
      ...([
        [hc - dx, vc - a],
        [hc - a, vc - a],
        [hc - a, vc - dy],
        [hc + a, vc - dy],
        [hc + a, vc - a],
      ] as const),
      ...([
        [hc + dx, vc - a],
        [hc + dx, vc + a],
        [hc + a, vc + a],
        [hc + a, vc + dy],
      ] as const),
      ...([
        [hc - a, vc + dy],
        [hc - a, vc + a],
        [hc - dx, vc + a],
      ] as const),
    ),
    [hc - dx, vc - a, hc + dx, vc + a],
  );
};

const bar = (left: number, top: number, right: number, bottom: number): Point[] => [
  [left, top],
  [right, top],
  [right, bottom],
  [left, bottom],
];

const mathMinus: Draw = (f) => {
  const [dx, a] = [f.w * SIGN_REACH, (f.h * f.share(0)) / 2];
  const area: TextArea = [f.hc - dx, f.vc - a, f.hc + dx, f.vc + a];
  return outline(f.pen().polygon(...bar(...area)), area);
};

const mathEqual: Draw = (f) => {
  const thick = f.share(0, SIGN_REACH);
  const gap = (f.h * f.share(1, 1 - 2 * thick)) / 2;
  const [dx, high] = [f.w * SIGN_REACH, f.h * thick];
  const [left, right] = [f.hc - dx, f.hc + dx];
  const pen = f.pen().polygon(...bar(left, f.vc - gap - high, right, f.vc - gap));
  return outline(pen.polygon(...bar(left, f.vc + gap, right, f.vc + gap + high)), [
    left,
    f.vc - gap - high,
    right,
    f.vc + gap + high,
  ]);
};

const mathDivide: Draw = (f) => {
  const thick = f.share(0, SIGN_REACH, 0.01);
  const dot = f.share(2, Math.min((0.7349 - thick) / 4, (SIGN_REACH * f.w) / (f.h || 1)), 0.01);
  const gap = f.share(1, 0.7349 - 4 * dot - thick);
  const [half, r] = [(f.h * thick) / 2, f.h * dot];
  const away = half + f.h * gap + r;
  const dx = f.w * SIGN_REACH;
  const pen = f
    .pen()
    .ellipse(f.hc, f.vc - away, r, r)
    .ellipse(f.hc, f.vc + away, r, r);
  const area: TextArea = [f.hc - dx, f.vc - half, f.hc + dx, f.vc + half];
  return outline(pen.polygon(...bar(...area)), area);
};

const mathMultiply: Draw = (f) => {
  const thick = f.ss * f.share(0, 0.51965);
  const slope = Math.atan2(f.h, f.w);
  const [sin, cos, tan] = [Math.sin(slope), Math.cos(slope), Math.tan(slope) || 1];
  const { hc, vc, w, h } = f;
  // From the end of an arm to its corners, half the thickness away on either side.
  const start = (Math.hypot(w, h) * (1 - 0.51965)) / 2;
  const [mx, my] = [cos * start, sin * start];
  const [ax, ay] = [mx - (sin * thick) / 2, my + (cos * thick) / 2];
  const [bx, by] = [mx + (sin * thick) / 2, my - (cos * thick) / 2];
  const notch = by + (hc - bx) * tan;
  const side = ax + (vc - ay) / tan;
  return outline(
    f.pen().polygon(
      ...([
        [ax, ay],
        [bx, by],
        [hc, notch],
        [w - bx, by],
        [w - ax, ay],
        [w - side, vc],
      ] as const),
      ...([
        [w - ax, h - ay],
        [w - bx, h - by],
        [hc, h - notch],
        [bx, h - by],
        [ax, h - ay],
        [side, vc],
      ] as const),
    ),
    [ax, by, w - ax, h - by],
  );
};

/** What makes a star of six or ten reach the left and right edges, which none of its tips points at. */
const wider = (degrees: number): readonly [number, number] => [1 / Math.cos(degrees * RADIANS), 1];

export const STARS = {
  star4: star(4),
  star5: star(5, REACH[5]),
  star6: star(6, wider(30)),
  star7: star(7, REACH[7]),
  star8: star(8),
  star10: star(10, wider(18)),
  star12: star(12),
  star16: star(16),
  star24: star(24),
  star32: star(32),
  irregularSeal1: burst(BURST, [4627, 6320, 16_702, 13_937]),
  irregularSeal2: burst(SLANTED_BURST, [5372, 6382, 14_640, 15_935]),
  ribbon,
  ribbon2: seenAs({ flipY: true }, ribbon),
  verticalScroll,
  horizontalScroll: seenAs({ swap: true }, verticalScroll),
  wave: waving(1),
  doubleWave: waving(2),
} satisfies Readonly<Record<string, Draw>>;

export const SIGNS = {
  mathPlus,
  mathMinus,
  mathMultiply,
  mathDivide,
  mathEqual,
} satisfies Readonly<Record<string, Draw>>;
