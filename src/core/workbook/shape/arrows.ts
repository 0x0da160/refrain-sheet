// SPDX-License-Identifier: MIT
/** Block arrows, and boxes with arrows on them. */
import { type Draw, type Frame, outline, type Point, seenAs, type ShapeDrawing } from './pen';

const RADIANS = Math.PI / 180;

const rightArrow: Draw = (f) => {
  const head = f.ss * f.share(1, f.most(f.w));
  const half = (f.h * f.share(0)) / 2;
  const [x, top, bottom] = [f.w - head, f.vc - half, f.vc + half];
  return outline(
    f.pen().polygon([0, top], [x, top], [x, 0], [f.w, f.vc], [x, f.h], [x, bottom], [0, bottom]),
    [0, top, x + (top === 0 ? 0 : (half * head) / (f.vc || 1)), bottom],
  );
};

const leftRightArrow: Draw = (f) => {
  const head = f.ss * f.share(1, f.most(f.w, 0.5));
  const half = (f.h * f.share(0)) / 2;
  const [x, top, bottom] = [f.w - head, f.vc - half, f.vc + half];
  const within = (half * head) / (f.vc || 1);
  return outline(
    f.pen().polygon(
      ...([
        [0, f.vc],
        [head, 0],
        [head, top],
        [x, top],
        [x, 0],
      ] as const),
      ...([
        [f.w, f.vc],
        [x, f.h],
        [x, bottom],
        [head, bottom],
        [head, f.h],
      ] as const),
    ),
    [head - within, top, x + within, bottom],
  );
};

/** A head and its shaft: half the shaft's width, half the head's, and the head's length. */
interface HeadSizes {
  shaft: number;
  half: number;
  head: number;
}

/** The sizes of arrows whose heads are at most as wide as `widest` says to each side, and whose shaft fits the head. */
function headSizes(f: Frame, widest: number, longest: (head: number) => number): HeadSizes {
  const half = f.share(1, widest);
  const shaft = f.share(0, 2 * half);
  return { shaft: (f.ss * shaft) / 2, half: f.ss * half, head: f.ss * f.share(2, longest(2 * half)) };
}

const quadArrow: Draw = (f) => {
  const { shaft, half, head } = headSizes(f, 0.5, (wide) => (1 - wide) / 2);
  const { hc, vc, w, h } = f;
  return outline(
    f.pen().polygon(
      ...([
        [0, vc],
        [head, vc - half],
        [head, vc - shaft],
        [hc - shaft, vc - shaft],
      ] as const),
      ...([
        [hc - shaft, head],
        [hc - half, head],
        [hc, 0],
        [hc + half, head],
        [hc + shaft, head],
      ] as const),
      ...([
        [hc + shaft, vc - shaft],
        [w - head, vc - shaft],
        [w - head, vc - half],
        [w, vc],
      ] as const),
      ...([
        [w - head, vc + half],
        [w - head, vc + shaft],
        [hc + shaft, vc + shaft],
      ] as const),
      ...([
        [hc + shaft, h - head],
        [hc + half, h - head],
        [hc, h],
        [hc - half, h - head],
      ] as const),
      ...([
        [hc - shaft, h - head],
        [hc - shaft, vc + shaft],
        [head, vc + shaft],
        [head, vc + half],
      ] as const),
    ),
    [(shaft * head) / (half || 1), vc - shaft, w - (shaft * head) / (half || 1), vc + shaft],
  );
};

const leftRightUpArrow: Draw = (f) => {
  const { shaft, half, head } = headSizes(f, 0.5, (wide) => (1 - wide) / 2);
  const { hc, w, h } = f;
  const y = h - half;
  return outline(
    f.pen().polygon(
      ...([
        [0, y],
        [head, y - half],
        [head, y - shaft],
        [hc - shaft, y - shaft],
        [hc - shaft, head],
      ] as const),
      ...([
        [hc - half, head],
        [hc, 0],
        [hc + half, head],
        [hc + shaft, head],
      ] as const),
      ...([
        [hc + shaft, y - shaft],
        [w - head, y - shaft],
        [w - head, y - half],
        [w, y],
      ] as const),
      ...([
        [w - head, h],
        [w - head, y + shaft],
        [head, y + shaft],
        [head, h],
      ] as const),
    ),
    [(shaft * head) / (half || 1), y - shaft, w - (shaft * head) / (half || 1), y + shaft],
  );
};

