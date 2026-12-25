// SPDX-License-Identifier: MIT
/**
 * Lines that go around corners or in curves, from the top left of their box
 * to its bottom right. Handles say where a line turns, as shares of the box.
 */
import type { Frame, Point } from './pen';

/** A line through points, straight or in curves of two control points each. */
export interface Route {
  start: Point;
  /** For a straight piece its end; for a curve its control points and its end. */
  pieces: ReadonlyArray<readonly Point[]>;
}

type Lay = (f: Frame) => Route;

const share = (f: Frame, index: number): number => f.share(index, Infinity, -Infinity);
const straight = (...points: readonly Point[]): Route => ({
  start: [0, 0],
  pieces: points.map((point) => [point]),
});

/** Curves that leave across and down in turn, each reaching the middle of the way to the next turn. */
const curved = (...pieces: ReadonlyArray<readonly Point[]>): Route => ({ start: [0, 0], pieces });

export const CONNECTORS = {
  bentConnector2: (f) => straight([f.w, 0], [f.w, f.h]),
  bentConnector3: (f) => {
    const x = f.w * share(f, 0);
    return straight([x, 0], [x, f.h], [f.w, f.h]);
  },
  bentConnector4: (f) => {
    const [x, y] = [f.w * share(f, 0), f.h * share(f, 1)];
    return straight([x, 0], [x, y], [f.w, y], [f.w, f.h]);
  },
  bentConnector5: (f) => {
    const [x, y, far] = [f.w * share(f, 0), f.h * share(f, 1), f.w * share(f, 2)];
    return straight([x, 0], [x, y], [far, y], [far, f.h], [f.w, f.h]);
  },
  curvedConnector2: (f) =>
    curved([
      [f.hc, 0],
      [f.w, f.vc],
      [f.w, f.h],
    ]),
  curvedConnector3: (f) => {
    const x = f.w * share(f, 0);
    return curved(
      [
        [x / 2, 0],
        [x, f.h / 4],
        [x, f.vc],
      ],
      [
        [x, (f.h * 3) / 4],
        [(x + f.w) / 2, f.h],
        [f.w, f.h],
      ],
    );
  },
  curvedConnector4: (f) => {
    const [x, y] = [f.w * share(f, 0), f.h * share(f, 1)];
    const far = (x + f.w) / 2;
    return curved(
      [
        [x / 2, 0],
        [x, y / 4],
        [x, y / 2],
      ],
      [
        [x, (y * 3) / 4],
        [(x + far) / 2, y],
        [far, y],
      ],
      [
        [(far + f.w) / 2, y],
        [f.w, (y + f.h) / 2],
        [f.w, f.h],
      ],
    );
  },
  curvedConnector5: (f) => {
    const [x, y, far] = [f.w * share(f, 0), f.h * share(f, 1), f.w * share(f, 2)];
    const [middle, low] = [(x + far) / 2, (y + f.h) / 2];
    return curved(
      [
        [x / 2, 0],
        [x, y / 4],
        [x, y / 2],
      ],
      [
        [x, (y * 3) / 4],
        [(x + middle) / 2, y],
        [middle, y],
      ],
      [
        [(middle + far) / 2, y],
        [far, (y + low) / 2],
        [far, low],
      ],
      [
        [far, (low + f.h) / 2],
        [(far + f.w) / 2, f.h],
        [f.w, f.h],
      ],
    );
  },
} satisfies Readonly<Record<string, Lay>>;
