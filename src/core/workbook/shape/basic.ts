// SPDX-License-Identifier: MIT
/** Rectangles with other corners, polygons, and the plain figures. */
import {
  type Draw,
  type Frame,
  outline,
  type Pen,
  type Point,
  seenAs,
  type ShapeDrawing,
  type TextArea,
} from './pen';

const RADIANS = Math.PI / 180;
/** How far a corner of the text stays from that of a round one, as a share of its radius. */
export const ROUND_INSET = 1 - Math.SQRT1_2;

type Corner = readonly [size: number, cut: 'round' | 'snip'];

/** A rectangle whose corners (from the top left, clockwise) are rounded or cut off. */
export function withCorners(pen: Pen, w: number, h: number, corners: readonly Corner[]): Pen {
  const [[a, cutA], [b, cutB], [c, cutC], [d, cutD]] = corners;
  const turn = (size: number, cut: Corner[1], from: number, to: Point): void => {
    if (size > 0 && cut === 'round') pen.arc(size, size, from, 90);
    else if (size > 0) pen.line(to);
  };
  pen.move(0, a);
  turn(a, cutA, 180, [a, 0]);
  pen.line([w - b, 0]);
  turn(b, cutB, 270, [w, b]);
  pen.line([w, h - c]);
  turn(c, cutC, 0, [w - c, h]);
  pen.line([d, h]);
  turn(d, cutD, 90, [0, h - d]);
  return pen.close();
}

/** Rectangles with corners of two sizes: `sizes` says which handle (or none) sets each corner. */
const cornered =
  (
    cut: Corner[1] | readonly Corner[1][],
    handles: readonly [number | null, number | null, number | null, number | null],
  ): Draw =>
  (f) => {
    const sizes = handles.map((handle) => (handle === null ? 0 : f.ss * f.share(handle, 0.5)));
    const cuts = typeof cut === 'string' ? sizes.map(() => cut) : cut;
    const pen = withCorners(
      f.pen(),
      f.w,
      f.h,
      sizes.map((size, i): Corner => [size, cuts[i]]),
    );
    const inset = (i: number): number => sizes[i] * (cuts[i] === 'round' ? ROUND_INSET : 0.5);
    const [left, right] = [Math.max(inset(0), inset(3)), Math.max(inset(1), inset(2))];
    return outline(pen, [
      left,
      Math.max(inset(0), inset(1)),
      f.w - right,
      f.h - Math.max(inset(2), inset(3)),
    ]);
  };

export const rect: Draw = (f) =>
  outline(withCorners(f.pen(), f.w, f.h, new Array<Corner>(4).fill([0, 'snip'])));

/** The box in the middle of an ellipse that fills the frame. */
export const inEllipse = (f: Frame): TextArea => {
  const [dx, dy] = [f.hc * ROUND_INSET, f.vc * ROUND_INSET];
  return [dx, dy, f.w - dx, f.h - dy];
};

export const ellipse: Draw = (f) => outline(f.pen().ellipse(f.hc, f.vc, f.hc, f.vc), inEllipse(f));

const triangle: Draw = (f) => {
  const x = f.w * f.share(0);
  return outline(f.pen().polygon([0, f.h], [x, 0], [f.w, f.h]), [x / 2, f.vc, x / 2 + f.hc, f.h]);
};

const rtTriangle: Draw = (f) =>
  outline(f.pen().polygon([0, f.h], [0, 0], [f.w, f.h]), [
    f.w / 12,
    (f.h * 7) / 12,
    (f.w * 7) / 12,
    (f.h * 11) / 12,
  ]);

const parallelogram: Draw = (f) => {
  const most = f.most(f.w);
  const slant = f.share(0, most);
  const x = f.ss * slant;
  const inset = (1 + (5 * slant) / (most || 1)) / 12;
  return outline(f.pen().polygon([0, f.h], [x, 0], [f.w, 0], [f.w - x, f.h]), [
    f.w * inset,
    f.h * inset,
    f.w * (1 - inset),
    f.h * (1 - inset),
  ]);
};

