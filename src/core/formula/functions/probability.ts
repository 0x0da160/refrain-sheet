// SPDX-License-Identifier: MIT
/**
 * Continuous probability distributions: how dense one is at a value, the
 * share of it below or above, and the value that a share is below.
 */
import {
  betaFront,
  betaShare,
  gamma,
  gammaDensity,
  gammaShares,
  logBeta,
  logGamma,
  normalDensity,
  normalInverse,
  normalShare,
  whereReached,
} from '../special-functions';
import type { FormulaValue } from '../value';
import type { FunctionDef } from './contract';
import { DIV0_ERR, NUM_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

const isShare = (p: number): boolean => p >= 0 && p <= 1;

/** The most degrees of freedom these functions take. */
const MOST_FREEDOM = 1e10;
const isFreedom = (df: number): boolean => df >= 1 && df <= MOST_FREEDOM;

/** Every one here takes numbers. A result without a value is `#NUM!`. */
function ofNumbers<const K extends ReadonlyArray<'number' | 'number?' | 'boolean' | 'boolean?'>>(
  signature: string,
  example: string,
  takes: K,
  apply: Parameters<typeof def<K>>[0]['apply'],
): void {
  def({
    name: signature.slice(0, signature.indexOf('(')),
    signature,
    example: `=${example}`,
    category: 'statistics',
    takes,
    apply,
  });
}

const THREE = ['number', 'number', 'number'] as const;
const WITH_KIND = ['number', 'number', 'number', 'boolean'] as const;

// ----- Normal -----

ofNumbers(
  'NORM.DIST(x, mean, standard_dev, cumulative)',
  'NORM.DIST(A1, 50, 10, TRUE)',
  WITH_KIND,
  (x, mean, deviation, cumulative) =>
    deviation <= 0
      ? NUM_ERR
      : cumulative
        ? normalShare((x - mean) / deviation)
        : normalDensity((x - mean) / deviation) / deviation,
);
ofNumbers(
  'NORM.INV(probability, mean, standard_dev)',
  'NORM.INV(0.95, 50, 10)',
  THREE,
  (p, mean, deviation) => (deviation <= 0 ? NUM_ERR : mean + deviation * normalInverse(p)),
);
ofNumbers('NORM.S.DIST(z, cumulative)', 'NORM.S.DIST(1.96, TRUE)', ['number', 'boolean'], (z, cumulative) =>
  cumulative ? normalShare(z) : normalDensity(z),
);
ofNumbers('NORM.S.INV(probability)', 'NORM.S.INV(0.975)', ['number'], normalInverse);
ofNumbers('GAUSS(z)', 'GAUSS(2)', ['number'], (z) => normalShare(z) - 0.5);
ofNumbers('PHI(x)', 'PHI(0.75)', ['number'], normalDensity);
ofNumbers('STANDARDIZE(x, mean, standard_dev)', 'STANDARDIZE(A1, 50, 10)', THREE, (x, mean, deviation) =>
  deviation <= 0 ? NUM_ERR : (x - mean) / deviation,
);
ofNumbers('FISHER(x)', 'FISHER(0.75)', ['number'], (x) => (Math.abs(x) >= 1 ? NUM_ERR : Math.atanh(x)));
ofNumbers('FISHERINV(y)', 'FISHERINV(0.97)', ['number'], Math.tanh);

ofNumbers(
  'LOGNORM.DIST(x, mean, standard_dev, cumulative)',
  'LOGNORM.DIST(A1, 3.5, 1.2, TRUE)',
  WITH_KIND,
  (x, mean, deviation, cumulative) => {
    if (x <= 0 || deviation <= 0) {
      return NUM_ERR;
    }
    const z = (Math.log(x) - mean) / deviation;
    return cumulative ? normalShare(z) : normalDensity(z) / (x * deviation);
  },
);
ofNumbers(
  'LOGNORM.INV(probability, mean, standard_dev)',
  'LOGNORM.INV(0.04, 3.5, 1.2)',
  THREE,
  (p, mean, deviation) => (deviation <= 0 ? NUM_ERR : Math.exp(mean + deviation * normalInverse(p))),
);

// ----- Waiting times -----

ofNumbers(
  'EXPON.DIST(x, lambda, cumulative)',
  'EXPON.DIST(0.2, 10, TRUE)',
  ['number', 'number', 'boolean'],
  (x, rate, cumulative) =>
    x < 0 || rate <= 0 ? NUM_ERR : cumulative ? -Math.expm1(-rate * x) : rate * Math.exp(-rate * x),
);
ofNumbers(
  'WEIBULL.DIST(x, alpha, beta, cumulative)',
  'WEIBULL.DIST(105, 20, 100, TRUE)',
  WITH_KIND,
  (x, shape, scale, cumulative) => {
    if (x < 0 || shape <= 0 || scale <= 0) {
      return NUM_ERR;
    }
    const power = (x / scale) ** shape;
    return cumulative ? -Math.expm1(-power) : (shape / scale) * (x / scale) ** (shape - 1) * Math.exp(-power);
  },
);

// ----- Gamma, and chi-squared as a kind of it -----

/** The density at 0, where the formula would divide by it. */
const atZero = (shape: number, whenOne: number): number => (shape > 1 ? 0 : shape === 1 ? whenOne : NaN);

function gammaAt(x: number, shape: number, scale: number, cumulative: boolean): number {
  if (x < 0 || shape <= 0 || scale <= 0) {
    return NaN;
  }
  if (cumulative) {
    return gammaShares(shape, x / scale).below;
  }
  return (x === 0 ? atZero(shape, 1) : gammaDensity(shape, x / scale)) / scale;
}

/** The value with the share `p` of a gamma distribution on one side of it. */
function gammaInverse(p: number, shape: number, scale: number, side: 'below' | 'above'): number {
  if (!isShare(p) || shape <= 0 || scale <= 0 || p === (side === 'below' ? 1 : 0)) {
    return NaN;
  }
  return p === (side === 'below' ? 0 : 1)
    ? 0
    : scale * whereReached((x) => gammaShares(shape, x)[side], p, 0, shape + 1, true);
}

ofNumbers('GAMMA(x)', 'GAMMA(2.5)', ['number'], gamma);
for (const name of ['GAMMALN', 'GAMMALN.PRECISE']) {
  ofNumbers(`${name}(x)`, `${name}(4)`, ['number'], (x) => (x <= 0 ? NUM_ERR : logGamma(x)));
}
ofNumbers('GAMMA.DIST(x, alpha, beta, cumulative)', 'GAMMA.DIST(10, 9, 2, TRUE)', WITH_KIND, gammaAt);
ofNumbers('GAMMA.INV(probability, alpha, beta)', 'GAMMA.INV(0.07, 9, 2)', THREE, (p, shape, scale) =>
  gammaInverse(p, shape, scale, 'below'),
);

ofNumbers(
  'CHISQ.DIST(x, deg_freedom, cumulative)',
  'CHISQ.DIST(0.5, 1, TRUE)',
  ['number', 'number', 'boolean'],
  (x, freedom, cumulative) => {
    const df = Math.trunc(freedom);
    return isFreedom(df) ? gammaAt(x, df / 2, 2, cumulative) : NUM_ERR;
  },
);
ofNumbers('CHISQ.DIST.RT(x, deg_freedom)', 'CHISQ.DIST.RT(18.3, 10)', ['number', 'number'], (x, freedom) => {
  const df = Math.trunc(freedom);
  return x < 0 || !isFreedom(df) ? NUM_ERR : gammaShares(df / 2, x / 2).above;
});
for (const [name, side] of [
  ['CHISQ.INV', 'below'],
  ['CHISQ.INV.RT', 'above'],
] as const) {
  ofNumbers(`${name}(probability, deg_freedom)`, `${name}(0.05, 10)`, ['number', 'number'], (p, freedom) => {
    const df = Math.trunc(freedom);
    return isFreedom(df) ? gammaInverse(p, df / 2, 2, side) : NUM_ERR;
  });
}

// ----- Beta -----

ofNumbers(
  'BETA.DIST(x, alpha, beta, cumulative, [A], [B])',
  'BETA.DIST(2, 8, 10, TRUE, 1, 3)',
  ['number', 'number', 'number', 'boolean', 'number?', 'number?'],
  (x, alpha, beta, cumulative, from = 0, to = 1) => {
    if (alpha <= 0 || beta <= 0 || x < from || x > to || from === to) {
      return NUM_ERR;
    }
    const [part, rest] = [(x - from) / (to - from), (to - x) / (to - from)];
    if (cumulative) {
      return betaShare(part, alpha, beta, rest);
    }
    const density =
      part === 0
        ? atZero(alpha, beta)
        : rest === 0
          ? atZero(beta, alpha)
          : betaFront(part, alpha, beta, rest) / (part * rest);
    return density / (to - from);
  },
);
ofNumbers(
  'BETA.INV(probability, alpha, beta, [A], [B])',
  'BETA.INV(0.685, 8, 10, 1, 3)',
  ['number', 'number', 'number', 'number?', 'number?'],
  (p, alpha, beta, from = 0, to = 1) => {
    if (alpha <= 0 || beta <= 0 || p <= 0 || p > 1 || from >= to) {
      return NUM_ERR;
    }
    return from + (to - from) * whereReached((x) => betaShare(x, alpha, beta), p, 0, 1);
  },
);

// ----- F -----

/** The share of an F distribution above `x`, or below it. */
function shareOfF(x: number, df1: number, df2: number, side: 'below' | 'above'): number {
  const all = df1 * x + df2;
  const [part, rest] = [(df1 * x) / all, df2 / all];
  return side === 'below' ? betaShare(part, df1 / 2, df2 / 2, rest) : betaShare(rest, df2 / 2, df1 / 2, part);
}

ofNumbers(
  'F.DIST(x, deg_freedom1, deg_freedom2, cumulative)',
  'F.DIST(15.2, 6, 4, TRUE)',
  WITH_KIND,
  (x, freedom1, freedom2, cumulative) => {
    const [df1, df2] = [Math.trunc(freedom1), Math.trunc(freedom2)];
    if (x < 0 || !isFreedom(df1) || !isFreedom(df2)) {
      return NUM_ERR;
    }
    if (cumulative) {
      return shareOfF(x, df1, df2, 'below');
    }
    const all = df1 * x + df2;
    return x === 0 ? atZero(df1 / 2, 1) : betaFront((df1 * x) / all, df1 / 2, df2 / 2, df2 / all) / x;
  },
);
ofNumbers(
  'F.DIST.RT(x, deg_freedom1, deg_freedom2)',
  'F.DIST.RT(15.2, 6, 4)',
  THREE,
  (x, freedom1, freedom2) => {
    const [df1, df2] = [Math.trunc(freedom1), Math.trunc(freedom2)];
    return x < 0 || !isFreedom(df1) || !isFreedom(df2) ? NUM_ERR : shareOfF(x, df1, df2, 'above');
  },
);
for (const [name, side] of [
  ['F.INV', 'below'],
  ['F.INV.RT', 'above'],
] as const) {
  ofNumbers(
    `${name}(probability, deg_freedom1, deg_freedom2)`,
    `${name}(0.01, 6, 4)`,
    THREE,
    (p, freedom1, freedom2) => {
      const [df1, df2] = [Math.trunc(freedom1), Math.trunc(freedom2)];
      if (!isShare(p) || !isFreedom(df1) || !isFreedom(df2) || p === (side === 'below' ? 1 : 0)) {
        return NUM_ERR;
      }
      return p === (side === 'below' ? 0 : 1)
        ? 0
        : whereReached((x) => shareOfF(x, df1, df2, side), p, 0, 4, true);
    },
  );
}

// ----- Student's t -----

/** The share of a t distribution further from 0 than `x`, on both sides together. */
export function tailsOfT(x: number, df: number): number {
  const all = df + x * x;
  return betaShare(df / all, df / 2, 0.5, (x * x) / all);
}

/** The `x` above 0 with the share `p` further from 0. */
const inverseOfT = (p: number, df: number): number =>
  p === 1 ? 0 : whereReached((x) => tailsOfT(x, df), p, 0, 4, true);

ofNumbers(
  'T.DIST(x, deg_freedom, cumulative)',
  'T.DIST(1.96, 60, TRUE)',
  ['number', 'number', 'boolean'],
  (x, freedom, cumulative) => {
    const df = Math.trunc(freedom);
    if (!isFreedom(df)) {
      return df === 0 ? DIV0_ERR : NUM_ERR;
    }
    if (cumulative) {
      return x > 0 ? 1 - tailsOfT(x, df) / 2 : tailsOfT(x, df) / 2;
    }
    return Math.exp(-((df + 1) / 2) * Math.log1p((x * x) / df) - logBeta(0.5, df / 2)) / Math.sqrt(df);
  },
);
ofNumbers('T.DIST.2T(x, deg_freedom)', 'T.DIST.2T(1.96, 60)', ['number', 'number'], (x, freedom) => {
  const df = Math.trunc(freedom);
  return x < 0 || !isFreedom(df) ? NUM_ERR : tailsOfT(x, df);
});
ofNumbers('T.DIST.RT(x, deg_freedom)', 'T.DIST.RT(1.96, 60)', ['number', 'number'], (x, freedom) => {
  const df = Math.trunc(freedom);
  return isFreedom(df) ? (x < 0 ? 1 - tailsOfT(x, df) / 2 : tailsOfT(x, df) / 2) : NUM_ERR;
});
ofNumbers('T.INV(probability, deg_freedom)', 'T.INV(0.95, 60)', ['number', 'number'], (p, freedom) => {
  const df = Math.trunc(freedom);
  if (p <= 0 || p >= 1 || !isFreedom(df)) {
    return NUM_ERR;
  }
  return p < 0.5 ? -inverseOfT(2 * p, df) : inverseOfT(2 * (1 - p), df);
});
ofNumbers('T.INV.2T(probability, deg_freedom)', 'T.INV.2T(0.05, 60)', ['number', 'number'], (p, freedom) => {
  const df = Math.trunc(freedom);
  return p <= 0 || p > 1 || !isFreedom(df) ? NUM_ERR : inverseOfT(p, df);
});

// ----- How sure a mean is -----

/** Half the width of the interval that a mean lies in with the certainty `1 − alpha`. */
function confidence(alpha: number, deviation: number, size: number, student: boolean): number | FormulaValue {
  const count = Math.trunc(size);
  if (alpha <= 0 || alpha >= 1 || deviation <= 0 || count < 1) {
    return NUM_ERR;
  }
  if (student && count === 1) {
    return DIV0_ERR;
  }
  const reach = student ? inverseOfT(alpha, count - 1) : -normalInverse(alpha / 2);
  return (reach * deviation) / Math.sqrt(count);
}
ofNumbers(
  'CONFIDENCE.NORM(alpha, standard_dev, size)',
  'CONFIDENCE.NORM(0.05, 2.5, 50)',
  THREE,
  (alpha, deviation, size) => confidence(alpha, deviation, size, false),
);
ofNumbers(
  'CONFIDENCE.T(alpha, standard_dev, size)',
  'CONFIDENCE.T(0.05, 2.5, 50)',
  THREE,
  (alpha, deviation, size) => confidence(alpha, deviation, size, true),
);

export const PROBABILITY_FUNCTIONS: readonly FunctionDef[] = defs;
