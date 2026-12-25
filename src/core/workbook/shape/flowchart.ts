// SPDX-License-Identifier: MIT
/** The symbols of flowcharts, most of them drawn on a small grid of their own. */
import { diamond, ellipse, inEllipse, onGrid, rect, ROUND_INSET, withCorners } from './basic';
import { type Draw, outline, type Pen, type Point, type TextArea } from './pen';

/** An outline through points of a grid of `size`; `text` is in shares of the box. */
const drawn =
  (size: number, points: ReadonlyArray<Point>, text?: TextArea): Draw =>
  (f) =>
    outline(
      f.pen().polygon(...onGrid(f, size, points)),
      text && [f.w * text[0], f.h * text[1], f.w * text[2], f.h * text[3]],
    );

/** A shape with lines over it, which do not cut its fill. */
const lined =
  (shape: Draw, lines: Draw): Draw =>
  (f) => {
    const { parts, text } = shape(f);
    return {
      parts: [
        ...parts.map((part) => ({ ...part, stroke: false as const })),
        ...lines(f).parts.map((part) => ({ ...part, fill: 'none' as const })),
        ...parts.map((part) => ({ ...part, fill: 'none' as const })),
      ],
      ...(text ? { text } : {}),
    };
  };

const alternateProcess: Draw = (f) => {
  const r = f.ss / 6;
  const inset = r * ROUND_INSET;
  const round = [r, 'round'] as const;
  return outline(withCorners(f.pen(), f.w, f.h, [round, round, round, round]), [
    inset,
    inset,
    f.w - inset,
    f.h - inset,
  ]);
};

const document: Draw = (f) => {
  const [low, dip, end] = [17_322, 23_922, 20_172].map((y) => (f.h * y) / 21_600);
  const pen = f.pen().move(0, 0).line([f.w, 0], [f.w, low]);
  return outline(pen.curve([f.hc, low], [f.hc, dip], [0, end]).close(), [0, 0, f.w, low]);
};

const multidocument: Draw = (f) => {
  const p = (x: number, y: number): Point => [(f.w * x) / 21_600, (f.h * y) / 21_600];
  const front = f
    .pen()
    .move(...p(0, 20_782))
    .curve(p(9298, 23_542), p(9298, 18_022), p(18_595, 18_022))
    .line(p(18_595, 3675), p(0, 3675))
    .close();
  const middle = f
    .pen()
    .move(...p(1532, 3675))
    .line(p(1532, 1815), p(20_000, 1815), p(20_000, 16_252))
    .curve(p(19_298, 16_252), p(18_595, 16_352), p(18_595, 16_352))
    .line(p(18_595, 3675))
    .close();
  const back = f
    .pen()
    .move(...p(2972, 1815))
    .line(p(2972, 0), p(21_600, 0), p(21_600, 14_392))
    .curve(p(20_800, 14_392), p(20_000, 14_467), p(20_000, 14_467))
    .line(p(20_000, 1815))
    .close();
  const [left, top] = p(0, 3675);
  const [right, bottom] = p(18_595, 18_022);
  return {
    parts: [{ d: front.data }, { d: middle.data }, { d: back.data }],
    text: [left, top, right, bottom],
  };
};

const terminator: Draw = (f) => {
  const rx = (f.w * 3475) / 21_600;
  const pen = f
    .pen()
    .move(rx, 0)
    .line([f.w - rx, 0])
    .arc(rx, f.vc, 270, 180);
  return outline(pen.line([rx, f.h]).arc(rx, f.vc, 90, 180).close(), [
    (f.w * 1018) / 21_600,
    (f.h * 3163) / 21_600,
    (f.w * 20_582) / 21_600,
    (f.h * 18_437) / 21_600,
  ]);
};

