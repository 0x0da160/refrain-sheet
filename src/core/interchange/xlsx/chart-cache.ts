// SPDX-License-Identifier: MIT
/**
 * The values a chart part keeps of the cells it shows, for programs that do
 * not compute the cells. They change with the cells: a chart with old ones
 * would show these where it is only looked at.
 */
import { type FormulaValue, isFormula } from '../../formula';
import { formatCellValue } from '../../workbook/cell-number-format';
import type { RsfDocument } from '../../workbook/rsf-document';
import type { Worksheet } from '../../workbook/worksheet';
import { cellCount, readArea } from './area';
import { readOperand } from './cell-reader';
import type { FormulaScope } from './formula-read';
import { attrOf, innerText, mapElements, onTag, withText } from './moved-xml';
import type { XlsxPackage } from './package';
import type { PackagePatch } from './package-patch';
import { onChild, prefixOf, putTogether, type RawChild, takeApart, withAttr } from './raw-xml';
import { escapeXml, numAttr } from './xml';

/** A reference with the values of its cells, one after the other. */
const REFS = ['strRef', 'numRef'];
const CACHES = ['strCache', 'numCache'];
/** The most cells of one reference whose values are looked at. */
const MAX_CELLS = 100_000;

/** How many cells a reference such as `Sheet1!$A$1:$A$9` names; null when it is another formula. */
function countOf(formula: string): number | null {
  const area = readArea(formula.slice(formula.lastIndexOf('!') + 1));
  return area && cellCount(area);
}

/** Every reference in `xml` that has values stored as `change` gives it back. */
const mapRefs = (xml: string, change: (ref: string) => string): string =>
  mapElements(
    xml,
    new Map(
      REFS.map((name) => [
        name,
        (ref) => (takeApart(ref).children.some((own) => CACHES.includes(own.name)) ? change(ref) : ref),
      ]),
    ),
  );

const childOf = (xml: string, names: readonly string[]): string | undefined =>
  takeApart(xml).children.find(({ name }) => names.includes(name))?.xml;

const formulaOf = (ref: string): string => innerText(childOf(ref, ['f']));

/** What the store `cache` has: how many values there are room for, and those there by their number. */
function readCache(cache: string): { count: number | null; points: Map<number, string> } {
  const points = new Map<number, string>();
  let count: number | null = null;
  for (const { name, xml } of takeApart(cache).children) {
    const at = name === 'pt' ? numAttr(attrOf(xml, 'idx')) : null;
    if (at !== null) points.set(at, xml);
    if (name === 'ptCount') count = numAttr(attrOf(xml, 'val'));
  }
  return { count, points };
}

/** The reference `ref` with room for `count` values, and these points. */
const withCache = (ref: string, count: number, points: ReadonlyMap<number, string>): string =>
  onChild(ref, ['f', ...CACHES, 'extLst'], CACHES, (own) => {
    const { tag, children } = takeApart(own!);
    const all = [...points].sort(([a], [b]) => a - b).map(([, xml]): RawChild => ({ name: 'pt', xml }));
    const known = children.filter(({ name }) => name !== 'pt');
    const now = known.flatMap((child) =>
      child.name === 'ptCount'
        ? [{ name: 'ptCount', xml: onTag(child.xml, (open) => withAttr(open, 'val', count)) }, ...all]
        : [child],
    );
    return { name: nameOf(tag), xml: putTogether({ tag, children: now }) };
  });

const nameOf = (tag: string): string => /^<(?:[^\s/>:]+:)?([^\s/>]+)/.exec(tag)![1];

/**
 * The chart part `xml` with its references as `move` changes them. Those that
 * come to name more or fewer cells are left without values, which
 * {@link refreshCharts} gives them. Where there were not as many values as
 * cells, some cells are hidden, and the values stay.
 */
export function movedCaches(xml: string, move: (xml: string) => string): string {
  return move(
    mapRefs(xml, (ref) => {
      const { count } = readCache(childOf(ref, CACHES)!);
      const after = countOf(formulaOf(move(ref)));
      const isOther = count !== null && count === countOf(formulaOf(ref)) && after !== count;
      return isOther && after !== null ? withCache(ref, after, new Map()) : ref;
    }),
  );
}

/** What the charts are given: the cells of the app, and which of them the file has other values for. */
export interface ChangedCells {
  readonly doc: RsfDocument;
  /** What the names in formulas of the file stand for. */
  readonly scope: FormulaScope;
  isChanged(sheet: Worksheet, row: number, col: number): boolean;
  /** The result of a formula; null when the file keeps its own. */
  resultAt(sheet: Worksheet, row: number, col: number): FormulaValue | null;
}