const trapezoid: Draw = (f) => {
  const most = f.most(f.w, 0.5);
  const slant = f.share(0, most);
  const x = f.ss * slant;
  const inset = slant / (most || 1) / 3;
  return outline(f.pen().polygon([0, f.h], [x, 0], [f.w - x, 0], [f.w, f.h]), [
    f.w * inset,
    f.h * inset,
    f.w * (1 - inset),
    f.h,
  ]);
};

export const diamond: Draw = (f) =>
  outline(f.pen().polygon([0, f.vc], [f.hc, 0], [f.w, f.vc], [f.hc, f.h]), [
    f.w / 4,
    f.h / 4,
    (f.w * 3) / 4,
    (f.h * 3) / 4,
  ]);

/** The points of an ellipse at `angles`, wider and higher than the box by `wide` and `high` to reach its edges. */
export function around(f: Frame, angles: readonly number[], wide = 1, high = 1, radius = 1): Point[] {
  return angles.map((degrees) => [
    f.hc + f.hc * wide * radius * Math.cos(degrees * RADIANS),
    f.vc * high + f.vc * high * radius * Math.sin(degrees * RADIANS),
  ]);
}

/** The factors that make a polygon with a corner at the top reach all four edges, by its number of corners. */
export const REACH: Readonly<Record<number, readonly [wide: number, high: number]>> = {
  5: [1.05146, 1.10557],
  7: [1.02572, 1.0521],
};

const upright =
  (corners: 5 | 7): Draw =>
  (f) => {
    const points = around(
      f,
      Array.from({ length: corners }, (_, i) => -90 + (360 / corners) * i),
      ...REACH[corners],
    );
    const ys = points.map(([, y]) => y).sort((a, b) => a - b);
    const bottom = Math.max(...ys);
    if (corners === 5) {
      const [low, side] = [points[2], points[1]];
      const top = (side[1] * (low[0] - f.hc)) / (side[0] - f.hc || 1);
      return outline(f.pen().polygon(...points), [f.w - low[0], top, low[0], bottom]);
    }
    const [x, y] = points[1];
    return outline(f.pen().polygon(...points), [f.w - x, y, x, f.h - y]);
  };

const hexagon: Draw = (f) => {
  const most = f.most(f.w, 0.5);
  const slant = f.share(0, most);
  const x = f.ss * slant;
  const y = f.vc * (1 - 1.1547 * Math.sin(60 * RADIANS));
  // The text keeps to the slanted sides: closer to the edge the steeper they are.
  const steep = slant / (most || 1);
  const inset = (steep > 0.5 ? 4 + 6 * (steep - 0.5) : 2 + 4 * steep) / 24;
  return outline(
    f.pen().polygon([0, f.vc], [x, y], [f.w - x, y], [f.w, f.vc], [f.w - x, f.h - y], [x, f.h - y]),
    [f.w * inset, f.h * inset, f.w * (1 - inset), f.h * (1 - inset)],
  );
};

const octagon: Draw = (f) => {
  const cut = f.ss * f.share(0, 0.5);
  const pen = withCorners(f.pen(), f.w, f.h, new Array<Corner>(4).fill([cut, 'snip']));
  return outline(pen, [cut / 2, cut / 2, f.w - cut / 2, f.h - cut / 2]);
};

const decagon: Draw = (f) => {
  const points = around(
    f,
    Array.from({ length: 10 }, (_, i) => 180 + 36 * i),
  ).map(([x, y]): Point => [x, f.vc + (y - f.vc) * 1.05146]);
  const [x, y] = points[1];
  return outline(f.pen().polygon(...points), [x, y, f.w - x, f.h - y]);
};

const dodecagon: Draw = (f) => {
  const [a, b] = [2894 / 21_600, 7906 / 21_600];
  const at = [a, b, 1 - b, 1 - a];
  const corner = (i: number, j: number): Point => [f.w * [0, ...at, 1][i], f.h * [0, ...at, 1][j]];
  return outline(
    f
      .pen()
      .polygon(
        ...[corner(0, 2), corner(1, 1), corner(2, 0), corner(3, 0), corner(4, 1), corner(5, 2)],
        ...[corner(5, 3), corner(4, 4), corner(3, 5), corner(2, 5), corner(1, 4), corner(0, 3)],
      ),
    [f.w * a, f.h * a, f.w * (1 - a), f.h * (1 - a)],
  );
};

