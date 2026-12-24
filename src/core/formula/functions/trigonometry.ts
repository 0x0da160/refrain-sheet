// SPDX-License-Identifier: MIT
/**
 * Hyperbolic functions, and the reciprocals of the trigonometric ones.
 */
import { DIV0_ERR, NUM_ERR } from './helpers';
import { LARGEST_ANGLE } from './arithmetic';
import type { FunctionDef } from './contract';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

/** A result that is not a number, as `ACOSH(0)`, is `#NUM!` (see `numberValue`). */
const ofOne: ReadonlyArray<readonly [name: string, example: string, apply: (value: number) => number]> = [
  ['SINH', '=SINH(1)', Math.sinh],
  ['COSH', '=COSH(1)', Math.cosh],
  ['TANH', '=TANH(0.5)', Math.tanh],
  ['ASINH', '=ASINH(1)', Math.asinh],
  ['ACOSH', '=ACOSH(2)', Math.acosh],
  ['ATANH', '=ATANH(0.5)', Math.atanh],
  // Between 0 and π, as a cotangent has it.
  ['ACOT', '=ACOT(1)', (value) => Math.PI / 2 - Math.atan(value)],
  ['ACOTH', '=ACOTH(2)', (value) => Math.atanh(1 / value)],
];
for (const [name, example, apply] of ofOne) {
  def({ name, signature: `${name}(number)`, example, category: 'math', takes: ['number'], apply });
}

/** `1 / of(value)`, with no result where that is a division by 0. */
const ofAngle: ReadonlyArray<readonly [name: string, example: string, of: (value: number) => number]> = [
  ['COT', '=COT(PI()/4)', Math.tan],
  ['CSC', '=CSC(PI()/6)', Math.sin],
  ['SEC', '=SEC(PI()/3)', Math.cos],
  ['COTH', '=COTH(1)', Math.tanh],
  ['SECH', '=SECH(1)', Math.cosh],
  ['CSCH', '=CSCH(1)', Math.sinh],
];
for (const [name, example, of] of ofAngle) {
  def({
    name,
    signature: `${name}(number)`,
    example,
    category: 'math',
    takes: ['number'],
    apply: (value) => {
      if (Math.abs(value) >= LARGEST_ANGLE) {
        return NUM_ERR;
      }
      const below = of(value);
      return below === 0 ? DIV0_ERR : 1 / below;
    },
  });
}

export const TRIGONOMETRY_FUNCTIONS: readonly FunctionDef[] = defs;
