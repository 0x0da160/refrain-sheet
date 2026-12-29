// SPDX-License-Identifier: MIT
/**
 * The values a chart part keeps of the cells it shows, for programs that do
 * not compute the cells. They change with the cells: a chart with old ones
 * would show these where it is only looked at.
 */
import { type FormulaValue, isFormula } from '../../../formula';
import { formatCellValue } from '../../../workbook/cell/number-format';
import type { RsfDocument } from '../../../rsf/document';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, cellCount, readArea } from '../area';
import { readOperand } from '../cell-reader';
import { changedIn1904 } from './days-1904';
import type { FormulaScope } from '../read/formula';
import { attrOf, innerText, mapElements, onTag, withText } from '../move/xml';
import type { XlsxPackage } from '../package';
import type { PackagePatch } from '../patch/package';
import { onChild, pieceOf, prefixOf, putTogether, type RawChild, takeApart, withAttr } from '../raw-xml';
import { escapeXml, numAttr, XmlScanner } from '../xml';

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

/**
 * Every reference in `xml`, a chart part, that has values stored, in `cache`,
 * as `change` gives it back. `shownOnly` says that the chart leaves out
 * hidden cells.
 */
function mapRefs(xml: string, change: (ref: string, cache: string, shownOnly: boolean) => string): string {
  const shown = pieceOf(xml, 'chart', 'plotVisOnly');
  const shownOnly = shown !== null && !/^(?:0|false)$/.test(attrOf(shown, 'val') ?? '1');
  const own = (ref: string): string => {
    const cache = childOf(ref, CACHES);
    return cache === undefined ? ref : change(ref, cache, shownOnly);
  };
  return mapElements(xml, new Map(REFS.map((name) => [name, own])));
}

/** The first child with one of `names`. Nothing after it is read. */
function childOf(xml: string, names: readonly string[]): string | undefined {
  const scan = new XmlScanner(xml);
  scan.next();
  if (scan.empty) {
    return undefined;
  }
  while (scan.next() && !scan.closing) {
    const { name, from } = scan;
    scan.skipElement();
    if (names.includes(name)) {
      return xml.slice(from, scan.to);
    }
  }
  return undefined;
}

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
 * cells, and not because some of these are hidden, the values stay.
 */
export function movedCaches(xml: string, move: (xml: string) => string): string {
  return move(
    mapRefs(xml, (ref, cache, shownOnly) => {
      const { count } = readCache(cache);
      const [before, after] = [ref, move(ref)].map((own) => countOf(formulaOf(own)));
      const isKnown = count !== null && before !== null && (shownOnly ? count <= before : count === before);
      return isKnown && after !== null && after !== before ? withCache(ref, after, new Map()) : ref;
    }),
  );
}

/** What the charts are given: the cells of the app, and which of them the file has other values for. */
export interface ChangedCells {
  readonly doc: RsfDocument;
  /** What the names in formulas of the file stand for. */
  readonly scope: FormulaScope;
  isChanged(sheet: Worksheet, row: number, col: number): boolean;
  /** Whether other rows or columns are hidden than those the file hides. */
  isShownAnew(sheet: Worksheet): boolean;
  /** The result of a formula; null when the file keeps its own. */
  resultAt(sheet: Worksheet, row: number, col: number): FormulaValue | null;
  /** The file counts its days from 1904. */
  readonly date1904: boolean;
}

/** Give the charts on `sheets`, by their parts, the values their cells have now. */
export function refreshCharts(patch: PackagePatch, sheets: readonly string[], cells: ChangedCells): void {
  for (const chart of chartsOf(patch.view(), sheets)) {
    const now = (xml: string): string => mapRefs(xml, (...stored) => refreshed(...stored, cells));
    patch.edit(chart, cells.date1904 ? (xml) => changedIn1904(xml, now) : now);
  }
}

const chartsOf = (pack: XlsxPackage, sheets: readonly string[]): Set<string> =>
  new Set(
    sheets
      .flatMap((sheet) => pack.partsOfType(sheet, 'drawing'))
      .flatMap((drawing) => pack.partsOfType(drawing, 'chart'))
      .filter((chart) => pack.has(chart)),
  );

type Place = readonly [row: number, col: number];

