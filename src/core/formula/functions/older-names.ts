// SPDX-License-Identifier: MIT
/**
 * Functions under the names they had before: a formula keeps the name it was
 * written with. Most do what the function of the newer name does; the others
 * take other arguments and are worked out through it.
 */
import { booleanValue, type FormulaValue, numberValue, scalarGrid } from '../value';
import type { FnArg, FunctionDef } from './contract';
import { NUM_ERR, numberOf } from './helpers';

/** The same function: the older name, and the newer one. */
const SAME: Readonly<Record<string, string>> = {
  BETAINV: 'BETA.INV',
  BINOMDIST: 'BINOM.DIST',
  'CEILING.PRECISE': 'CEILING.MATH',
  CHIDIST: 'CHISQ.DIST.RT',
  CHIINV: 'CHISQ.INV.RT',
  CHITEST: 'CHISQ.TEST',
  CONFIDENCE: 'CONFIDENCE.NORM',
  COVAR: 'COVARIANCE.P',
  CRITBINOM: 'BINOM.INV',
  DBCS: 'JIS',
  EXPONDIST: 'EXPON.DIST',
  FDIST: 'F.DIST.RT',
  FINV: 'F.INV.RT',
  'FLOOR.PRECISE': 'FLOOR.MATH',
  FORECAST: 'FORECAST.LINEAR',
  FTEST: 'F.TEST',
  GAMMADIST: 'GAMMA.DIST',
  GAMMAINV: 'GAMMA.INV',
  'ISO.CEILING': 'CEILING.MATH',
  LOGINV: 'LOGNORM.INV',
  MODE: 'MODE.SNGL',
  NORMDIST: 'NORM.DIST',
  NORMINV: 'NORM.INV',
  NORMSINV: 'NORM.S.INV',
  PERCENTILE: 'PERCENTILE.INC',
  PERCENTRANK: 'PERCENTRANK.INC',
  POISSON: 'POISSON.DIST',
  QUARTILE: 'QUARTILE.INC',
  RANK: 'RANK.EQ',
  STDEV: 'STDEV.S',
  STDEVP: 'STDEV.P',
  TINV: 'T.INV.2T',
  TTEST: 'T.TEST',
  VAR: 'VAR.S',
  VARP: 'VAR.P',
  WEIBULL: 'WEIBULL.DIST',
  ZTEST: 'Z.TEST',
};

/** The functions without the last argument of the newer ones, which says how negative numbers are rounded. */
const WITHOUT_MODE = new Set(['CEILING.PRECISE', 'FLOOR.PRECISE', 'ISO.CEILING']);

/** Those whose arguments differ: how many there are, and what the newer function is given for them. */
const OTHERS: ReadonlyArray<
  Pick<FunctionDef, 'name' | 'minArgs' | 'maxArgs' | 'signature' | 'example'> & {
    readonly newer: string;
    readonly given: (args: readonly FnArg[]) => readonly FnArg[];
  }
> = [
  {
    name: 'BETADIST',
    newer: 'BETA.DIST',
    minArgs: 3,
    maxArgs: 5,
    signature: 'BETADIST(x, alpha, beta, [A], [B])',
    example: '=BETADIST(2, 8, 10, 1, 3)',
    given: (args) => [...args.slice(0, 3), known(booleanValue(true)), ...args.slice(3)],
  },
  {
    name: 'HYPGEOMDIST',
    newer: 'HYPGEOM.DIST',
    minArgs: 4,
    maxArgs: 4,
    signature: 'HYPGEOMDIST(sample_s, number_sample, population_s, number_pop)',
    example: '=HYPGEOMDIST(1, 4, 8, 20)',
    given: (args) => [...args, known(booleanValue(false))],
  },
  {
    name: 'LOGNORMDIST',
    newer: 'LOGNORM.DIST',
    minArgs: 3,
    maxArgs: 3,
    signature: 'LOGNORMDIST(x, mean, standard_dev)',
    example: '=LOGNORMDIST(4, 3.5, 1.2)',
    given: (args) => [...args, known(booleanValue(true))],
  },
  {
    name: 'NEGBINOMDIST',
    newer: 'NEGBINOM.DIST',
    minArgs: 3,
    maxArgs: 3,
    signature: 'NEGBINOMDIST(number_f, number_s, probability_s)',
    example: '=NEGBINOMDIST(10, 5, 0.25)',
    given: (args) => [...args, known(booleanValue(false))],
  },
  {
    name: 'NORMSDIST',
    newer: 'NORM.S.DIST',
    minArgs: 1,
    maxArgs: 1,
    signature: 'NORMSDIST(z)',
    example: '=NORMSDIST(1.96)',
    given: (args) => [...args, known(booleanValue(true))],
  },
];

/** An argument that is one value. */
function known(value: FormulaValue): FnArg {
  return {
    value: () => value,
    grid: () => ({ ok: true, grid: scalarGrid(value) }),
    isRange: () => false,
    isOmitted: () => false,
  };
}

/** `TDIST(x, df, tails)`: the share on both sides, or half of it. */
function studentTails(twoTails: FunctionDef): FunctionDef {
  return {
    ...twoTails,
    name: 'TDIST',
    minArgs: 3,
    maxArgs: 3,
    signature: 'TDIST(x, deg_freedom, tails)',
    example: '=TDIST(1.96, 60, 2)',
    category: 'compatibility',
    olderNameOf: twoTails.name,
    call: (args, ctx) => {
      const tails = numberOf(args[2]);
      if (!tails.ok) {
        return tails.error;
      }
      const sides = Math.trunc(tails.n);
      const both = twoTails.call(args.slice(0, 2), ctx);
      if (sides !== 1 && sides !== 2) {
        return NUM_ERR;
      }
      return sides === 1 && 'type' in both && both.type === 'number' ? numberValue(both.value / 2) : both;
    },
  };
}

/** The functions of the older names, for those of the newer ones among `defs`. */
export function olderNames(defs: readonly FunctionDef[]): FunctionDef[] {
  const newer = new Map(defs.map((entry) => [entry.name, entry]));
  const same = Object.entries(SAME).map(([name, now]): FunctionDef => {
    const entry = newer.get(now)!;
    const renamed = (text: string): string => text.replace(`${now}(`, `${name}(`);
    return {
      ...entry,
      ...(WITHOUT_MODE.has(name) ? { maxArgs: 2 } : {}),
      name,
      signature: WITHOUT_MODE.has(name) ? `${name}(number, [significance])` : renamed(entry.signature),
      example: renamed(entry.example),
      category: 'compatibility',
      olderNameOf: now,
    };
  });
  const others = OTHERS.map(({ newer: now, given, ...entry }): FunctionDef => {
    const by = newer.get(now)!;
    return {
      ...by,
      ...entry,
      category: 'compatibility',
      olderNameOf: now,
      call: (args, ctx) => by.call(given(args), ctx),
    };
  });
  return [...same, ...others, studentTails(newer.get('T.DIST.2T')!)];
}