const leftUpArrow: Draw = (f) => {
  const { shaft, half, head } = headSizes(f, 0.5, (wide) => 1 - wide);
  const { w, h } = f;
  const [x, y] = [w - half, h - half];
  return outline(
    f.pen().polygon(
      ...([
        [0, y],
        [head, y - half],
        [head, y - shaft],
        [x - shaft, y - shaft],
        [x - shaft, head],
      ] as const),
      ...([
        [x - half, head],
        [x, 0],
        [w, head],
        [x + shaft, head],
        [x + shaft, y + shaft],
      ] as const),
      ...([
        [head, y + shaft],
        [head, h],
      ] as const),
    ),
    [(shaft * head) / (half || 1), y - shaft, x + shaft, y + shaft],
  );
};

const bentUpArrow: Draw = (f) => {
  const thick = f.ss * f.share(0, 0.5);
  const half = f.ss * f.share(1, 0.5);
  const head = f.ss * f.share(2, 0.5);
  const { w, h } = f;
  const [x, y] = [w - half, h - thick];
  const [left, right] = [x - thick / 2, x + thick / 2];
  return outline(
    f.pen().polygon(
      ...([
        [0, y],
        [left, y],
        [left, head],
        [x - half, head],
        [x, 0],
      ] as const),
      ...([
        [w, head],
        [right, head],
        [right, h],
        [0, h],
      ] as const),
    ),
    [0, y, right, h],
  );
};

const bentArrow: Draw = (f) => {
  const { shaft, half, head } = headSizes(f, 0.5, () => 0.5);
  const thick = 2 * shaft;
  const { w, h } = f;
  const top = half - shaft;
  const x = w - head;
  const outer = f.ss * f.share(3, f.most(Math.min(x, h - top)));
  const inner = Math.max(0, outer - thick);
  const pen = f
    .pen()
    .move(0, h)
    .line([0, top + outer])
    .arc(outer, outer, 180, 90);
  pen.line([x, top], [x, 0], [w, half], [x, 2 * half], [x, top + thick], [thick + inner, top + thick]);
  return outline(pen.arc(inner, inner, 270, -90).line([thick, h]).close());
};

const uturnArrow: Draw = (f) => {
  const { w, h } = f;
  const half = f.share(1, 0.25);
  const own = f.share(0, 2 * half);
  const long = f.share(2, f.most(h - f.ss * own));
  const end = h * f.share(4, 1, (f.ss * (own + long)) / (h || 1));
  const [thick, head] = [f.ss * own, f.ss * long];
  const aside = f.ss * half - thick / 2;
  const y = end - head;
  const right = w - aside;
  const outer = f.ss * f.share(3, f.most(Math.min(right / 2, y)));
  const inner = Math.max(0, outer - thick);
  const [tip, left] = [w - f.ss * half, right - thick];
  const pen = f.pen().move(0, h).line([0, outer]).arc(outer, outer, 180, 90);
  pen
    .line([right - outer, 0])
    .arc(outer, outer, 270, 90)
    .line([right, y], [w, y], [tip, end]);
  pen.line([w - 2 * f.ss * half, y], [left, y], [left, thick + inner]).arc(inner, inner, 0, -90);
  return outline(
    pen
      .line([thick + inner, thick])
      .arc(inner, inner, 270, -90)
      .line([thick, h])
      .close(),
  );
};

