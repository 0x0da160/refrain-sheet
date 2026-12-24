// SPDX-License-Identifier: MIT
/**
 * How the looks that rules give a cell come together with each other and with
 * the cell's own. A part of a look, such as the fill or one border, is taken
 * whole: a rule's plain fill leaves nothing of a pattern under it.
 */
import type { CellStyle } from '../cell/style';
import type { ConditionalStyle } from './rule';

const PARTS = [
  ['textColor'],
  ['bold'],
  ['italic'],
  ['underline', 'doubleUnderline'],
  ['strike'],
  ['backgroundColor', 'fillPattern', 'patternColor', 'fillGradient'],
  ['numberFormat'],
  ['borderTop', 'borderTopStyle', 'borderTopWidth', 'borderTopDash'],
  ['borderRight', 'borderRightStyle', 'borderRightWidth', 'borderRightDash'],
  ['borderBottom', 'borderBottomStyle', 'borderBottomWidth', 'borderBottomDash'],
  ['borderLeft', 'borderLeftStyle', 'borderLeftWidth', 'borderLeftDash'],
] as const satisfies ReadonlyArray<ReadonlyArray<keyof ConditionalStyle>>;

const sets = (style: ConditionalStyle, part: ReadonlyArray<keyof ConditionalStyle>): boolean =>
  part.some((key) => style[key] !== undefined);

/** `first` with the parts of `second` that it does not set. */
export function stylesTogether(first: ConditionalStyle, second: ConditionalStyle): ConditionalStyle {
  const out: ConditionalStyle = { ...first };
  for (const part of PARTS) {
    if (!sets(first, part)) {
      part.forEach((key) => take(out, second, key));
    }
  }
  return out;
}

/** A cell's own style with what rules make of it on top. */
export function styleUnder(own: CellStyle | null, rules: ConditionalStyle): CellStyle | null {
  const out: CellStyle = { ...own };
  for (const part of PARTS) {
    if (sets(rules, part)) {
      part.forEach((key) => {
        delete out[key];
        // Of a cell's own flags only the ones that are on are kept.
        if (rules[key] !== false) take(out, rules, key);
      });
    }
  }
  return Object.keys(out).length === 0 ? null : out;
}

function take<K extends keyof ConditionalStyle>(
  into: ConditionalStyle,
  from: ConditionalStyle,
  key: K,
): void {
  if (from[key] !== undefined) {
    into[key] = from[key];
  }
}

export const isEmptyStyle = (style: ConditionalStyle): boolean => PARTS.every((part) => !sets(style, part));