/** Give the charts on `sheets`, by their parts, the values their cells have now. */
export function refreshCharts(patch: PackagePatch, sheets: readonly string[], cells: ChangedCells): void {
  for (const chart of chartsOf(patch.view(), sheets)) {
    patch.edit(chart, (xml) => mapRefs(xml, (ref) => refreshed(ref, cells)));
  }
}

const chartsOf = (pack: XlsxPackage, sheets: readonly string[]): Set<string> =>
  new Set(
    sheets
      .flatMap((sheet) => pack.partsOfType(sheet, 'drawing'))
      .flatMap((drawing) => pack.partsOfType(drawing, 'chart'))
      .filter((chart) => pack.has(chart)),
  );

function refreshed(ref: string, cells: ChangedCells): string {
  const cache = childOf(ref, CACHES)!;
  const { count, points } = readCache(cache);
  const read = readOperand(formulaOf(ref), cells.scope);
  const area = read && 'area' in read ? read.area : null;
  const sheet = area && cells.doc.sheetByName(area.sheet);
  if (!sheet || count !== cellCount(area) || count > MAX_CELLS) {
    return ref;
  }
  const isNew = points.size === 0;
  const isText = nameOf(cache) === 'strCache';
  const now = new Map(points);
  const width = area.right - area.left + 1;
  for (let row = area.top; row <= Math.min(area.bottom, sheet.rowCount - 1); row++) {
    for (let col = area.left; col <= Math.min(area.right, sheet.columnCount - 1); col++) {
      if (!isNew && !cells.isChanged(sheet, row, col)) {
        continue;
      }
      const at = (row - area.top) * width + (col - area.left);
      const text = storedText(sheet, row, col, isText, cells);
      const known = now.get(at);
      if (text === null) {
        now.delete(at);
      } else if (text !== undefined && (!known || innerText(childOf(known, ['v'])) !== text)) {
        now.set(at, point(at, text, known, prefixOf(cache)));
      }
    }
  }
  const isSame = now.size === points.size && [...now].every(([at, xml]) => points.get(at) === xml);
  return isSame ? ref : withCache(ref, count, now);
}

/** What a store of texts or of numbers has for a cell: null for nothing, undefined for what is there. */
function storedText(
  sheet: Worksheet,
  row: number,
  col: number,
  isText: boolean,
  { doc, resultAt }: ChangedCells,
): string | null | undefined {
  const isComputed = isFormula(sheet.getValue(row, col));
  const value = isComputed ? resultAt(sheet, row, col) : doc.evaluateInSheet(sheet, row, col);
  if (value === null) {
    return undefined;
  }
  if (!isText) {
    return value.type === 'number' ? String(value.value) : null;
  }
  const format = sheet.getStyle(row, col)?.numberFormat;
  return value.type === 'empty' ? null : formatCellValue(value, format, doc.displayLanguage);
}

const point = (at: number, text: string, known: string | undefined, prefix: string): string =>
  known === undefined
    ? `<${prefix}pt idx="${at}"><${prefix}v>${escapeXml(text)}</${prefix}v></${prefix}pt>`
    : mapElements(known, new Map([['v', (own) => withText(own, text)]]));

/**
 * `known`, what a series says of some of its cells, for those that `now`, the
 * same written anew, names: with the format of its values and whatever else
 * it has. That is `now` where they are not of one kind.
 */
export function withReference(known: string, now: string): string {
  const [own, other] = [childOf(known, REFS), childOf(now, REFS)];
  const [from, to] = [other && childOf(other, CACHES), own && childOf(own, CACHES)];
  if (!own || !other || !from) {
    return now;
  }
  const { count, points } = readCache(from);
  const texts = new Map([...points].map(([at, xml]) => [at, innerText(childOf(xml, ['v']))]));
  const isNumber = [...texts.values()].every((text) => text === '' || numAttr(text) !== null);
  const isSameKind =
    nameOf(own) === nameOf(other) || (nameOf(own) === 'numRef' && isNumber && texts.size > 0);
  if (!isSameKind) {
    return now;
  }
  const named = mapElements(own, new Map([['f', (f) => withText(f, formulaOf(other))]]));
  const shown = new Map(
    [...texts]
      .filter(([, text]) => text !== '')
      .map(([at, text]) => [at, point(at, text, undefined, prefixOf(own))]),
  );
  const ref = to ? withCache(named, count ?? texts.size, shown) : named;
  return mapElements(known, new Map([[nameOf(own), () => ref]]));
}
