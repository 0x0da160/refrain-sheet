// SPDX-License-Identifier: MIT
/**
 * The units of `CONVERT`: how much of the first unit of its kind each one is.
 *
 * The figures are the definitions of the units (an inch is 0.0254 m), so
 * they are exact unless the unit itself is measured, as the electronvolt is.
 */

const INCH = 0.0254;
const FOOT = 12 * INCH;
const YARD = 3 * FOOT;
const MILE = 1760 * YARD;
const SEA_MILE = 1852;
const LIGHT_YEAR = 9_460_730_472_580_800;
const PARSEC = 3.0856775812815532e16;
const POINT = INCH / 72;
const POUND = 453.59237;
/** The litre is the unit of volume here, and this one a cubic metre. */
const CUBIC = 1000;
const GALLON = 231 * INCH ** 3 * CUBIC;
const UK_GALLON = 4.54609;
const HORSEPOWER = 550 * FOOT * (POUND / 1000) * 9.80665;

/** Units that take a prefix (`km`, `mg`), and those that do not, by kind. */
const KINDS: ReadonlyArray<{
  readonly metric?: Readonly<Record<string, number>>;
  readonly other?: Readonly<Record<string, number>>;
}> = [
  // Weight and mass
  {
    metric: { g: 1, u: 1.660538782e-24 },
    other: {
      sg: 14_593.9029372064,
      lbm: POUND,
      ozm: POUND / 16,
      grain: POUND / 7000,
      cwt: POUND * 100,
      shweight: POUND * 100,
      uk_cwt: POUND * 112,
      lcwt: POUND * 112,
      hweight: POUND * 112,
      stone: POUND * 14,
      ton: POUND * 2000,
      uk_ton: POUND * 2240,
      LTON: POUND * 2240,
      brton: POUND * 2240,
    },
  },
  // Distance
  {
    metric: { m: 1, ang: 1e-10, ly: LIGHT_YEAR, parsec: PARSEC, pc: PARSEC },
    other: {
      mi: MILE,
      Nmi: SEA_MILE,
      in: INCH,
      ft: FOOT,
      yd: YARD,
      ell: 45 * INCH,
      Picapt: POINT,
      Pica: POINT,
      pica: INCH / 6,
      survey_mi: (5280 * 1200) / 3937,
    },
  },
  // Time
  {
    metric: { sec: 1, s: 1 },
    other: { yr: 31_557_600, day: 86_400, d: 86_400, hr: 3600, mn: 60, min: 60 },
  },
  // Pressure
  {
    metric: {
      Pa: 1,
      p: 1,
      atm: 101_325,
      at: 101_325,
      mmHg: 133.322,
    },
    other: { psi: ((POUND / 1000) * 9.80665) / INCH ** 2, Torr: 101_325 / 760 },
  },
  // Force
  { metric: { N: 1, dyn: 1e-5, dy: 1e-5, pond: 0.00980665 }, other: { lbf: (POUND / 1000) * 9.80665 } },
  // Energy
  {
    metric: {
      J: 1,
      e: 1e-7,
      c: 4.184,
      cal: 4.1868,
      eV: 1.602176487e-19,
      ev: 1.602176487e-19,
      Wh: 3600,
      wh: 3600,
    },
    other: {
      HPh: HORSEPOWER * 3600,
      hh: HORSEPOWER * 3600,
      flb: FOOT * (POUND / 1000) * 9.80665,
      BTU: 1055.05585262,
      btu: 1055.05585262,
    },
  },
  // Power
  { metric: { W: 1, w: 1 }, other: { HP: HORSEPOWER, h: HORSEPOWER, PS: 735.49875 } },
  // Magnetism
  { metric: { T: 1, ga: 1e-4 } },
  // Volume
  {
    metric: { l: 1, L: 1, lt: 1 },
    other: {
      tsp: GALLON / 768,
      tspm: 0.005,
      tbs: GALLON / 256,
      oz: GALLON / 128,
      cup: GALLON / 16,
      pt: GALLON / 8,
      us_pt: GALLON / 8,
      uk_pt: UK_GALLON / 8,
      qt: GALLON / 4,
      uk_qt: UK_GALLON / 4,
      gal: GALLON,
      uk_gal: UK_GALLON,
      barrel: GALLON * 42,
      bushel: 2150.42 * INCH ** 3 * CUBIC,
      GRT: 100 * FOOT ** 3 * CUBIC,
      regton: 100 * FOOT ** 3 * CUBIC,
      MTON: 40 * FOOT ** 3 * CUBIC,
    },
  },
  // Area
  {
    metric: { ar: 100 },
    other: {
      ha: 10_000,
      uk_acre: 4840 * YARD ** 2,
      us_acre: 43_560 * (1200 / 3937) ** 2,
      Morgen: 2500,
    },
  },
  // Information
  { metric: { bit: 1, byte: 8 } },
  // Speed
  {
    metric: { 'm/s': 1, 'm/sec': 1, 'm/h': 1 / 3600, 'm/hr': 1 / 3600 },
    other: { mph: MILE / 3600, kn: SEA_MILE / 3600, admkn: 6080 * (FOOT / 3600) },
  },
];

