// SPDX-License-Identifier: MIT
/**
 * Counting: how many ways there are, how likely a number of successes is, and
 * whether two lists of numbers differ by more than chance.
 */
import { betaShare, gammaShares, logBeta, logGamma, normalShare } from '../special-functions';
import { flattenGrid, type FormulaValue, numberValue } from '../value';
import { type FnArg, type FunctionDef, functionGroup } from './contract';
import { DIV0_ERR, gridOf, NA_ERR, NUM_ERR, numberOf, optionalNumber, sameShape, variance } from './helpers';
import { valueFunctionGroup } from './per-cell';
import { tailsOfT } from './probability';
import { mean, numbersOf, pairsOf, total } from './samples';

const { defs, def } = valueFunctionGroup();

// ----- Ways -----

/** How many ways there are to take `some` of `all`; Infinity when a number cannot hold it. */
function waysToTake(all: number, some: number): number {
  const steps = Math.min(some, all - some);
  if (steps < 0) {
    return 0;
  }
  let product = 1;
  for (let i = 1; i <= steps && Number.isFinite(product); i++) {
    // Each step is a whole number; rounding keeps it one.
    product = Math.round((product * (all - steps + i)) / i);
  }
  return product;
}
const logWays = (all: number, some: number): number => -logBeta(all - some + 1, some + 1) - Math.log(all + 1);

def({
  name: 'COMBINA',
  signature: 'COMBINA(number, number_chosen)',
  example: '=COMBINA(4, 3)',
  category: 'math',
  takes: ['number', 'number'],
  apply: (from, taken) => {
    const [all, some] = [Math.trunc(from), Math.trunc(taken)];
    if (all < 0 || some < 0 || (all === 0 && some > 0)) {
      return NUM_ERR;
    }
    return some === 0 ? 1 : waysToTake(all + some - 1, some);
  },
});

def({
  name: 'PERMUTATIONA',
  signature: 'PERMUTATIONA(number, number_chosen)',
  example: '=PERMUTATIONA(3, 2)',
  category: 'statistics',
  takes: ['number', 'number'],
  apply: (from, taken) => {
    const [all, some] = [Math.trunc(from), Math.trunc(taken)];
    return all < 0 || some < 0 || (all === 0 && some > 0) ? NUM_ERR : all ** some;
  },
});

// ----- Successes -----

/** How likely exactly `hits` successes are in `trials`, each with the chance `p`. */
function binomial(hits: number, trials: number, p: number): number {
  const misses = trials - hits;
  const product = waysToTake(trials, hits) * p ** hits * (1 - p) ** misses;
  if (Number.isFinite(product) && product > 1e-290) {
    return product;
  }
  return p === 0 || p === 1
    ? Number(hits === (p === 0 ? 0 : trials))
    : Math.exp(logWays(trials, hits) + hits * Math.log(p) + misses * Math.log1p(-p));
}
const atMost = (hits: number, trials: number, p: number): number =>
  hits < 0 ? 0 : hits >= trials ? 1 : betaShare(1 - p, trials - hits, hits + 1, p);

def({
  name: 'BINOM.DIST',
  signature: 'BINOM.DIST(number_s, trials, probability_s, cumulative)',
  example: '=BINOM.DIST(6, 10, 0.5, FALSE)',
  category: 'statistics',
  takes: ['number', 'number', 'number', 'boolean'],
  apply: (successes, tries, p, cumulative) => {
    const [hits, trials] = [Math.trunc(successes), Math.trunc(tries)];
    if (hits < 0 || hits > trials || p < 0 || p > 1) {
      return NUM_ERR;
    }
    return cumulative ? atMost(hits, trials, p) : binomial(hits, trials, p);
  },
});

def({
  name: 'BINOM.DIST.RANGE',
  signature: 'BINOM.DIST.RANGE(trials, probability_s, number_s, [number_s2])',
  example: '=BINOM.DIST.RANGE(60, 0.75, 45, 50)',
  category: 'statistics',
  takes: ['number', 'number', 'number', 'number?'],
  apply: (tries, p, from, to) => {
    const [trials, low, high] = [Math.trunc(tries), Math.trunc(from), Math.trunc(to ?? from)];
    if (trials < 0 || p < 0 || p > 1 || low < 0 || low > trials || high < low || high > trials) {
      return NUM_ERR;
    }
    return low === high ? binomial(low, trials, p) : atMost(high, trials, p) - atMost(low - 1, trials, p);
  },
});

def({
  name: 'BINOM.INV',
  signature: 'BINOM.INV(trials, probability_s, alpha)',
  example: '=BINOM.INV(6, 0.5, 0.75)',
  category: 'statistics',
  takes: ['number', 'number', 'number'],
  apply: (tries, p, alpha) => {
    const trials = Math.trunc(tries);
    if (trials < 0 || p < 0 || p > 1 || alpha < 0 || alpha > 1) {
      return NUM_ERR;
    }
    if (alpha === 0 || p === 0 || p === 1) {
      return alpha === 0 || p === 0 ? 0 : trials;
    }
    // The fewest successes whose share reaches alpha, looked for by halving.
    let [low, high] = [0, trials];
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (atMost(middle, trials, p) >= alpha * (1 - 1e-14)) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    return low;
  },
});

