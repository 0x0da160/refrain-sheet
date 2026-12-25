// SPDX-License-Identifier: MIT
/** Speech balloons and boxes with a line that leads to what they are about. */
import { inEllipse, onEllipse, rect, ROUND_INSET } from './basic';
import { type Draw, type Frame, outline, type Pen, type Point, type ShapePart } from './pen';

const RADIANS = Math.PI / 180;

/** Where a balloon points: handles 0 and 1 are how far that is from the middle. */
const tipOf = (f: Frame): Point => [
  f.hc + f.w * f.share(0, Infinity, -Infinity),
  f.vc + f.h * f.share(1, Infinity, -Infinity),
];

/** A rectangle with corners of radius `r`, pulled out to the point on the side that faces it. */
function balloon(f: Frame, r: number): Pen {
  const { w, h } = f;
  const [x, y] = tipOf(f);
  const [dx, dy] = [x - f.hc, y - f.vc];
  const upright = Math.abs(dy) * w > Math.abs(dx) * h;
  // The foot takes a quarter of the side, on the half of it the point is on.
  const foot = (size: number, away: number): readonly [number, number] =>
    away > 0 ? [(size * 7) / 12, (size * 10) / 12] : [size / 6, (size * 5) / 12];
  const [left, right] = foot(w, dx);
  const [top, bottom] = foot(h, dy);
  const pen = f.pen().move(0, r);
  const round = (from: number): void => {
    if (r > 0) pen.arc(r, r, from, 90);
  };
  round(180);
  if (upright && dy < 0) pen.line([left, 0], [x, y], [right, 0]);
  pen.line([w - r, 0]);
  round(270);
  if (!upright && dx > 0) pen.line([w, top], [x, y], [w, bottom]);
  pen.line([w, h - r]);
  round(0);
  if (upright && dy >= 0) pen.line([right, h], [x, y], [left, h]);
  pen.line([r, h]);
  round(90);
  if (!upright && dx <= 0) pen.line([0, bottom], [x, y], [0, top]);
  return pen.close();
}

const wedgeRectCallout: Draw = (f) => outline(balloon(f, 0));

const wedgeRoundRectCallout: Draw = (f) => {
  const r = f.ss * f.share(2, 0.5);
  const inset = r * ROUND_INSET;
  return outline(balloon(f, r), [inset, inset, f.w - inset, f.h - inset]);
};

const wedgeEllipseCallout: Draw = (f) => {
  const [x, y] = tipOf(f);
  const toward = Math.atan2((y - f.vc) * f.w, (x - f.hc) * f.h) / RADIANS;
  // The foot takes 22 degrees of the circle the ellipse was.
  const at = (degrees: number): Point => [
    f.hc + f.hc * Math.cos(degrees * RADIANS),
    f.vc + f.vc * Math.sin(degrees * RADIANS),
  ];
  const seen = (degrees: number): number => {
    const [px, py] = at(degrees);
    return Math.atan2(py - f.vc, px - f.hc) / RADIANS;
  };
  const [from, to] = [seen(toward + 11), seen(toward - 11)];
  const [px, py] = at(toward + 11);
  const pen = f.pen().move(x, y).line([px, py]);
  return outline(pen.arc(f.hc, f.vc, from, (to - from + 720) % 360 || 360).close(), inEllipse(f));
};

/** The puffs of a cloud on a grid of 43200: the radii of each, the angle it starts at and how far it runs. */
const PUFFS = [
  [6753, 9190, -11_429_249, 7_426_832],
  [5333, 7267, -8_646_143, 5_396_714],
  [4365, 5945, -8_748_475, 5_983_381],
  [4857, 6595, -7_859_164, 7_034_504],
  [5333, 7273, -4_722_533, 6_541_615],
  [6775, 9220, -2_776_035, 7_816_140],
  [5785, 7867, 37_501, 6_842_000],
  [6752, 9215, 1_347_096, 6_910_353],
  [7720, 10_543, 3_974_558, 4_542_661],
  [4360, 5918, -16_496_525, 8_804_134],
  [4345, 5945, -14_809_710, 9_151_131],
] as const;
/** Where the lines inside the cloud start, and the same of each. */
const FOLDS = [
  [4693, 26_177, 4345, 5945, 5_204_520, 1_585_770],
  [6928, 34_899, 4360, 5918, 4_416_628, 686_848],
  [16_478, 39_090, 6752, 9215, 8_257_449, 844_866],
  [28_827, 34_751, 6752, 9215, 387_196, 959_901],
  [34_129, 22_954, 5785, 7867, -4_217_541, 4_255_042],
  [41_798, 15_354, 5333, 7273, 1_819_082, 1_665_090],
  [38_324, 5426, 4857, 6595, -824_660, 891_534],
  [29_078, 3952, 4857, 6595, -8_950_887, 1_091_722],
  [22_141, 4720, 4365, 5945, -9_809_656, 1_061_181],
  [14_000, 5192, 6753, 9190, -4_002_417, 739_161],
  [4127, 15_789, 6753, 9190, 9_459_261, 711_490],
] as const;

