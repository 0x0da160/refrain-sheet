// SPDX-License-Identifier: MIT
/**
 * The icons a rule can put beside numbers: sets of three to five, from the
 * one for the lowest numbers to the one for the highest. The sets go by the
 * names of the spreadsheet format; the drawings are the app's own, each made
 * of shapes in a box of {@link ICON_BOX} units.
 */

export const ICON_BOX = 16;

/** One shape of an icon: an SVG path and its colors. */
interface IconShape {
  path: string;
  fill?: string;
  stroke?: string;
  /** The width of the stroke, 1 when left out. */
  width?: number;
}
export type IconDrawing = readonly IconShape[];

const RED = '#d13438';
const AMBER = '#e8a200';
const GREEN = '#2e8b57';
const GRAY = '#7a8088';
const DARK = '#3b4048';
const PINK = '#eeb0b2';
const GOLD = '#e0a100';
const BLUE = '#3d6fb6';
/** What is off: it lets the cell through, so that it is fainter than what is on in a light and a dark sheet. */
const PALE = '#7a808850';
const WHITE = '#ffffff';

/** A circle around `cx`, `cy`. */
const circle = (cx: number, cy: number, r: number): string =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

const polygon = (points: ReadonlyArray<readonly [number, number]>): string =>
  `M${points.map(([x, y]) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`).join('L')}Z`;

/** An arrow, turned clockwise from pointing to the right. */
function arrow(color: string, degrees: number): IconDrawing {
  const angle = (degrees * Math.PI) / 180;
  const shape = [
    ...[
      [-6, -2],
      [0, -2],
      [0, -5.5],
      [6.5, 0],
    ],
    ...[
      [0, 5.5],
      [0, 2],
      [-6, 2],
    ],
  ];
  const turned = shape.map(
    ([x, y]) =>
      [8 + x * Math.cos(angle) - y * Math.sin(angle), 8 + x * Math.sin(angle) + y * Math.cos(angle)] as const,
  );
  return [{ path: polygon(turned), fill: color }];
}

const [DOWN, FALLING, LEVEL, RISING, UP] = [90, 45, 0, -45, -90];

const flag = (color: string): IconDrawing => [
  { path: 'M4 2L4 14.5', stroke: GRAY, width: 1.5 },
  { path: 'M4.7 2.2L13.5 5.3L4.7 8.6Z', fill: color },
];
/** The dark parts have an edge, which shows them in a dark sheet. */
const disc = (color: string): IconDrawing => [
  { path: circle(8, 8, 6), fill: color, ...(color === DARK ? { stroke: GRAY } : {}) },
];
const lamp = (color: string): IconDrawing => [
  { path: 'M3 1H13Q15 1 15 3V13Q15 15 13 15H3Q1 15 1 13V3Q1 1 3 1Z', fill: DARK, stroke: GRAY },
  { path: circle(8, 8, 5), fill: color },
];

const TICK = 'M4.6 8.3L7 10.8L11.4 5.6';
const CROSS = 'M5.3 5.3L10.7 10.7M10.7 5.3L5.3 10.7';
const POINT = 'M8 4.2V8.8M8 11V11.9';
/** A mark on a disc. */
const badge = (color: string, mark: string): IconDrawing => [
  { path: circle(8, 8, 6.5), fill: color },
  { path: mark, stroke: WHITE, width: 1.8 },
];
/** The mark by itself, which is larger. */
const BARE = {
  tick: [{ path: 'M2.5 8.8L6.2 12.6L13.5 3.8', stroke: GREEN, width: 2.6 }],
  cross: [{ path: 'M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5', stroke: RED, width: 2.6 }],
  point: [{ path: 'M8 2.5V9.5M8 12V13.6', stroke: AMBER, width: 2.8 }],
} satisfies Record<string, IconDrawing>;

const DIAMOND: IconDrawing = [{ path: 'M8 1.5L14.5 8L8 14.5L1.5 8Z', fill: RED }];
const WARNING: IconDrawing = [{ path: 'M8 2L14.8 14H1.2Z', fill: AMBER }];

/** Four bars of a rising signal, `full` of them on. */
const signal = (full: number): IconDrawing =>
  [0, 1, 2, 3].map((i) => {
    const top = 11 - i * 3;
    return { path: `M${1.5 + i * 3.4} ${top}h2.6V14h-2.6Z`, fill: i < full ? BLUE : PALE };
  });

/** A disc with `full` of its four quarters dark. */
function quarters(full: number): IconDrawing {
  const slice = [
    '',
    'M8 8V1.5A6.5 6.5 0 0 1 14.5 8Z',
    'M8 1.5A6.5 6.5 0 0 1 8 14.5Z',
    'M8 8V1.5A6.5 6.5 0 1 1 1.5 8Z',
    circle(8, 8, 6.5),
  ][full];
  return [
    { path: circle(8, 8, 6.5), fill: WHITE },
    ...(slice === '' ? [] : [{ path: slice, fill: DARK }]),
    { path: circle(8, 8, 6.5), stroke: GRAY },
  ];
}

const STAR = polygon(
  Array.from({ length: 10 }, (_, i) => {
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 === 0 ? 7 : 3;
    return [8 + r * Math.cos(angle), 8.5 + r * Math.sin(angle)] as const;
  }),
);
/** The left half of the star: its points up to the middle line. */
const HALF_STAR = polygon(
  [5, 6, 7, 8, 9, 10].map((i) => {
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 === 0 ? 7 : 3;
    return [8 + r * Math.cos(angle), 8.5 + r * Math.sin(angle)] as const;
  }),
);
const star = (full: string | null): IconDrawing => [
  { path: STAR, fill: PALE },
  ...(full === null ? [] : [{ path: full, fill: GOLD }]),
  { path: STAR, stroke: GOLD },
];

/** Two by two boxes, `full` of them on. */
const boxes = (full: number): IconDrawing =>
  [
    [1.5, 8.5],
    [8.5, 8.5],
    [1.5, 1.5],
    [8.5, 1.5],
  ].map(([x, y], i) => ({ path: `M${x} ${y}h6v6h-6Z`, fill: i < full ? BLUE : PALE }));

const SMALL_UP: IconDrawing = [{ path: 'M8 4L14 12H2Z', fill: GREEN }];
const SMALL_DOWN: IconDrawing = [{ path: 'M2 4H14L8 12Z', fill: RED }];
const DASH: IconDrawing = [{ path: 'M2 6.5H14V9.5H2Z', fill: AMBER }];

export const ICON_SETS = {
  '3Arrows': [arrow(RED, DOWN), arrow(AMBER, LEVEL), arrow(GREEN, UP)],
  '3ArrowsGray': [arrow(GRAY, DOWN), arrow(GRAY, LEVEL), arrow(GRAY, UP)],
  '3Flags': [flag(RED), flag(AMBER), flag(GREEN)],
  '3TrafficLights1': [disc(RED), disc(AMBER), disc(GREEN)],
  '3TrafficLights2': [lamp(RED), lamp(AMBER), lamp(GREEN)],
  '3Signs': [DIAMOND, WARNING, disc(GREEN)],
  '3Symbols': [badge(RED, CROSS), badge(AMBER, POINT), badge(GREEN, TICK)],
  '3Symbols2': [BARE.cross, BARE.point, BARE.tick],
  '3Stars': [star(null), star(HALF_STAR), star(STAR)],
  '3Triangles': [SMALL_DOWN, DASH, SMALL_UP],
  '4Arrows': [arrow(RED, DOWN), arrow(AMBER, FALLING), arrow(AMBER, RISING), arrow(GREEN, UP)],
  '4ArrowsGray': [arrow(GRAY, DOWN), arrow(GRAY, FALLING), arrow(GRAY, RISING), arrow(GRAY, UP)],
  '4RedToBlack': [disc(DARK), disc(GRAY), disc(PINK), disc(RED)],
  '4Rating': [signal(1), signal(2), signal(3), signal(4)],
  '4TrafficLights': [disc(DARK), disc(RED), disc(AMBER), disc(GREEN)],
  '5Arrows': [
    ...[arrow(RED, DOWN), arrow(AMBER, FALLING), arrow(AMBER, LEVEL)],
    ...[arrow(AMBER, RISING), arrow(GREEN, UP)],
  ],
  '5ArrowsGray': [
    ...[arrow(GRAY, DOWN), arrow(GRAY, FALLING), arrow(GRAY, LEVEL)],
    ...[arrow(GRAY, RISING), arrow(GRAY, UP)],
  ],
  '5Rating': [signal(0), signal(1), signal(2), signal(3), signal(4)],
  '5Quarters': [quarters(0), quarters(1), quarters(2), quarters(3), quarters(4)],
  '5Boxes': [boxes(0), boxes(1), boxes(2), boxes(3), boxes(4)],
} as const satisfies Readonly<Record<string, readonly IconDrawing[]>>;

export type IconSetName = keyof typeof ICON_SETS;
export const ICON_SET_NAMES = Object.keys(ICON_SETS) as readonly IconSetName[];

/** The shapes of one icon of a set. */
export const iconDrawing = ({ set, index }: { set: IconSetName; index: number }): IconDrawing =>
  ICON_SETS[set][index];

export const isIconSet = (name: string): name is IconSetName =>
  (ICON_SET_NAMES as readonly string[]).includes(name);