/** The way round from one angle to another, clockwise; the same angle is all the way round. */
const sweepTo = (from: number, to: number): number => (((to - from) % 360) + 360) % 360 || 360;

/** The point of the frame's own ellipse seen at `degrees`. */
export function onEllipse(degrees: number, cx: number, cy: number, rx: number, ry: number): Point {
  const at = Math.atan2(rx * Math.sin(degrees * RADIANS), ry * Math.cos(degrees * RADIANS));
  return [cx + rx * Math.cos(at), cy + ry * Math.sin(at)];
}

const pie: Draw = (f) => {
  const [from, to] = [f.angle(0), f.angle(1)];
  const [x, y] = onEllipse(from, f.hc, f.vc, f.hc, f.vc);
  const pen = f.pen().move(x, y).arc(f.hc, f.vc, from, sweepTo(from, to));
  return outline(pen.line([f.hc, f.vc]).close(), inEllipse(f));
};

const chord: Draw = (f) => {
  const [from, to] = [f.angle(0), f.angle(1)];
  const [x, y] = onEllipse(from, f.hc, f.vc, f.hc, f.vc);
  return outline(f.pen().move(x, y).arc(f.hc, f.vc, from, sweepTo(from, to)).close(), inEllipse(f));
};

/** Drawn as a line, filled as a slice. */
const arc: Draw = (f) => {
  const [from, to] = [f.angle(0), f.angle(1)];
  const [x, y] = onEllipse(from, f.hc, f.vc, f.hc, f.vc);
  const along = (): Pen => f.pen().move(x, y).arc(f.hc, f.vc, from, sweepTo(from, to));
  return {
    parts: [
      { d: along().line([f.hc, f.vc]).close().data, stroke: false },
      { d: along().data, fill: 'none' },
    ],
  };
};

const blockArc: Draw = (f) => {
  const [from, to] = [f.angle(0), f.angle(1)];
  const thick = f.ss * f.share(2, 0.5);
  const [rx, ry] = [f.hc - thick, f.vc - thick];
  const sweep = sweepTo(from, to);
  const [x, y] = onEllipse(from, f.hc, f.vc, f.hc, f.vc);
  const inner = onEllipse(to, f.hc, f.vc, rx, ry);
  const pen = f.pen().move(x, y).arc(f.hc, f.vc, from, sweep).line(inner);
  return outline(pen.arc(rx, ry, to, -sweep).close());
};

const donut: Draw = (f) => {
  const thick = f.ss * f.share(0, 0.5);
  const pen = f.pen().ellipse(f.hc, f.vc, f.hc, f.vc);
  return outline(pen.ellipse(f.hc, f.vc, f.hc - thick, f.vc - thick, true), inEllipse(f));
};

const noSmoking: Draw = (f) => {
  const thick = f.ss * f.share(0, 0.5);
  const [rx, ry] = [Math.max(0, f.hc - thick), Math.max(0, f.vc - thick)];
  const pen = f.pen().ellipse(f.hc, f.vc, f.hc, f.vc);
  // Two halves of the inside, on both sides of a bar as thick as the ring.
  const across = Math.atan2(f.h, f.w);
  const reach = (angle: number): number =>
    (rx * ry) / (Math.hypot(ry * Math.cos(angle), rx * Math.sin(angle)) || 1);
  const half = Math.atan2(thick / 2, reach(across));
  for (const turn of [0, 180]) {
    const from = (across - half) / RADIANS + turn;
    const [x, y] = onEllipse(from, f.hc, f.vc, rx, ry);
    pen
      .move(x, y)
      .arc(rx, ry, from, -180 + (2 * half) / RADIANS)
      .close();
  }
  return outline(pen, inEllipse(f));
};

const teardrop: Draw = (f) => {
  const reach = f.share(0, 2);
  const [x, y] = [f.hc + f.hc * reach, f.vc - f.vc * reach];
  const pen = f
    .pen()
    .move(0, f.vc)
    .arc(f.hc, f.vc, 180, 90)
    .bend([(f.hc + x) / 2, 0], [x, y])
    .bend([f.w, (f.vc + y) / 2], [f.w, f.vc]);
  return outline(pen.arc(f.hc, f.vc, 0, 180).close(), inEllipse(f));
};