const punchedTape: Draw = (f) => {
  const [rx, ry] = [f.w / 4, f.h / 10];
  const pen = f
    .pen()
    .move(0, ry)
    .arc(rx, ry, 180, -180)
    .arc(rx, ry, 180, 180)
    .line([f.w, f.h - ry]);
  return outline(pen.arc(rx, ry, 0, -180).arc(rx, ry, 0, 180).close(), [0, f.h / 5, f.w, (f.h * 4) / 5]);
};

const onlineStorage: Draw = (f) => {
  const rx = f.w / 6;
  const pen = f.pen().move(rx, 0).line([f.w, 0]).arc(rx, f.vc, 270, -180).line([rx, f.h]);
  return outline(pen.arc(rx, f.vc, 90, 180).close(), [rx, 0, f.w - rx, f.h]);
};

const delay: Draw = (f) => {
  const pen = f.pen().move(0, 0).line([f.hc, 0]).arc(f.hc, f.vc, 270, 180).line([0, f.h]);
  return outline(pen.close(), [0, f.vc * ROUND_INSET, f.w - f.hc * ROUND_INSET, f.h - f.vc * ROUND_INSET]);
};

const magneticTape: Draw = (f) => {
  const end = (Math.atan2(f.h, f.w) * 180) / Math.PI;
  const pen = f
    .pen()
    .move(f.hc, f.h)
    .arc(f.hc, f.vc, 90, 270 + end);
  const low = f.vc + f.vc * Math.SQRT1_2;
  return outline(pen.line([f.w, low], [f.w, f.h]).close(), inEllipse(f));
};

/** A drum standing up; `outline` draws it as a whole and `rim` the edge of its near end. */
const magneticDisk: Draw = (f) => {
  const ry = f.h / 6;
  const body = (): Pen =>
    f
      .pen()
      .move(0, ry)
      .arc(f.hc, ry, 180, 180)
      .line([f.w, f.h - ry])
      .arc(f.hc, ry, 0, 180)
      .close();
  return {
    parts: [
      { d: body().data, stroke: false },
      { d: f.pen().move(f.w, ry).arc(f.hc, ry, 0, 180).data, fill: 'none' },
      { d: body().data, fill: 'none' },
    ],
    text: [0, 2 * ry, f.w, f.h - ry],
  };
};

const magneticDrum: Draw = (f) => {
  const rx = f.w / 6;
  const body = (): Pen =>
    f
      .pen()
      .move(rx, 0)
      .line([f.w - rx, 0])
      .arc(rx, f.vc, 270, 180)
      .line([rx, f.h])
      .arc(rx, f.vc, 90, 180)
      .close();
  return {
    parts: [
      { d: body().data, stroke: false },
      {
        d: f
          .pen()
          .move(f.w - rx, f.h)
          .arc(rx, f.vc, 90, 180).data,
        fill: 'none',
      },
      { d: body().data, fill: 'none' },
    ],
    text: [rx, 0, f.w - 2 * rx, f.h],
  };
};

const display: Draw = (f) => {
  const rx = f.w / 6;
  const pen = f
    .pen()
    .move(0, f.vc)
    .line([rx, 0], [f.w - rx, 0])
    .arc(rx, f.vc, 270, 180);
  return outline(pen.line([rx, f.h]).close(), [rx, 0, f.w - rx, f.h]);
};

/** Lines across the box, each from one point to another, in shares of it. */
const lines =
  (...ends: ReadonlyArray<readonly [Point, Point]>): Draw =>
  (f) => {
    const pen = f.pen();
    for (const [[ax, ay], [bx, by]] of ends) {
      pen.move(f.w * ax, f.h * ay).line([f.w * bx, f.h * by]);
    }
    return outline(pen);
  };

const [near, far] = [ROUND_INSET / 2, 1 - ROUND_INSET / 2];
const EIGHTH = 1 / 8;
const inset =
  (shape: Draw, text: TextArea): Draw =>
  (f) => ({ ...shape(f), text: [f.w * text[0], f.h * text[1], f.w * text[2], f.h * text[3]] });