def({
  name: 'NEGBINOM.DIST',
  signature: 'NEGBINOM.DIST(number_f, number_s, probability_s, cumulative)',
  example: '=NEGBINOM.DIST(10, 5, 0.25, TRUE)',
  category: 'statistics',
  takes: ['number', 'number', 'number', 'boolean'],
  apply: (failures, successes, p, cumulative) => {
    const [misses, hits] = [Math.trunc(failures), Math.trunc(successes)];
    if (misses < 0 || hits < 1 || p < 0 || p > 1) {
      return NUM_ERR;
    }
    return cumulative
      ? betaShare(p, hits, misses + 1)
      : (binomial(hits, misses + hits, p) * hits) / (misses + hits);
  },
});

def({
  name: 'POISSON.DIST',
  signature: 'POISSON.DIST(x, mean, cumulative)',
  example: '=POISSON.DIST(2, 5, TRUE)',
  category: 'statistics',
  takes: ['number', 'number', 'boolean'],
  apply: (events, expected, cumulative) => {
    const count = Math.trunc(events);
    if (count < 0 || expected < 0) {
      return NUM_ERR;
    }
    if (cumulative) {
      return gammaShares(count + 1, expected).above;
    }
    return expected === 0
      ? Number(count === 0)
      : Math.exp(count * Math.log(expected) - expected - logGamma(count + 1));
  },
});

def({
  name: 'HYPGEOM.DIST',
  signature: 'HYPGEOM.DIST(sample_s, number_sample, population_s, number_pop, cumulative)',
  example: '=HYPGEOM.DIST(1, 4, 8, 20, TRUE)',
  category: 'statistics',
  takes: ['number', 'number', 'number', 'number', 'boolean'],
  apply: (successes, size, allSuccesses, population, cumulative) => {
    const [hits, taken, good, all] = [successes, size, allSuccesses, population].map(Math.trunc);
    const fewest = Math.max(0, taken - all + good);
    if (hits < fewest || hits > Math.min(taken, good) || taken < 1 || taken > all || good < 1 || good > all) {
      return NUM_ERR;
    }
    const whole = waysToTake(all, taken);
    const chance = (count: number): number => {
      const ways = waysToTake(good, count) * waysToTake(all - good, taken - count);
      return Number.isFinite(whole) && Number.isFinite(ways)
        ? ways / whole
        : Math.exp(logWays(good, count) + logWays(all - good, taken - count) - logWays(all, taken));
    };
    // From the most likely side down, until nothing more is added.
    let sum = chance(hits);
    for (let count = hits - 1; cumulative && count >= fewest; count--) {
      sum += chance(count);
    }
    return Math.min(1, sum);
  },
});

const lists = functionGroup();

lists.def({
  name: 'PROB',
  minArgs: 3,
  maxArgs: 4,
  signature: 'PROB(x_range, prob_range, lower_limit, [upper_limit])',
  example: '=PROB(A1:A4, B1:B4, 1, 3)',
  category: 'statistics',
  call: (args) => {
    const pairs = pairsOf(args[0], args[1]);
    const lower = numberOf(args[2]);
    if (!('x' in pairs)) {
      return pairs;
    }
    if (!lower.ok) {
      return lower.error;
    }
    const upper = optionalNumber(args, 3, lower.n);
    if (!upper.ok) {
      return upper.error;
    }
    const { x, y: chances } = pairs;
    if (chances.some((chance) => chance <= 0 || chance > 1) || Math.abs(total(chances) - 1) > 1e-10) {
      return NUM_ERR;
    }
    return numberValue(total(chances.filter((_chance, i) => x[i] >= lower.n && x[i] <= upper.n)));
  },
});

// ----- Chance or not -----

lists.def({
  name: 'CHISQ.TEST',
  minArgs: 2,
  maxArgs: 2,
  signature: 'CHISQ.TEST(actual_range, expected_range)',
  example: '=CHISQ.TEST(A1:B3, C1:D3)',
  category: 'statistics',
  call: (args) => {
    const [actual, expected] = args.map(gridOf);
    if (!actual.ok || !expected.ok) {
      return actual.ok ? (expected as { error: FormulaValue }).error : actual.error;
    }
    const { rows, cols } = actual.grid;
    if (!sameShape(actual.grid, expected.grid) || rows * cols === 1) {
      return NA_ERR;
    }
    const wanted = flattenGrid(expected.grid);
    let distance = 0;
    for (const [i, found] of flattenGrid(actual.grid).entries()) {
      const mark = wanted[i];
      if (found.type === 'error' || mark.type === 'error') {
        return found.type === 'error' ? found : mark;
      }
      if (found.type === 'number' && mark.type === 'number') {
        if (mark.value === 0) {
          return DIV0_ERR;
        }
        distance += (found.value - mark.value) ** 2 / mark.value;
      }
    }
    const freedom = rows > 1 && cols > 1 ? (rows - 1) * (cols - 1) : rows * cols - 1;
    return distance < 0 ? NUM_ERR : numberValue(gammaShares(freedom / 2, distance / 2).above);
  },
});

