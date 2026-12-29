// SPDX-License-Identifier: MIT
/**
 * What else in an `.xlsx` file goes by a defined name: charts, controls,
 * pivot tables, links, and formulas the app shows only the results of. The app
 * does not write these again, so a name they use stays in the file.
 */
import { nameKey } from '../../../formula/names';
import type { XlsxPackage } from '../package';
import { XmlScanner } from '../xml';

/** The parts looked at, and those on the way to them, by their relationship types. */
const PARTS = new Set([
  ...['worksheet', 'chartsheet', 'drawing', 'vmldrawing', 'chart', 'chartex', 'ctrlprop'],
  'pivotcachedefinition',
]);
/** The attributes that have a formula, or the name itself. */
const FORMULAS = ['textlink', 'fmlaLink', 'fmlaRange', 'fmlaTxbx', 'linkedCell', 'listFillRange'];

/** Whether the app has the formula of a cell itself, by its place as `B2` in the worksheet at `path`. */
export type OwnFormula = (path: string, cell: string | null) => boolean;

/** Those of `names`, by their {@link nameKey}s, that are used beside the formulas the app has. */
export function namesStillUsed(
  pack: XlsxPackage,
  book: string,
  names: ReadonlySet<string>,
  isOwn: OwnFormula,
): Set<string> {
  const used = new Set<string>();
  const parts = new Set([book]);
  const look = (formula: string): void => {
    for (const word of formula.split(/[^\p{L}\p{M}\p{N}_.?\\\u30FB\u30FC\uFF65]+/u)) {
      if (names.has(nameKey(word))) used.add(nameKey(word));
    }
  };
  for (const path of parts) {
    for (const { type, target, external } of pack.rels(path)) {
      if (!external && PARTS.has(type)) parts.add(target);
    }
    const xml = path === book ? null : pack.text(path);
    const upper = xml?.toUpperCase() ?? '';
    if (xml && [...names].some((name) => upper.includes(name))) {
      lookThrough(xml, look, (cell) => isOwn(path, cell));
    }
  }
  return used;
}

function lookThrough(
  xml: string,
  look: (formula: string) => void,
  isOwn: (cell: string | null) => boolean,
): void {
  const scan = new XmlScanner(xml);
  let cell: string | null = null;
  while (scan.next()) {
    const { name, closing } = scan;
    if (closing) {
      if ((name === 'f' && !(cell && isOwn(cell))) || /^Fmla/.test(name)) look(scan.text());
      if (name === 'c') cell = null;
      continue;
    }
    if (name === 'c') {
      cell = scan.attr('r');
    } else if (name === 'hyperlink') {
      look(scan.attr('location') ?? '');
    } else if (name === 'worksheetSource') {
      look(scan.attr('name') ?? '');
    }
    for (const attribute of FORMULAS) {
      look(scan.attr(attribute) ?? '');
    }
  }
}