const stripedRightArrow: Draw = (f) => {
  const head = f.ss * f.share(1, f.most(f.w, 0.84375));
  const half = (f.h * f.share(0)) / 2;
  const [x, top, bottom] = [f.w - head, f.vc - half, f.vc + half];
  const strip = (from: number, to: number): Point[] => [
    [from, top],
    [to, top],
    [to, bottom],
    [from, bottom],
  ];
  const start = (f.ss * 5) / 32;
  const pen = f
    .pen()
    .polygon(...strip(0, f.ss / 32))
    .polygon(...strip(f.ss / 16, f.ss / 8));
  pen.polygon([start, top], [x, top], [x, 0], [f.w, f.vc], [x, f.h], [x, bottom], [start, bottom]);
  return outline(pen, [start, top, x + (half * head) / (f.vc || 1), bottom]);
};

const notchedRightArrow: Draw = (f) => {
  const head = f.ss * f.share(1, f.most(f.w));
  const half = (f.h * f.share(0)) / 2;
  const [x, top, bottom] = [f.w - head, f.vc - half, f.vc + half];
  const notch = (half * head) / (f.vc || 1);
  return outline(
    f.pen().polygon(
      ...([
        [0, top],
        [x, top],
        [x, 0],
        [f.w, f.vc],
        [x, f.h],
        [x, bottom],
        [0, bottom],
        [notch, f.vc],
      ] as const),
    ),
    [notch, top, x + notch, bottom],
  );
};

const homePlate: Draw = (f) => {
  const x = f.w - f.ss * f.share(0, f.most(f.w));
  return outline(f.pen().polygon([0, 0], [x, 0], [f.w, f.vc], [x, f.h], [0, f.h]), [
    0,
    0,
    (x + f.w) / 2,
    f.h,
  ]);
};

const chevron: Draw = (f) => {
  const deep = f.ss * f.share(0, f.most(f.w));
  const x = f.w - deep;
  return outline(
    f.pen().polygon([0, 0], [x, 0], [f.w, f.vc], [x, f.h], [0, f.h], [deep, f.vc]),
    x > deep ? [deep, 0, x, f.h] : undefined,
  );
};

/** The points of an arrow out of a box, from the box to the box around the tip; along `x`, across `y`. */
const spike = (x: number, y: number, tip: number, head: number, { shaft, half }: HeadSizes): Point[] => {
  const back = tip - Math.sign(tip - x) * head;
  return [
    [x, y - shaft],
    [back, y - shaft],
    [back, y - half],
    [tip, y],
    [back, y + half],
    [back, y + shaft],
    [x, y + shaft],
  ];
};

const rightArrowCallout: Draw = (f) => {
  const sizes = headSizes(f, f.most(f.h, 0.5), () => f.most(f.w));
  const x = f.w * f.share(3, 1 - sizes.head / (f.w || 1));
  return outline(
    f.pen().polygon([0, 0], [x, 0], ...spike(x, f.vc, f.w, sizes.head, sizes), [x, f.h], [0, f.h]),
    [0, 0, x, f.h],
  );
};

const leftRightArrowCallout: Draw = (f) => {
  const sizes = headSizes(f, f.most(f.h, 0.5), () => f.most(f.w, 0.5));
  const half = (f.w * f.share(3, 1 - sizes.head / (f.hc || 1))) / 2;
  const [left, right] = [f.hc - half, f.hc + half];
  return outline(
    f.pen().polygon(
      ...([
        [left, 0],
        [right, 0],
      ] as const),
      ...spike(right, f.vc, f.w, sizes.head, sizes),
      ...([
        [right, f.h],
        [left, f.h],
      ] as const),
      ...spike(left, f.vc, 0, sizes.head, sizes).reverse(),
    ),
    [left, 0, right, f.h],
  );
};