/** The cells of `area` that are on `sheet`, by their number in it. */
function placesIn(area: Area, sheet: Worksheet): Map<number, Place> {
  const places = new Map<number, Place>();
  const width = area.right - area.left + 1;
  for (let row = area.top; row <= Math.min(area.bottom, sheet.rowCount - 1); row++) {
    for (let col = area.left; col <= Math.min(area.right, sheet.columnCount - 1); col++) {
      places.set((row - area.top) * width + (col - area.left), [row, col]);
    }
  }
  return places;
}

/** What a chart shows of cells: all of them, by their number, and those in no hidden line when it leaves these out. */
interface Shown {
  sheet: Worksheet;
  size: number;
  places: ReadonlyMap<number, Place>;
  shown: readonly Place[] | null;
}

/** The cells the reference `ref` names; null when it names none, or too many. */
function cellsOf(ref: string, shownOnly: boolean, { doc, scope }: ChangedCells): Shown | null {
  const read = readOperand(formulaOf(ref), scope);
  const area = read && 'area' in read ? read.area : null;
  const sheet = area && doc.sheetByName(area.sheet);
  const size = area ? cellCount(area) : 0;
  if (!sheet || size > MAX_CELLS) {
    return null;
  }
  const places = placesIn(area, sheet);
  const [isRow, isColumn] = [area.top === area.bottom, area.left === area.right];
  // One cell is a name, which a chart shows wherever it is.
  const isStrip = shownOnly && isRow !== isColumn;
  const isShown = ([row, col]: Place): boolean =>
    !(isRow ? doc.isLineHidden(sheet, 'col', col) : doc.isLineHidden(sheet, 'row', row));
  return { sheet, size, places, shown: isStrip ? [...places.values()].filter(isShown) : null };
}

function refreshed(ref: string, cache: string, shownOnly: boolean, cells: ChangedCells): string {
  const { count, points } = readCache(cache);
  const own = cellsOf(ref, shownOnly, cells);
  if (!own || count === null) {
    return ref;
  }
  const { sheet, places, shown } = own;
  const isNew = (points.size === 0 && count === own.size) || (shown !== null && cells.isShownAnew(sheet));
  const some = isNew || count !== own.size ? shown : null;
  const size = some ? some.length : own.size;
  if (!isNew && count !== size) {
    return ref;
  }
  const isText = nameOf(cache) === 'strCache';
  const now = new Map(isNew ? [] : points);
  for (const [at, [row, col]] of some?.entries() ?? places) {
    if (!isNew && !cells.isChanged(sheet, row, col)) {
      continue;
    }
    const text = storedText([sheet, row, col], isText, isNew, cells);
    const known = points.get(at);
    if (text === null) {
      now.delete(at);
    } else if (text !== undefined) {
      const isSame = known !== undefined && innerText(childOf(known, ['v'])) === text;
      now.set(at, isSame ? known : point(at, text, isNew ? undefined : known, prefixOf(cache)));
    }
  }
  const isSame =
    size === count && now.size === points.size && [...now].every(([at, xml]) => points.get(at) === xml);
  return isSame ? ref : withCache(ref, size, now);
}

/**
 * What a store of texts or of numbers has for a cell: null for nothing,
 * undefined for what is there, unless nothing is because it `isNew`.
 */
function storedText(
  [sheet, row, col]: readonly [Worksheet, ...Place],
  isText: boolean,
  isNew: boolean,
  { doc, resultAt }: ChangedCells,
): string | null | undefined {
  const own = isFormula(sheet.getValue(row, col)) ? resultAt(sheet, row, col) : undefined;
  const value = own === undefined || (own === null && isNew) ? doc.evaluateInSheet(sheet, row, col) : own;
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
 * it has. That is `now` where they are not of one kind. `isNamed` says that
 * both name the same cells, so that `known` goes on writing them its way.
 */
export function withReference(known: string, now: string, isNamed = false): string {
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
  const named = isNamed ? own : mapElements(own, new Map([['f', (f) => withText(f, formulaOf(other))]]));
  const shown = new Map(
    [...texts]
      .filter(([, text]) => text !== '')
      .map(([at, text]) => [at, point(at, text, undefined, prefixOf(own))]),
  );
  const ref = to ? withCache(named, count ?? texts.size, shown) : named;
  return mapElements(known, new Map([[nameOf(own), () => ref]]));
}