const frame: Draw = (f) => {
  const x = f.ss * f.share(0, 0.5);
  const pen = f.pen().polygon([0, 0], [f.w, 0], [f.w, f.h], [0, f.h]);
  return outline(pen.polygon([x, x], [x, f.h - x], [f.w - x, f.h - x], [f.w - x, x]), [
    x,
    x,
    f.w - x,
    f.h - x,
  ]);
};

const halfFrame: Draw = (f) => {
  const x = f.ss * f.share(1, f.most(f.w));
  const y = f.ss * f.share(0, f.most(f.h - (f.h * x) / (f.w || 1)));
  const [dx, dy] = [(y * f.w) / (f.h || 1), (x * f.h) / (f.w || 1)];
  return outline(f.pen().polygon([0, 0], [f.w, 0], [f.w - dx, y], [x, y], [x, f.h - dy], [0, f.h]), [
    0,
    0,
    (f.w - dx + f.w) / 2,
    y,
  ]);
};

const corner: Draw = (f) => {
  const x = f.ss * f.share(1, f.most(f.w));
  const y = f.h - f.ss * f.share(0, f.most(f.h));
  return outline(f.pen().polygon([0, 0], [x, 0], [x, y], [f.w, y], [f.w, f.h], [0, f.h]), [0, y, f.w, f.h]);
};

const diagStripe: Draw = (f) => {
  const at = f.share(0);
  return outline(f.pen().polygon([0, f.h * at], [f.w * at, 0], [f.w, 0], [0, f.h]), [
    0,
    0,
    (f.w * at + f.w) / 2,
    (f.h * at + f.h) / 2,
  ]);
};

const plus: Draw = (f) => {
  const a = f.ss * f.share(0, 0.5);
  const [x, y] = [f.w - a, f.h - a];
  const pen = f.pen().polygon(
    ...([
      [0, a],
      [a, a],
      [a, 0],
      [x, 0],
      [x, a],
      [f.w, a],
    ] as const),
    ...([
      [f.w, y],
      [x, y],
      [x, f.h],
      [a, f.h],
      [a, y],
      [0, y],
    ] as const),
  );
  return outline(pen, f.w < f.h ? [0, a, f.w, y] : [a, 0, x, f.h]);
};

const plaque: Draw = (f) => {
  const r = f.ss * f.share(0, 0.5);
  const pen = f
    .pen()
    .move(0, r)
    .arc(r, r, 90, -90)
    .line([f.w - r, 0])
    .arc(r, r, 180, -90);
  pen
    .line([f.w, f.h - r])
    .arc(r, r, 270, -90)
    .line([r, f.h])
    .arc(r, r, 0, -90);
  const inset = r * Math.SQRT1_2;
  return outline(pen.close(), [inset, inset, f.w - inset, f.h - inset]);
};

const heart: Draw = (f) => {
  const [far, near] = [(f.w * 49) / 48, (f.w * 10) / 48];
  const [top, dip] = [-f.h / 3, f.h / 4];
  const pen = f
    .pen()
    .move(f.hc, dip)
    .curve([f.hc + near, top], [f.hc + far, dip], [f.hc, f.h])
    .curve([f.hc - far, dip], [f.hc - near, top], [f.hc, dip]);
  return outline(pen.close(), [f.w / 6, f.h / 4, (f.w * 5) / 6, (f.h * 2) / 3]);
};

/** Points on a grid of `size` as those of the frame. */
export const onGrid = (f: Frame, size: number, points: ReadonlyArray<Point>): Point[] =>
  points.map(([x, y]) => [(f.w * x) / size, (f.h * y) / size]);