/** The numbers of two arguments, each on its own. */
function twoLists(args: readonly FnArg[]): { a: number[]; b: number[] } | FormulaValue {
  const a = numbersOf([args[0]]);
  const b = numbersOf([args[1]]);
  return !Array.isArray(a) ? a : !Array.isArray(b) ? b : { a, b };
}

lists.def({
  name: 'F.TEST',
  minArgs: 2,
  maxArgs: 2,
  signature: 'F.TEST(array1, array2)',
  example: '=F.TEST(A1:A10, B1:B10)',
  category: 'statistics',
  call: (args) => {
    const samples = twoLists(args);
    if (!('a' in samples)) {
      return samples;
    }
    const [first, second] = [variance(samples.a, false), variance(samples.b, false)];
    if (!first || !second) {
      return DIV0_ERR;
    }
    const [df1, df2] = [samples.a.length - 1, samples.b.length - 1];
    const all = df1 * first + df2 * second;
    const above = betaShare((df2 * second) / all, df2 / 2, df1 / 2, (df1 * first) / all);
    return numberValue(2 * Math.min(above, 1 - above));
  },
});

lists.def({
  name: 'T.TEST',
  minArgs: 4,
  maxArgs: 4,
  signature: 'T.TEST(array1, array2, tails, type)',
  example: '=T.TEST(A1:A10, B1:B10, 2, 1)',
  category: 'statistics',
  call: (args) => {
    const [tailsRead, typeRead] = [numberOf(args[2]), numberOf(args[3])];
    if (!tailsRead.ok || !typeRead.ok) {
      return tailsRead.ok ? (typeRead as { error: FormulaValue }).error : tailsRead.error;
    }
    const [tails, type] = [Math.trunc(tailsRead.n), Math.trunc(typeRead.n)];
    if (tails < 1 || tails > 2 || type < 1 || type > 3) {
      return NUM_ERR;
    }
    const found = type === 1 ? pairedT(args) : separateT(args, type === 2);
    if (!('t' in found)) {
      return found;
    }
    const { t, freedom } = found;
    return Number.isFinite(t) && freedom > 0
      ? numberValue((tailsOfT(Math.abs(t), freedom) * tails) / 2)
      : DIV0_ERR;
  },
});

type Student = { t: number; freedom: number };

/** How far apart two lists are whose numbers go together, as before and after. */
function pairedT(args: readonly FnArg[]): Student | FormulaValue {
  const pairs = pairsOf(args[0], args[1]);
  if (!('x' in pairs)) {
    return pairs;
  }
  const changes = pairs.x.map((value, i) => value - pairs.y[i]);
  const spread = variance(changes, false) ?? NaN;
  return { t: mean(changes) / Math.sqrt(spread / changes.length), freedom: changes.length - 1 };
}

/** The same for two lists of their own, taken to spread alike or each in its own way. */
function separateT(args: readonly FnArg[], alike: boolean): Student | FormulaValue {
  const samples = twoLists(args);
  if (!('a' in samples)) {
    return samples;
  }
  const { a, b } = samples;
  const [spreadA, spreadB] = [variance(a, false) ?? NaN, variance(b, false) ?? NaN];
  const apart = mean(a) - mean(b);
  if (alike) {
    const freedom = a.length + b.length - 2;
    const together = ((a.length - 1) * spreadA + (b.length - 1) * spreadB) / freedom;
    return { t: apart / Math.sqrt(together * (1 / a.length + 1 / b.length)), freedom };
  }
  const [shareA, shareB] = [spreadA / a.length, spreadB / b.length];
  return {
    t: apart / Math.sqrt(shareA + shareB),
    // Welch's degrees of freedom, which are not whole.
    freedom: (shareA + shareB) ** 2 / (shareA ** 2 / (a.length - 1) + shareB ** 2 / (b.length - 1)),
  };
}

lists.def({
  name: 'Z.TEST',
  minArgs: 2,
  maxArgs: 3,
  signature: 'Z.TEST(array, x, [sigma])',
  example: '=Z.TEST(A1:A10, 4)',
  category: 'statistics',
  call: (args) => {
    const numbers = numbersOf([args[0]]);
    const x = numberOf(args[1]);
    if (!Array.isArray(numbers)) {
      return numbers;
    }
    if (!x.ok) {
      return x.error;
    }
    if (numbers.length === 0) {
      return NA_ERR;
    }
    const sigma = optionalNumber(args, 2, Math.sqrt(variance(numbers, false) ?? 0));
    if (!sigma.ok) {
      return sigma.error;
    }
    if (sigma.n <= 0) {
      return sigma.provided ? NUM_ERR : DIV0_ERR;
    }
    return numberValue(normalShare(-(mean(numbers) - x.n) / (sigma.n / Math.sqrt(numbers.length))));
  },
});

export const CHANCE_FUNCTIONS: readonly FunctionDef[] = [...defs, ...lists.defs];