const quadArrowCallout: Draw = (f) => {
  const sizes = headSizes(f, 0.5, (wide) => (1 - wide) / 2);
  const { head, shaft } = sizes;
  const size = f.share(3, 1 - (2 * head) / (f.ss || 1), (2 * shaft) / (f.ss || 1)) / 2;
  const [dx, dy] = [f.w * size, f.h * size];
  const [left, right, top, bottom] = [f.hc - dx, f.hc + dx, f.vc - dy, f.vc + dy];
  const upright = (points: Point[]): Point[] => points.map(([x, y]) => [y, x]);
  return outline(
    f
      .pen()
      .polygon(
        ...([[left, top]] as const),
        ...upright(spike(top, f.hc, 0, head, sizes)),
        ...([[right, top]] as const),
        ...spike(right, f.vc, f.w, head, sizes),
        ...([[right, bottom]] as const),
        ...upright(spike(bottom, f.hc, f.h, head, sizes)).reverse(),
        ...([[left, bottom]] as const),
        ...spike(left, f.vc, 0, head, sizes).reverse(),
      ),
    [left, top, right, bottom],
  );
};

/** An arrow around a bend: two bands of an ellipse, the far one in the shade. */
const curvedRightArrow: Draw = (f): ShapeDrawing => {
  const { w, h } = f;
  const half = f.share(1, f.most(h, 0.5));
  const [thick, wide] = [f.ss * f.share(0, half), f.ss * half];
  const ry = f.vc - (thick + wide) / 4;
  const inner = (Math.sqrt(Math.max(0, (2 * ry) ** 2 - thick ** 2)) * w) / (2 * ry || 1);
  const head = f.ss * f.share(2, f.most(inner));
  const dy = (Math.sqrt(Math.max(0, w * w - head * head)) * ry) / (w || 1);
  const [x, tip] = [w - head, h - wide / 2];
  const turn = Math.atan2(dy, head) / RADIANS;
  const cut = Math.atan2(thick / 2, inner) / RADIANS;
  const aside = (wide - thick) / 2;
  const front = (): ReturnType<Frame['pen']> =>
    f
      .pen()
      .move(0, ry)
      .arc(w, ry, 180, -turn)
      .line([x, ry + dy - aside], [w, tip], [x, ry + thick + dy + aside], [x, ry + thick + dy])
      .arc(w, ry, 180 - turn, turn);
  const back = f
    .pen()
    .move(w, thick)
    .arc(w, ry, 270, cut - 90);
  return {
    parts: [
      { d: front().close().data, stroke: false },
      { d: back.arc(w, ry, 180 - cut, 90 + cut).close().data, fill: 'darkenLess', stroke: false },
      {
        d: front()
          .line([0, ry])
          .arc(w, ry, 180, 90)
          .line([w, thick])
          .arc(w, ry, 270, cut - 90).data,
        fill: 'none',
      },
    ],
  };
};

export const ARROWS = {
  rightArrow,
  leftArrow: seenAs({ flipX: true }, rightArrow),
  upArrow: seenAs({ swap: true, flipX: true }, rightArrow),
  downArrow: seenAs({ swap: true }, rightArrow),
  leftRightArrow,
  upDownArrow: seenAs({ swap: true }, leftRightArrow),
  quadArrow,
  leftRightUpArrow,
  bentArrow,
  uturnArrow,
  leftUpArrow,
  bentUpArrow,
  curvedRightArrow,
  curvedLeftArrow: seenAs({ flipX: true }, curvedRightArrow),
  curvedDownArrow: seenAs({ swap: true }, curvedRightArrow),
  curvedUpArrow: seenAs({ swap: true, flipX: true }, curvedRightArrow),
  stripedRightArrow,
  notchedRightArrow,
  homePlate,
  chevron,
  rightArrowCallout,
  downArrowCallout: seenAs({ swap: true }, rightArrowCallout),
  leftArrowCallout: seenAs({ flipX: true }, rightArrowCallout),
  upArrowCallout: seenAs({ swap: true, flipX: true }, rightArrowCallout),
  leftRightArrowCallout,
  upDownArrowCallout: seenAs({ swap: true }, leftRightArrowCallout),
  quadArrowCallout,
} satisfies Readonly<Record<string, Draw>>;
