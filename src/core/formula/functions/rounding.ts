// SPDX-License-Identifier: MIT
/**
 * Rounding to a whole number, to a number of digits and to a multiple.
 */
import { decimal } from '../value';
import type { FunctionDef } from './contract';
import { DIV0_ERR, NUM_ERR, roundTo, SAME_DECIMAL } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

/**
 * How many steps make up `value`, as a whole number where binary falls just
 * short of one or past it (0.3 / 0.1 is 2.9999999999999996).
 */
function stepsIn(value: number, step: number): number {
  const steps = value / step;
  const whole = Math.round(steps);
  return Math.abs(steps - whole) <= Math.abs(steps) * SAME_DECIMAL ? whole : steps;
}

def({
  name: 'INT',
  signature: 'INT(number)',
  example: '=INT(A1)',
  category: 'math',
  takes: ['number'],
  apply: (value) => Math.floor(value),
});

def({
  name: 'TRUNC',
  signature: 'TRUNC(number, [num_digits])',
  example: '=TRUNC(A1, 1)',
  category: 'math',
  takes: ['number', 'number?'],
  apply: (value, digits = 0) => roundTo(value, digits, 'down') ?? NUM_ERR,
});

for (const name of ['CEILING', 'FLOOR'] as const) {
  const up = name === 'CEILING';
  def({
    name,
    signature: `${name}(number, significance)`,
    example: `=${name}(A1, 5)`,
    category: 'math',
    takes: ['number', 'number'],
    apply: (value, step) => {
      if (value === 0 || step === 0) {
        // No multiple of 0 is at or below another number; at or above, 0 is taken.
        return value === 0 || up ? 0 : DIV0_ERR;
      }
      if (value > 0 && step < 0) {
        return NUM_ERR;
      }
      // With both below 0 the steps count away from 0: CEILING(-2.5, -2) is -4.
      const steps = stepsIn(value, step);
      return decimal((up ? Math.ceil(steps) : Math.floor(steps)) * step);
    },
  });
  def({
    name: `${name}.MATH`,
    signature: `${name}.MATH(number, [significance], [mode])`,
    example: `=${name}.MATH(A1, 5)`,
    category: 'math',
    takes: ['number', 'number?', 'number?'],
    apply: (value, significance = 1, mode = 0) => {
      const step = Math.abs(significance);
      if (step === 0) {
        return 0;
      }
      // `mode` turns the direction around for numbers below 0.
      const steps = stepsIn(value, step);
      const upwards = up !== (value < 0 && mode !== 0);
      return decimal((upwards ? Math.ceil(steps) : Math.floor(steps)) * step);
    },
  });
}

def({
  name: 'MROUND',
  signature: 'MROUND(number, multiple)',
  example: '=MROUND(A1, 5)',
  category: 'math',
  takes: ['number', 'number'],
  apply: (value, step) => {
    if (value === 0 || step === 0) {
      return 0;
    }
    if (value > 0 !== step > 0) {
      return NUM_ERR;
    }
    return decimal((roundTo(value / step, 0, 'half') ?? 0) * step);
  },
});

for (const [name, rest] of [
  ['EVEN', 0],
  ['ODD', 1],
] as const) {
  def({
    name,
    signature: `${name}(number)`,
    example: `=${name}(A1)`,
    category: 'math',
    takes: ['number'],
    apply: (value) => {
      const whole = Math.ceil(Math.abs(value));
      const away = whole % 2 === rest ? whole : whole + 1;
      return value < 0 ? -away : away;
    },
  });
}

export const ROUNDING_FUNCTIONS: readonly FunctionDef[] = defs;
