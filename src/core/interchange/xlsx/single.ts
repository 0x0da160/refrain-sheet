// SPDX-License-Identifier: MIT
import { parseFormula } from '../../formula';

/** `@` before `text`, which is a part of a formula, for the one value it stands for where it is several. */
export function asSingle(text: string): string {
  const parsed = parseFormula(`=@${text}`, () => true);
  return parsed.ok && parsed.ast.kind === 'single' ? `@${text}` : `@(${text})`;
}