const BOLT = [
  ...([
    [8472, 0],
    [12860, 6080],
    [11050, 6797],
    [16577, 12007],
    [14767, 12877],
    [21600, 21600],
  ] as const),
  ...([
    [10012, 14915],
    [12222, 13987],
    [5022, 9705],
    [7602, 8382],
    [0, 3890],
  ] as const),
];
const lightningBolt: Draw = (f) =>
  outline(f.pen().polygon(...onGrid(f, 21_600, BOLT)), [
    (f.w * 8757) / 21_600,
    (f.h * 7437) / 21_600,
    (f.w * 13917) / 21_600,
    (f.h * 14277) / 21_600,
  ]);

const sun: Draw = (f) => {
  const size = f.share(0, 0.46875, 0.125);
  const room = 0.5 - size;
  const base = 0.5 - 0.75 * (0.5 - room * Math.cos(22.5 * RADIANS));
  const half = 0.375 - 0.75 * (0.5 - room * Math.sin(22.5 * RADIANS));
  const pen = f.pen();
  for (let ray = 0; ray < 8; ray += 1) {
    const [cos, sin] = [Math.cos(ray * 45 * RADIANS), Math.sin(ray * 45 * RADIANS)];
    const at = (x: number, y: number): Point => [
      f.w * (0.5 + x * cos - y * sin),
      f.h * (0.5 + x * sin + y * cos),
    ];
    pen.polygon(at(0.5, 0), at(base, half), at(base, -half));
  }
  pen.ellipse(f.hc, f.vc, f.w * room, f.h * room);
  const inset = 0.5 - room * Math.SQRT1_2;
  return outline(pen, [f.w * inset, f.h * inset, f.w * (1 - inset), f.h * (1 - inset)]);
};

const moon: Draw = (f) => {
  const size = f.share(0, 0.875);
  // The inside is part of an ellipse too: the one through both tips and the point the handle is at.
  const deep = 1 - size;
  const radius = (deep * deep + 1) / (2 * deep);
  const [rx, ry] = [f.w * radius, f.vc * radius];
  const tip = Math.asin(Math.min(1, 1 / radius));
  // Angles as they are seen, not those of the circle the ellipse was.
  const seen = Math.atan2(ry * Math.sin(tip), rx * Math.cos(tip)) / RADIANS;
  const pen = f.pen().move(f.w, f.h).arc(f.w, f.vc, 90, 180);
  pen.arc(rx, ry, 180 + seen, -2 * seen).close();
  const inset = f.vc * (1 - Math.sqrt(Math.max(0, 1 - (1 - size / 2) ** 2)));
  return outline(pen, [(f.w * size) / 4, inset, f.w * size, f.h - inset]);
};

const smileyFace: Draw = (f) => {
  const curl = f.share(0, 0.04653, -0.04653) * f.h;
  const grid = 21_600;
  const eyes = f.pen();
  for (const x of [6215 + 1125, 13_135 + 1125]) {
    eyes.ellipse((f.w * x) / grid, (f.h * 7570) / grid, (f.w * 1125) / grid, (f.h * 1125) / grid);
  }
  const mouth = (f.h * 16_515) / grid;
  const smile = f.pen().move((f.w * 4969) / grid, mouth - curl);
  smile.bend([f.hc, mouth + 3 * curl], [(f.w * 16_640) / grid, mouth - curl]);
  const face = (): string => f.pen().ellipse(f.hc, f.vc, f.hc, f.vc).data;
  return {
    parts: [
      { d: face(), stroke: false },
      { d: eyes.data, fill: 'darkenLess' },
      { d: smile.data, fill: 'none' },
      { d: face(), fill: 'none' },
    ],
    text: inEllipse(f),
  };
};

const can: Draw = (f) => {
  const y = (f.ss * f.share(0, f.most(f.h, 0.5))) / 2;
  const body = (): Pen =>
    f
      .pen()
      .move(0, y)
      .arc(f.hc, y, 180, -180)
      .line([f.w, f.h - y])
      .arc(f.hc, y, 0, 180)
      .close();
  return {
    parts: [
      { d: body().data, stroke: false },
      { d: f.pen().ellipse(f.hc, y, f.hc, y).data, fill: 'lighten', stroke: false },
      {
        d: f
          .pen()
          .move(f.w, y)
          .arc(f.hc, y, 0, 180)
          .arc(f.hc, y, 180, 180)
          .line([f.w, f.h - y])
          .arc(f.hc, y, 0, 180)
          .line([0, y]).data,
        fill: 'none',
      },
    ],
    text: [0, 2 * y, f.w, f.h - y],
  };
};

