// SPDX-License-Identifier: MIT
/**
 * Figures drawn by hand (`<a:custGeom>`) as outlines in shares of their box.
 * Such a figure is a list of strokes whose points are numbers or the names
 * of guides, each worked out from the size of the shape and those before it.
 */
import type { OutlinePart, PartFill } from '../../../workbook/shape';
import { outlineValid } from '../../../workbook/shape';
import { boolAttr, child, childrenOf, numAttr, type XmlNode } from '../xml';

const RADIANS = Math.PI / 180 / 60_000;
const TURN = 21_600_000;
/** More guides or strokes than any figure has are not read. */
const MAX_STEPS = 50_000;

type Guides = Map<string, number>;

/** The guides every figure has, for a shape of this size. */
function usualGuides(w: number, h: number): Guides {
  const [ss, ls] = [Math.min(w, h), Math.max(w, h)];
  const shares = (name: string, size: number, parts: readonly number[]): Array<[string, number]> =>
    parts.map((part) => [`${name}${part}`, size / part]);
  return new Map([
    ...([
      ['l', 0],
      ['t', 0],
      ['r', w],
      ['b', h],
      ['w', w],
      ['h', h],
      ['ss', ss],
      ['ls', ls],
    ] as const),
    ...([
      ['hc', w / 2],
      ['vc', h / 2],
      ['cd2', TURN / 2],
      ['cd4', TURN / 4],
      ['cd8', TURN / 8],
    ] as const),
    ...([
      ['3cd4', (TURN * 3) / 4],
      ['3cd8', (TURN * 3) / 8],
      ['5cd8', (TURN * 5) / 8],
    ] as const),
    ['7cd8', (TURN * 7) / 8],
    ...shares('wd', w, [2, 3, 4, 5, 6, 8, 10, 12, 32]),
    ...shares('hd', h, [2, 3, 4, 5, 6, 8, 10, 12]),
    ...shares('ssd', ss, [2, 4, 6, 8, 16, 32]),
  ]);
}

const FORMULAS: Readonly<Record<string, (x: number, y: number, z: number) => number>> = {
  val: (x) => x,
  '*/': (x, y, z) => (z === 0 ? 0 : (x * y) / z),
  '+-': (x, y, z) => x + y - z,
  '+/': (x, y, z) => (z === 0 ? 0 : (x + y) / z),
  '?:': (x, y, z) => (x > 0 ? y : z),
  abs: (x) => Math.abs(x),
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  max: (x, y) => Math.max(x, y),
  min: (x, y) => Math.min(x, y),
  mod: (x, y, z) => Math.hypot(x, y, z),
  pin: (x, y, z) => (y < x ? x : y > z ? z : y),
  sin: (x, y) => x * Math.sin(y * RADIANS),
  cos: (x, y) => x * Math.cos(y * RADIANS),
  tan: (x, y) => x * Math.tan(y * RADIANS),
  at2: (x, y) => Math.atan2(y, x) / RADIANS,
  cat2: (x, y, z) => x * Math.cos(Math.atan2(z, y)),
  sat2: (x, y, z) => x * Math.sin(Math.atan2(z, y)),
};

const valueIn = (guides: Guides, text: string | undefined): number =>
  numAttr(text) ?? guides.get(text ?? '') ?? 0;

function addGuides(guides: Guides, list: XmlNode | undefined): void {
  for (const { attrs } of childrenOf(list, 'gd').slice(0, MAX_STEPS)) {
    const [name, ...operands] = (attrs.fmla ?? '').trim().split(/\s+/);
    const [x, y, z] = [0, 1, 2].map((i) => valueIn(guides, operands[i]));
    const value = FORMULAS[name]?.(x, y, z);
    if (attrs.name !== undefined && value !== undefined && Number.isFinite(value)) {
      guides.set(attrs.name, value);
    }
  }
}

/** Writes strokes as moves, lines and curves in shares of a space of `w` by `h`. */
class Strokes {
  private out = '';
  private x = 0;
  private y = 0;
  private start: readonly [number, number] = [0, 0];

  constructor(
    private readonly w: number,
    private readonly h: number,
  ) {}

  private share(at: number, size: number): string {
    return String(Math.round((size > 0 ? at / size : 0) * 1e6) / 1e6 || 0);
  }

