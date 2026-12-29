// SPDX-License-Identifier: MIT
/** Formulas when a defined name is called something else. */
import { type AstNode, partsOf } from './ast';
import { parseFormulaPlaces } from './parser';

/**
 * `src` with `to` for each defined name that `isIt` says is the renamed one.
 * It is asked with the worksheet written before the name, which stays. A
 * variable of the same name is another thing and keeps its own.
 */
export function withNameChanged(
  src: string,
  isIt: (name: string, sheet: string | undefined) => boolean,
  to: string,
): string {
  const { parsed, places } = parseFormulaPlaces(src, () => true);
  if (!parsed.ok) {
    return src;
  }
  const found: Array<{ start: number; end: number }> = [];
  const collect = (ast: AstNode): void => {
    if (
      ast.kind === 'named' ? isIt(ast.name, ast.sheet) : ast.kind === 'function' && isIt(ast.name, undefined)
    ) {
      const { start, end } = places.get(ast)!;
      found.push({ start: Math.max(start, src.lastIndexOf('!', end - 1) + 1), end });
    }
    partsOf(ast).forEach(collect);
  };
  collect(parsed.ast);
  return found
    .sort((a, b) => b.start - a.start)
    .reduce((out, { start, end }) => out.slice(0, start) + to + out.slice(end), src);
}
