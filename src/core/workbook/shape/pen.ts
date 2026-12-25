// SPDX-License-Identifier: MIT
/**
 * What a shape's outline is drawn with: a pen that writes SVG path data, and
 * the frame a shape is drawn in. A drawing file describes its shapes with
 * lines, curves and arcs that go on from where the pen is, each arc given by
 * the angles it starts at and runs through, so the pen has the same strokes.
 */

/** A point, or a size, in pixels. */
export type Point = readonly [x: number, y: number];

/** Where a shape's text goes: its left, top, right and bottom edge. */
export type TextArea = readonly [left: number, top: number, right: number, bottom: number];

/** How a part of a shape is colored, next to the shape's own fill. */
export type PartFill = 'none' | 'lighten' | 'lightenLess' | 'darken' | 'darkenLess';

/** One outline of a shape. Without `fill` it has the shape's fill, without `stroke: false` the shape's line. */
export interface ShapePart {
  /** SVG path data. */
  d: string;
  fill?: PartFill;
  stroke?: false;
}

/** A shape as it is drawn: its parts, bottom first, and where its text goes (left out: all over it). */
export interface ShapeDrawing {
  parts: readonly ShapePart[];
  text?: TextArea;
}

/** How a shape lies in its box, for shapes that are another one turned or mirrored. */
interface Lie {
  /** Rows for columns: what ran across runs down. */
  swap?: true;
  flipX?: true;
  flipY?: true;
}

const RADIANS = Math.PI / 180;
/** The longest arc drawn as one: an SVG arc is given by its ends, which says nothing for a whole ellipse. */
const LONGEST_ARC = 120;

const short = (n: number): string => String(Math.round(n * 1000) / 1000 || 0);

/** The angle at the center of a circle that, drawn as an ellipse of these radii, is seen at `degrees`. */
function onCircle(degrees: number, rx: number, ry: number): number {
  // Whole quarters stay exact, and so do turns past the first.
  const turns = Math.round(degrees / 90) * 90;
  if (Math.abs(degrees - turns) < 1e-9 || rx === ry) {
    return degrees;
  }
  const at = Math.atan2(rx * Math.sin(degrees * RADIANS), ry * Math.cos(degrees * RADIANS)) / RADIANS;
  return at + Math.round((degrees - at) / 360) * 360;
}

/** The box a shape is drawn in, and the values of its handles. */
export class Frame {
  constructor(
    readonly w: number,
    readonly h: number,
    /** The handles' values as a drawing file has them: 100000 for a whole, 60000 for a degree. */
    private readonly values: readonly number[],
    private readonly lie: Lie = {},
  ) {}

  /** The shorter side, which most handles are measured by. */
  get ss(): number {
    return Math.min(this.w, this.h);
  }
  get hc(): number {
    return this.w / 2;
  }
  get vc(): number {
    return this.h / 2;
  }

  /** The share handle `index` is at, kept from `least` to `most`. */
  share(index: number, most = 1, least = 0): number {
    return Math.max(least, Math.min(Math.max(least, most), (this.values[index] ?? 0) / 100_000));
  }

  /** The angle handle `index` is at, in degrees from 0 up to a whole turn. */
  angle(index: number): number {
    return ((((this.values[index] ?? 0) / 60_000) % 360) + 360) % 360;
  }

  /** The longest a handle that is measured by the shorter side may be along `side`. */
  most(side: number, share = 1): number {
    return this.ss > 0 ? (share * side) / this.ss : 0;
  }

  /** The same box seen turned or mirrored; what is drawn in it comes out where it belongs. */
  seen(lie: Lie): Frame {
    return lie.swap
      ? new Frame(this.h, this.w, this.values, lie)
      : new Frame(this.w, this.h, this.values, lie);
  }

  pen(): Pen {
    return new Pen(this, this.lie);
  }

  /** The point of the page at `x`, `y` of this frame. */
  at(x: number, y: number): Point {
    const { swap, flipX, flipY } = this.lie;
    const px = flipX ? this.w - x : x;
    const py = flipY ? this.h - y : y;
    return swap ? [py, px] : [px, py];
  }

