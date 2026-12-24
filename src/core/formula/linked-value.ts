// SPDX-License-Identifier: MIT
/**
 * Values that lead somewhere, which `HYPERLINK` gives.
 *
 * Where one leads is kept beside the value and not in it, so a result that
 * comes from `HYPERLINK` is a text or a number like any other: it is
 * compared, sorted, written and calculated with the same way. A function that
 * hands the value on, as `IF` does, hands on where it leads; one that makes a
 * new value of it (`&`, `UPPER`) does not.
 */
import type { FormulaValue } from './value';

const targets = new WeakMap<FormulaValue, string>();

/** `value` as one of its own, which leads to `target`. */
export function linkedValue(value: FormulaValue, target: string): FormulaValue {
  const linked = { ...value };
  targets.set(linked, target);
  return linked;
}

/** Where a value leads, or null when it leads nowhere. */
export const valueTarget = (value: FormulaValue): string | null => targets.get(value) || null;