export const FLOWCHART = {
  flowChartProcess: rect,
  flowChartAlternateProcess: alternateProcess,
  flowChartDecision: diamond,
  flowChartInputOutput: drawn(
    5,
    [
      [0, 5],
      [1, 0],
      [5, 0],
      [4, 5],
    ],
    [0.2, 0, 0.8, 1],
  ),
  flowChartPredefinedProcess: inset(
    lined(
      rect,
      lines(
        [
          [EIGHTH, 0],
          [EIGHTH, 1],
        ],
        [
          [1 - EIGHTH, 0],
          [1 - EIGHTH, 1],
        ],
      ),
    ),
    [EIGHTH, 0, 1 - EIGHTH, 1],
  ),
  flowChartInternalStorage: inset(
    lined(
      rect,
      lines(
        [
          [EIGHTH, 0],
          [EIGHTH, 1],
        ],
        [
          [0, EIGHTH],
          [1, EIGHTH],
        ],
      ),
    ),
    [EIGHTH, EIGHTH, 1, 1],
  ),
  flowChartDocument: document,
  flowChartMultidocument: multidocument,
  flowChartTerminator: terminator,
  flowChartPreparation: drawn(
    10,
    [
      [0, 5],
      [2, 0],
      [8, 0],
      [10, 5],
      [8, 10],
      [2, 10],
    ],
    [0.2, 0, 0.8, 1],
  ),
  flowChartManualInput: drawn(
    5,
    [
      [0, 1],
      [5, 0],
      [5, 5],
      [0, 5],
    ],
    [0, 0.2, 1, 1],
  ),
  flowChartManualOperation: drawn(
    5,
    [
      [0, 0],
      [5, 0],
      [4, 5],
      [1, 5],
    ],
    [0.2, 0, 0.8, 1],
  ),
  flowChartConnector: ellipse,
  flowChartOffpageConnector: drawn(
    10,
    [
      [0, 0],
      [10, 0],
      [10, 8],
      [5, 10],
      [0, 8],
    ],
    [0, 0, 1, 0.8],
  ),
  flowChartPunchedCard: drawn(
    5,
    [
      [0, 1],
      [1, 0],
      [5, 0],
      [5, 5],
      [0, 5],
    ],
    [0, 0.2, 1, 1],
  ),
  flowChartPunchedTape: punchedTape,
  flowChartSummingJunction: lined(
    ellipse,
    lines(
      [
        [near, near],
        [far, far],
      ],
      [
        [far, near],
        [near, far],
      ],
    ),
  ),
  flowChartOr: lined(
    ellipse,
    lines(
      [
        [0.5, 0],
        [0.5, 1],
      ],
      [
        [0, 0.5],
        [1, 0.5],
      ],
    ),
  ),
  flowChartCollate: drawn(
    2,
    [
      [0, 0],
      [2, 0],
      [1, 1],
      [2, 2],
      [0, 2],
      [1, 1],
    ],
    [0.25, 0.25, 0.75, 0.75],
  ),
  flowChartSort: lined(
    diamond,
    lines([
      [0, 0.5],
      [1, 0.5],
    ]),
  ),
  flowChartExtract: drawn(
    2,
    [
      [0, 2],
      [1, 0],
      [2, 2],
    ],
    [0.25, 0.5, 0.75, 1],
  ),
  flowChartMerge: drawn(
    2,
    [
      [0, 0],
      [2, 0],
      [1, 2],
    ],
    [0.25, 0, 0.75, 0.5],
  ),
  flowChartOnlineStorage: onlineStorage,
  flowChartDelay: delay,
  flowChartMagneticTape: magneticTape,
  flowChartMagneticDisk: magneticDisk,
  flowChartMagneticDrum: magneticDrum,
  flowChartDisplay: display,
} satisfies Readonly<Record<string, Draw>>;
