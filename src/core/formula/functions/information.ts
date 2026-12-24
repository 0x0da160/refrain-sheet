// SPDX-License-Identifier: MIT
/**
 * What kind of value a cell holds, and values as one of the kinds.
 */
import type { FormulaValue } from '../value';
import { type FunctionDef, functionGroup } from './contract';
import { isBlank, NA_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

const isNotAvailable = (value: FormulaValue): boolean => value.type === 'error' && value.code === '#N/A';

/** These answer about an error instead of passing it on. */
const tests: ReadonlyArray<readonly [name: string, test: (value: FormulaValue) => boolean]> = [
  ['ISBLANK', isBlank],
  ['ISNUMBER', (value) => value.type === 'number'],
  ['ISTEXT', (value) => value.type === 'string'],
  ['ISNONTEXT', (value) => value.type !== 'string'],
  ['ISLOGICAL', (value) => value.type === 'boolean'],
  ['ISERROR', (value) => value.type === 'error'],
  ['ISERR', (value) => value.type === 'error' && !isNotAvailable(value)],
  ['ISNA', isNotAvailable],
];
for (const [name, test] of tests) {
  def({
    name,
    signature: `${name}(value)`,
    example: `=${name}(A1)`,
    category: 'information',
    takes: ['value'],
    apply: test,
  });
}

for (const [name, rest] of [
  ['ISEVEN', 0],
  ['ISODD', 1],
] as const) {
  def({
    name,
    signature: `${name}(number)`,
    example: `=${name}(A1)`,
    category: 'information',
    takes: ['number'],
    apply: (value) => Math.trunc(Math.abs(value)) % 2 === rest,
  });
}

def({
  name: 'N',
  signature: 'N(value)',
  example: '=N(A1>0)',
  category: 'information',
  takes: ['value'],
  apply: (value) => (value.type === 'boolean' ? Number(value.value) : isNumberOrError(value) ? value : 0),
});

def({
  name: 'T',
  signature: 'T(value)',
  example: '=T(A1)',
  category: 'information',
  takes: ['value'],
  apply: (value) => (value.type === 'string' || value.type === 'error' ? value : ''),
});

const isNumberOrError = (value: FormulaValue): boolean => value.type === 'number' || value.type === 'error';

const constants = functionGroup();

constants.def({
  name: 'NA',
  minArgs: 0,
  maxArgs: 0,
  signature: 'NA()',
  example: '=NA()',
  category: 'information',
  call: () => NA_ERR,
});

export const INFORMATION_FUNCTIONS: readonly FunctionDef[] = [...defs, ...constants.defs];