const cube: Draw = (f) => {
  const deep = f.ss * f.share(0);
  const [x, y] = [f.w - deep, f.h - deep];
  const front = [
    [0, deep],
    [x, deep],
    [x, f.h],
    [0, f.h],
  ] as const;
  return {
    parts: [
      { d: f.pen().polygon(...front).data, stroke: false },
      {
        d: f.pen().polygon([x, deep], [f.w, 0], [f.w, y], [x, f.h]).data,
        fill: 'darkenLess',
        stroke: false,
      },
      {
        d: f.pen().polygon([0, deep], [deep, 0], [f.w, 0], [x, deep]).data,
        fill: 'lightenLess',
        stroke: false,
      },
      {
        d: f
          .pen()
          .polygon([0, deep], [deep, 0], [f.w, 0], [f.w, y], [x, f.h], [0, f.h])
          .move(0, deep)
          .line([x, deep], [f.w, 0])
          .move(x, deep)
          .line([x, f.h]).data,
        fill: 'none',
      },
    ],
    text: [0, deep, x, f.h],
  };
};

const bevel: Draw = (f) => {
  const a = f.ss * f.share(0, 0.5);
  const [x, y] = [f.w - a, f.h - a];
  const side = (fill: 'lighten' | 'lightenLess' | 'darken' | 'darkenLess', ...points: Point[]) =>
    ({ d: f.pen().polygon(...points).data, fill, stroke: false }) as const;
  const lines = f.pen().polygon([0, 0], [f.w, 0], [f.w, f.h], [0, f.h]);
  lines.polygon([a, a], [a, y], [x, y], [x, a]);
  lines
    .move(0, 0)
    .line([a, a])
    .move(0, f.h)
    .line([a, y])
    .move(f.w, f.h)
    .line([x, y])
    .move(f.w, 0)
    .line([x, a]);
  return {
    parts: [
      { d: f.pen().polygon([a, a], [x, a], [x, y], [a, y]).data, stroke: false },
      side('lightenLess', [0, 0], [f.w, 0], [x, a], [a, a]),
      side('darkenLess', [0, f.h], [a, y], [x, y], [f.w, f.h]),
      side('lighten', [0, 0], [a, a], [a, y], [0, f.h]),
      side('darken', [f.w, 0], [f.w, f.h], [x, y], [x, a]),
      { d: lines.data, fill: 'none' },
    ],
    text: [a, a, x, y],
  };
};

const foldedCorner: Draw = (f) => {
  const fold = f.ss * f.share(0, 0.5);
  const [x, y] = [f.w - fold, f.h - fold];
  const tip: Point = [x + fold / 5, y + fold / 5];
  return {
    parts: [
      { d: f.pen().polygon([0, 0], [f.w, 0], [f.w, y], [x, f.h], [0, f.h]).data, stroke: false },
      { d: f.pen().polygon([x, f.h], tip, [f.w, y]).data, fill: 'darkenLess', stroke: false },
      {
        d: f.pen().move(x, f.h).line(tip, [f.w, y], [x, f.h], [0, f.h], [0, 0], [f.w, 0], [f.w, y]).data,
        fill: 'none',
      },
    ],
    text: [0, 0, f.w, y],
  };
};

/** Bracket and brace shapes: drawn as open lines, filled up to the side they open to. */
const opened = (pen: Pen, filled: Pen, text: TextArea): ShapeDrawing => ({
  parts: [
    { d: filled.close().data, stroke: false },
    { d: pen.data, fill: 'none' },
  ],
  text,
});

const leftBracket: Draw = (f) => {
  const r = f.ss * f.share(0, f.most(f.h, 0.5));
  const along = (): Pen => f.pen().move(f.w, f.h).arc(f.w, r, 90, 90).line([0, r]).arc(f.w, r, 180, 90);
  return opened(along(), along(), [f.w * ROUND_INSET, r * ROUND_INSET, f.w, f.h - r * ROUND_INSET]);
};