  put(command: 'M' | 'L' | 'C', ...points: ReadonlyArray<readonly [number, number]>): void {
    if (points.length === 0) {
      return;
    }
    if (this.out === '' && command !== 'M') {
      this.out = 'M0 0';
    }
    this.out +=
      command + points.map(([x, y]) => `${this.share(x, this.w)} ${this.share(y, this.h)}`).join(' ');
    [this.x, this.y] = points[points.length - 1];
    if (command === 'M') this.start = points[0];
  }

  bend([bx, by]: readonly [number, number], [x, y]: readonly [number, number]): void {
    const third = (from: number, by_: number): number => from + ((by_ - from) * 2) / 3;
    this.put('C', [third(this.x, bx), third(this.y, by)], [third(x, bx), third(y, by)], [x, y]);
  }

  arc(rx: number, ry: number, from: number, sweep: number): void {
    // Angles are those seen in the ellipse; the curve is worked out on the circle it was.
    const onCircle = (angle: number): number => {
      const seen = angle * RADIANS;
      const at = Math.atan2(rx * Math.sin(seen), ry * Math.cos(seen));
      return at + Math.round((seen - at) / (2 * Math.PI)) * 2 * Math.PI;
    };
    const a = onCircle(from);
    const whole = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, onCircle(from + sweep) - a));
    const steps = Math.max(1, Math.ceil(Math.abs(whole) / (Math.PI / 2) - 1e-9));
    const step = whole / steps;
    const reach = (4 / 3) * Math.tan(step / 4);
    const [cx, cy] = [this.x - rx * Math.cos(a), this.y - ry * Math.sin(a)];
    for (let i = 0; i < steps; i += 1) {
      const [p, q] = [a + step * i, a + step * (i + 1)];
      const at = (angle: number, along: number): readonly [number, number] => [
        cx + rx * (Math.cos(angle) - along * Math.sin(angle)),
        cy + ry * (Math.sin(angle) + along * Math.cos(angle)),
      ];
      this.put('C', at(p, reach), at(q, -reach), at(q, 0));
    }
  }

  close(): void {
    if (this.out !== '') this.out += 'Z';
    [this.x, this.y] = this.start;
  }

  get data(): string {
    return this.out;
  }
}

const FILLS: Readonly<Record<string, PartFill>> = {
  none: 'none',
  lighten: 'lighten',
  lightenLess: 'lightenLess',
  darken: 'darken',
  darkenLess: 'darkenLess',
};

/** The outline of the figure `geometry` of a shape of `w` by `h`; null when there is none the app can draw. */
export function readFreeForm(geometry: XmlNode, w: number, h: number): OutlinePart[] | null {
  const guides = usualGuides(w, h);
  addGuides(guides, child(geometry, 'avLst'));
  addGuides(guides, child(geometry, 'gdLst'));
  const parts = childrenOf(child(geometry, 'pathLst'), 'path').flatMap((path): OutlinePart[] => {
    // A path may count in a space of its own, which is stretched over the shape.
    const strokes = new Strokes(numAttr(path.attrs.w) || w, numAttr(path.attrs.h) || h);
    const at = (text: string | undefined): number => valueIn(guides, text);
    for (const stroke of path.children.slice(0, MAX_STEPS)) {
      const points = childrenOf(stroke, 'pt').map(({ attrs }) => [at(attrs.x), at(attrs.y)] as const);
      switch (stroke.name) {
        case 'moveTo':
          strokes.put('M', ...points.slice(0, 1));
          break;
        case 'lnTo':
          strokes.put('L', ...points.slice(0, 1));
          break;
        case 'cubicBezTo':
          if (points.length === 3) strokes.put('C', ...points);
          break;
        case 'quadBezTo':
          if (points.length === 2) strokes.bend(points[0], points[1]);
          break;
        case 'arcTo': {
          const { wR, hR, stAng, swAng } = stroke.attrs;
          strokes.arc(at(wR), at(hR), at(stAng), at(swAng));
          break;
        }
        case 'close':
          strokes.close();
          break;
      }
    }
    const fill = FILLS[path.attrs.fill ?? ''];
    const isDrawn = boolAttr(path.attrs.stroke, true);
    return strokes.data === ''
      ? []
      : [{ d: strokes.data, ...(fill ? { fill } : {}), ...(isDrawn ? {} : { stroke: false as const }) }];
  });
  return outlineValid(parts) ? parts : null;
}
