// SPDX-License-Identifier: MIT
/**
 * `RAND`, `RANDBETWEEN` and `RANDARRAY`.
 *
 * A random number is worked out from the clock of the recalculation, the
 * formula's cell and how many the formula has drawn before. It is new each
 * time the workbook recalculates, as `NOW()` is, and the same however often
 * the engine evaluates the cell within one recalculation, so an array and
 * the cell it starts from cannot disagree. It is not for secrets.
 */
import { MAX_ARRAY_CELLS, numberValue } from '../value';
import { type FnContext, type FunctionDef, functionGroup } from './contract';
import {
  boundedGrid,
  gridOrScalar,
  NUM_ERR,
  numberOf,
  optionalBoolean,
  optionalNumber,
  VALUE_ERR,
} from './helpers';

const { defs, def } = functionGroup();

/** Mixes whole numbers into 32 bits (the steps of MurmurHash3). */
function mix(seed: number, parts: readonly number[]): number {
  let hash = seed;
  for (const part of parts) {
    let bits = Math.imul(part, 0xcc9e2d51);
    bits = Math.imul((bits << 15) | (bits >>> 17), 0x1b873593);
    hash ^= bits;
    hash = (Math.imul((hash << 13) | (hash >>> 19), 5) + 0xe6546b64) | 0;
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** The next random number of a formula: 0 or more, and less than 1. */
function draw(ctx: FnContext): number {
  ctx.draws = (ctx.draws ?? 0) + 1;
  const { nowMs, sheet = 0, cell, draws } = ctx;
  const parts = [nowMs % 2 ** 32, Math.floor(nowMs / 2 ** 32), sheet, cell?.row ?? 0, cell?.col ?? 0, draws];
  // 53 random bits, as many as a number between 0 and 1 holds.
  const high = mix(0x9747b28c, parts) >>> 5;
  const low = mix(0x3c6ef372, parts) >>> 6;
  return (high * 2 ** 26 + low) / 2 ** 53;
}

def({
  name: 'RAND',
  minArgs: 0,
  maxArgs: 0,
  signature: 'RAND()',
  example: '=RAND()',
  category: 'math',
  volatile: true,
  call: (_args, ctx) => numberValue(draw(ctx)),
});

def({
  name: 'RANDBETWEEN',
  minArgs: 2,
  maxArgs: 2,
  signature: 'RANDBETWEEN(bottom, top)',
  example: '=RANDBETWEEN(1, 6)',
  category: 'math',
  volatile: true,
  call: (args, ctx) => {
    const bottom = numberOf(args[0]);
    if (!bottom.ok) {
      return bottom.error;
    }
    const top = numberOf(args[1]);
    if (!top.ok) {
      return top.error;
    }
    const first = Math.ceil(bottom.n);
    const last = Math.floor(top.n);
    return first > last ? NUM_ERR : numberValue(first + Math.floor(draw(ctx) * (last - first + 1)));
  },
});

def({
  name: 'RANDARRAY',
  minArgs: 0,
  maxArgs: 5,
  signature: 'RANDARRAY([rows], [columns], [min], [max], [whole_number])',
  example: '=RANDARRAY(5, 2, 1, 100, TRUE)',
  category: 'math',
  volatile: true,
  dynamic: true,
  call: (args, ctx) => {
    const [rows, cols, min, max] = [1, 1, 0, 1].map((fallback, i) => optionalNumber(args, i, fallback));
    const whole = optionalBoolean(args, 4, false);
    if (!rows.ok || !cols.ok || !min.ok || !max.ok || !whole.ok) {
      const wrong = [rows, cols, min, max, whole].find((read) => !read.ok);
      return wrong?.ok === false ? wrong.error : VALUE_ERR;
    }
    const [height, width] = [Math.trunc(rows.n), Math.trunc(cols.n)];
    if (height < 1 || width < 1 || min.n > max.n) {
      return VALUE_ERR;
    }
    if (whole.b && !(Number.isInteger(min.n) && Number.isInteger(max.n))) {
      return VALUE_ERR;
    }
    if (height * width > MAX_ARRAY_CELLS) {
      return NUM_ERR;
    }
    const next = (): number =>
      whole.b ? min.n + Math.floor(draw(ctx) * (max.n - min.n + 1)) : min.n + draw(ctx) * (max.n - min.n);
    return gridOrScalar(
      boundedGrid(
        Array.from({ length: height }, () => Array.from({ length: width }, () => numberValue(next()))),
      ),
    );
  },
});

export const RANDOM_FUNCTIONS: readonly FunctionDef[] = defs;