const leftBrace: Draw = (f) => {
  const at = f.share(1);
  const r = f.ss * f.share(0, f.most(f.h, Math.min(at, 1 - at) / 2));
  const y = f.h * at;
  const along = (): Pen => {
    const pen = f
      .pen()
      .move(f.w, f.h)
      .arc(f.hc, r, 90, 90)
      .line([f.hc, y + r]);
    return pen.arc(f.hc, r, 0, -90).arc(f.hc, r, 90, -90).line([f.hc, r]).arc(f.hc, r, 180, 90);
  };
  const inset = f.hc * ROUND_INSET;
  return opened(along(), along(), [f.hc + inset, r * ROUND_INSET, f.w, f.h - r * ROUND_INSET]);
};

const bracketPair: Draw = (f) => {
  const r = f.ss * f.share(0, 0.5);
  const pen = f.pen().move(r, f.h).arc(r, r, 90, 90).line([0, r]).arc(r, r, 180, 90);
  pen
    .move(f.w - r, 0)
    .arc(r, r, 270, 90)
    .line([f.w, f.h - r])
    .arc(r, r, 0, 90);
  const all = withCorners(f.pen(), f.w, f.h, new Array<Corner>(4).fill([r, 'round']));
  const inset = r * ROUND_INSET;
  return opened(pen, all, [inset, inset, f.w - inset, f.h - inset]);
};

const bracePair: Draw = (f) => {
  const r = f.ss * f.share(0, 0.25);
  const x = f.w - r;
  const left = (pen: Pen): Pen =>
    pen
      .arc(r, r, 90, 90)
      .line([r, f.vc + r])
      .arc(r, r, 0, -90)
      .arc(r, r, 90, -90)
      .line([r, r])
      .arc(r, r, 180, 90);
  const right = (pen: Pen): Pen =>
    pen
      .arc(r, r, 270, 90)
      .line([x, f.vc - r])
      .arc(r, r, 180, -90)
      .arc(r, r, 270, -90)
      .line([x, f.h - r])
      .arc(r, r, 0, 90);
  const open = left(f.pen().move(2 * r, f.h));
  right(open.move(f.w - 2 * r, 0));
  const filled = right(left(f.pen().move(2 * r, f.h)).line([f.w - 2 * r, 0]));
  const inset = r + r * ROUND_INSET;
  return opened(open, filled, [inset, r * ROUND_INSET, f.w - inset, f.h - r * ROUND_INSET]);
};

/** Rectangles with other corners. */
export const RECTANGLES = {
  roundRect: cornered('round', [0, 0, 0, 0]),
  round1Rect: cornered('round', [null, 0, null, null]),
  round2SameRect: cornered('round', [0, 0, 1, 1]),
  round2DiagRect: cornered('round', [0, 1, 0, 1]),
  snip1Rect: cornered('snip', [null, 0, null, null]),
  snip2SameRect: cornered('snip', [0, 0, 1, 1]),
  snip2DiagRect: cornered('snip', [0, 1, 0, 1]),
  snipRoundRect: cornered(['round', 'snip', 'snip', 'snip'], [0, 1, null, null]),
} satisfies Readonly<Record<string, Draw>>;

/** Polygons, parts of circles, solid bodies and the other plain figures. */
export const FIGURES = {
  triangle,
  rtTriangle,
  parallelogram,
  trapezoid,
  diamond,
  pentagon: upright(5),
  hexagon,
  heptagon: upright(7),
  octagon,
  decagon,
  dodecagon,
  pie,
  chord,
  teardrop,
  frame,
  halfFrame,
  corner,
  diagStripe,
  plus,
  plaque,
  can,
  cube,
  bevel,
  donut,
  noSmoking,
  blockArc,
  foldedCorner,
  smileyFace,
  heart,
  lightningBolt,
  sun,
  moon,
  arc,
  bracketPair,
  bracePair,
  leftBracket,
  rightBracket: seenAs({ flipX: true }, leftBracket),
  leftBrace,
  rightBrace: seenAs({ flipX: true }, leftBrace),
} satisfies Readonly<Record<string, Draw>>;