/** Lengths whose square and cube are units as well: `ft2` or `ft^2`. A prefix is squared with them. */
const LENGTHS: Readonly<Record<string, { size: number; metric?: boolean }>> = {
  m: { size: 1, metric: true },
  ang: { size: 1e-10, metric: true },
  ly: { size: LIGHT_YEAR },
  mi: { size: MILE },
  Nmi: { size: SEA_MILE },
  in: { size: INCH },
  ft: { size: FOOT },
  yd: { size: YARD },
  Picapt: { size: POINT },
  Pica: { size: POINT },
};

const PREFIXES: Readonly<Record<string, number>> = {
  Y: 1e24,
  Z: 1e21,
  E: 1e18,
  P: 1e15,
  T: 1e12,
  G: 1e9,
  M: 1e6,
  k: 1e3,
  h: 1e2,
  da: 10,
  e: 10,
  d: 0.1,
  c: 0.01,
  m: 1e-3,
  u: 1e-6,
  n: 1e-9,
  p: 1e-12,
  f: 1e-15,
  a: 1e-18,
  z: 1e-21,
  y: 1e-24,
};
const BINARY_PREFIXES: Readonly<Record<string, number>> = Object.fromEntries(
  ['ki', 'Mi', 'Gi', 'Ti', 'Pi', 'Ei', 'Zi', 'Yi'].map((prefix, i) => [prefix, 1024 ** (i + 1)]),
);

interface Unit {
  readonly kind: string;
  readonly size: number;
}

/** Every unit without a prefix, and how a prefix counts for it: 0 when it takes none. */
const UNITS = new Map<string, Unit & { readonly power: number }>();
KINDS.forEach(({ metric = {}, other = {} }, i) => {
  for (const [names, power] of [
    [metric, 1],
    [other, 0],
  ] as const) {
    for (const [name, size] of Object.entries(names)) {
      UNITS.set(name, { kind: String(i), size, power });
    }
  }
});
const kindOf = (unit: string): string => UNITS.get(unit)!.kind;
for (const [name, { size, metric }] of Object.entries(LENGTHS)) {
  for (const mark of ['', '^']) {
    UNITS.set(`${name}${mark}2`, { kind: kindOf('ar'), size: size ** 2, power: metric ? 2 : 0 });
    UNITS.set(`${name}${mark}3`, { kind: kindOf('l'), size: size ** 3 * CUBIC, power: metric ? 3 : 0 });
  }
}

/** A unit as it is written, with or without a prefix. A name that is a unit itself is not a prefix with one. */
function unitOf(name: string): Unit | null {
  const plain = UNITS.get(name);
  if (plain) {
    return plain;
  }
  for (const length of [2, 1]) {
    const unit = UNITS.get(name.slice(length));
    const prefix = name.slice(0, length);
    const factor =
      PREFIXES[prefix] ?? (unit && unit.kind === kindOf('bit') ? BINARY_PREFIXES[prefix] : undefined);
    if (unit && unit.power > 0 && factor !== undefined) {
      return { kind: unit.kind, size: unit.size * factor ** unit.power };
    }
  }
  return null;
}

/** Temperatures do not all start from 0: how many kelvins a degree is, and the kelvins at 0 degrees. */
const TEMPERATURES = new Map<string, readonly [size: number, zero: number]>([
  ['K', [1, 0]],
  ['kel', [1, 0]],
  ['C', [1, 273.15]],
  ['cel', [1, 273.15]],
  ['F', [5 / 9, 459.67 * (5 / 9)]],
  ['fah', [5 / 9, 459.67 * (5 / 9)]],
  ['Rank', [5 / 9, 0]],
  ['Reau', [1.25, 273.15]],
]);

function temperatureOf(name: string): readonly [size: number, zero: number] | null {
  const plain = TEMPERATURES.get(name);
  if (plain) {
    return plain;
  }
  // Only the kelvin takes a prefix: `mK`.
  const factor = PREFIXES[/^(da|.)(?:K|kel)$/.exec(name)?.[1] ?? ''];
  return factor === undefined ? null : [factor, 0];
}

/** `value` in another unit of the same kind; null when there is no such unit, or it is of another kind. */
export function convertUnit(value: number, from: string, to: string): number | null {
  const [warm, cold] = [temperatureOf(from), temperatureOf(to)];
  if (warm && cold) {
    return from === to ? value : (value * warm[0] + warm[1] - cold[1]) / cold[0];
  }
  const [source, target] = [unitOf(from), unitOf(to)];
  if (!source || !target || source.kind !== target.kind) {
    return null;
  }
  return source.size === target.size ? value : (value * source.size) / target.size;
}