const cloudParts = (f: Frame): ShapePart[] => {
  const [sx, sy] = [f.w / 43_200, f.h / 43_200];
  const puffs = f.pen().move(3900 * sx, 14_370 * sy);
  for (const [rx, ry, from, sweep] of PUFFS) {
    puffs.arc(rx * sx, ry * sy, from / 60_000, sweep / 60_000, [rx, ry]);
  }
  const folds = f.pen();
  for (const [x, y, rx, ry, from, sweep] of FOLDS) {
    folds.move(x * sx, y * sy).arc(rx * sx, ry * sy, from / 60_000, sweep / 60_000, [rx, ry]);
  }
  return [{ d: puffs.close().data }, { d: folds.data, fill: 'none' }];
};

const inCloud = (f: Frame): readonly [number, number, number, number] => [
  (f.w * 2977) / 21_600,
  (f.h * 3262) / 21_600,
  (f.w * 17_087) / 21_600,
  (f.h * 17_337) / 21_600,
];

export const cloud: Draw = (f) => ({ parts: cloudParts(f), text: inCloud(f) });

/** A cloud with three bubbles that shrink towards the point. */
const cloudCallout: Draw = (f) => {
  const [x, y] = tipOf(f);
  const [dx, dy] = [f.hc - x, f.vc - y];
  const length = Math.hypot(dx, dy);
  const bubbles = f.pen();
  const size = f.ss / 21_600;
  bubbles.ellipse(x, y, 600 * size, 600 * size);
  if (length > 0) {
    // From the bubble at the point to the edge of the cloud, two more in between.
    const [ex, ey] = onEllipse(Math.atan2(-dy, -dx) / RADIANS, f.hc, f.vc, f.hc, f.vc);
    const room = Math.max(0, Math.hypot(ex - x, ey - y) - 6600 * size);
    const along = (far: number): Point => [x + (dx * far) / length, y + (dy * far) / length];
    if (Math.hypot(dx, dy) > Math.hypot(ex - f.hc, ey - f.vc)) {
      const [ax, ay] = along(room / 3 + 1800 * size);
      const [bx, by] = along((room * 2) / 3 + 4800 * size);
      bubbles.ellipse(ax, ay, 1200 * size, 1200 * size).ellipse(bx, by, 1800 * size, 1800 * size);
    }
  }
  return { parts: [...cloudParts(f), { d: bubbles.data }], text: inCloud(f) };
};

/** A box with a line of `points` corners, each given by two handles: how far down, and how far across. */
const leading =
  (points: number, { boxed, barred }: { boxed: boolean; barred: boolean }): Draw =>
  (f) => {
    const at = (i: number): Point => [
      f.w * f.share(2 * i + 1, Infinity, -Infinity),
      f.h * f.share(2 * i, Infinity, -Infinity),
    ];
    const line = f.pen();
    if (barred) {
      const [x] = at(0);
      line.move(x, 0).line([x, f.h]);
    }
    const all = Array.from({ length: points }, (_, i) => at(i));
    line.move(...all[0]).line(...all.slice(1));
    const [box] = rect(f).parts;
    return { parts: [boxed ? box : { ...box, stroke: false }, { d: line.data, fill: 'none' }] };
  };

const LEADS = {
  borderCallout: { boxed: true, barred: false },
  accentCallout: { boxed: false, barred: true },
  callout: { boxed: false, barred: false },
  accentBorderCallout: { boxed: true, barred: true },
};

export const CALLOUTS = {
  wedgeRectCallout,
  wedgeRoundRectCallout,
  wedgeEllipseCallout,
  cloudCallout,
  borderCallout1: leading(2, LEADS.borderCallout),
  borderCallout2: leading(3, LEADS.borderCallout),
  borderCallout3: leading(4, LEADS.borderCallout),
  accentCallout1: leading(2, LEADS.accentCallout),
  accentCallout2: leading(3, LEADS.accentCallout),
  accentCallout3: leading(4, LEADS.accentCallout),
  callout1: leading(2, LEADS.callout),
  callout2: leading(3, LEADS.callout),
  callout3: leading(4, LEADS.callout),
  accentBorderCallout1: leading(2, LEADS.accentBorderCallout),
  accentBorderCallout2: leading(3, LEADS.accentBorderCallout),
  accentBorderCallout3: leading(4, LEADS.accentBorderCallout),
} satisfies Readonly<Record<string, Draw>>;