  /** A text area of this frame on the page. */
  area([left, top, right, bottom]: TextArea): TextArea {
    const [ax, ay] = this.at(left, top);
    const [bx, by] = this.at(right, bottom);
    return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  }
}

export class Pen {
  private out = '';
  private x = 0;
  private y = 0;
  private startX = 0;
  private startY = 0;

  constructor(
    private readonly frame: Frame,
    private readonly lie: Lie,
  ) {}

  private put(command: string, ...points: readonly Point[]): this {
    this.out += command + points.map(([x, y]) => this.frame.at(x, y).map(short).join(' ')).join(' ');
    [this.x, this.y] = points[points.length - 1];
    return this;
  }

  move(x: number, y: number): this {
    [this.startX, this.startY] = [x, y];
    return this.put('M', [x, y]);
  }

  /** Straight lines through `points`. */
  line(...points: readonly Point[]): this {
    points.forEach((point) => this.put('L', point));
    return this;
  }

  curve(a: Point, b: Point, end: Point): this {
    return this.put('C', a, b, end);
  }

  bend(by: Point, end: Point): this {
    return this.put('Q', by, end);
  }

  /**
   * On along an ellipse of radii `rx` and `ry` that the pen is on at the angle `from`, for `sweep` degrees
   * (clockwise). The angles are those seen in an ellipse of the radii `own`, for one that was stretched since.
   */
  arc(rx: number, ry: number, from: number, sweep: number, own: Point = [rx, ry]): this {
    if (rx <= 0 || ry <= 0) {
      // Flat, an arc is the line to where it ends.
      const start = onCircle(from, ...own) * RADIANS;
      const end = onCircle(from + sweep, ...own) * RADIANS;
      return this.put('L', [
        this.x + rx * (Math.cos(end) - Math.cos(start)),
        this.y + ry * (Math.sin(end) - Math.sin(start)),
      ]);
    }
    const a = onCircle(from, ...own);
    const whole = onCircle(from + sweep, ...own) - a;
    const steps = Math.max(1, Math.ceil(Math.abs(whole) / LONGEST_ARC));
    const cx = this.x - rx * Math.cos(a * RADIANS);
    const cy = this.y - ry * Math.sin(a * RADIANS);
    const { swap, flipX, flipY } = this.lie;
    const mirrored = [swap, flipX, flipY].filter(Boolean).length % 2 === 1;
    const radii = swap ? `${short(ry)} ${short(rx)}` : `${short(rx)} ${short(ry)}`;
    for (let step = 1; step <= steps; step += 1) {
      const at = (a + (whole * step) / steps) * RADIANS;
      this.put(`A${radii} 0 0 ${whole > 0 !== mirrored ? 1 : 0} `, [
        cx + rx * Math.cos(at),
        cy + ry * Math.sin(at),
      ]);
    }
    return this;
  }

  /** A whole ellipse; `back` draws it the other way around, which leaves a hole in what is around it. */
  ellipse(cx: number, cy: number, rx: number, ry: number, back = false): this {
    return this.move(cx - rx, cy)
      .arc(rx, ry, 180, back ? -360 : 360)
      .close();
  }

  /** A closed outline through `points`. */
  polygon(...[first, ...others]: readonly Point[]): this {
    return this.move(first[0], first[1])
      .line(...others)
      .close();
  }

  close(): this {
    this.out += 'Z';
    [this.x, this.y] = [this.startX, this.startY];
    return this;
  }

  get data(): string {
    return this.out;
  }
}

/** How a shape is drawn. */
export type Draw = (frame: Frame) => ShapeDrawing;

/** The drawing of one closed outline. */
export const outline = (pen: Pen, text?: TextArea): ShapeDrawing => ({
  parts: [{ d: pen.data }],
  ...(text ? { text } : {}),
});

/** A shape that is another one turned or mirrored. */
export const seenAs =
  (lie: Lie, draw: Draw): Draw =>
  (frame) => {
    const seen = frame.seen(lie);
    const { parts, text } = draw(seen);
    return { parts, ...(text ? { text: seen.area(text) } : {}) };
  };
