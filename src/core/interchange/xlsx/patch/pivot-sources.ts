// SPDX-License-Identifier: MIT
/**
 * The pivot tables of the file whose source an edit changes. The app does not
 * compute them: they keep the results they had, and are marked to be refreshed
 * when the application they belong to opens the file.
 *
 * One whose source cannot be summarized is not marked. Refreshing it would
 * greet whoever opens the file with an error, for a table that otherwise
 * shows its last results.
 */
import type { RsfDocument } from '../../../rsf/document';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, contains, readArea } from '../area';
import { readOperand, type SheetArea } from '../cell-reader';
import { attrOf, onTag } from '../move/xml';
import type { XlsxPackage } from '../package';
import { withAttr } from '../raw-xml';
import type { Book } from '../read/workbook';
import { XmlScanner } from '../xml';
import type { PackagePatch } from './package';

/** The elements that say where the data of a pivot table is: one place, or several to be taken together. */
export const PIVOT_SOURCES: readonly string[] = ['worksheetSource', 'rangeSet'];

/** What new places of cells do to a source: it holds other ones, or none of its own. */
export type SourceFate = 'changed' | 'lost';

interface Source {
  /** Its cells, or null when a formula works out which they are. */
  readonly cells: Area | null;
  readonly sheet: Worksheet | undefined;
  /** Whether a table gives each column a name, whatever the cells show. */
  readonly named: boolean;
}

interface Cache {
  readonly part: string;
  readonly sources: readonly Source[];
  changed: boolean;
}

export class PivotSources {
  private readonly caches: readonly Cache[];

  /** `sheets` are the app's for those of `book`, and `fates` what a change of places did to the sources, by the part. */
  constructor(
    pack: XlsxPackage,
    book: Book,
    sheets: readonly Worksheet[],
    fates: ReadonlyMap<string, SourceFate> | undefined,
  ) {
    this.caches = pack.partsOfType(book.path, 'pivotcachedefinition').flatMap((part) => {
      const fate = fates?.get(part);
      const text = fate === 'lost' ? null : pack.text(part);
      const sources = text === null ? null : sourcesIn(text, book, sheets);
      return sources ? [{ part, sources, changed: fate === 'changed' }] : [];
    });
  }

  /** What to tell of each cell of `sheet` that gets another value; undefined when no source has any there. */
  watch(sheet: Worksheet): ((row: number, col: number) => void) | undefined {
    const watched = this.caches.flatMap((cache) =>
      cache.sources.flatMap(({ cells, sheet: home }) =>
        cache.changed || (cells && home !== sheet) ? [] : [{ cache, cells }],
      ),
    );
    return watched.length === 0
      ? undefined
      : (row, col) => {
          for (const { cache, cells } of watched) {
            cache.changed ||= cells === null || contains(cells, row, col);
          }
        };
  }

  /** Have the pivot tables refreshed that show something else than their source now. */
  refresh(patch: PackagePatch, doc: RsfDocument): void {
    for (const { part, sources, changed } of this.caches) {
      if (changed && sources.every((source) => canBeRead(source, doc))) {
        patch.edit(part, (xml) => onTag(xml, (tag) => withAttr(tag, 'refreshOnLoad', 1)));
      }
    }
  }
}

/** Where the data of the pivot cache `xml` is, or null when that is not in this file, or nowhere. */
function sourcesIn(xml: string, book: Book, sheets: readonly Worksheet[]): Source[] | null {
  const scan = new XmlScanner(xml);
  const sources: Array<Source | null> = [];
  while (scan.next() && scan.name !== 'cacheFields') {
    if (!scan.closing && PIVOT_SOURCES.includes(scan.name)) {
      sources.push(sourceOf(xml.slice(scan.from, scan.to), book, sheets));
    }
  }
  const found = sources.filter((source) => source !== null);
  return found.length > 0 && found.length === sources.length ? found : null;
}

function sourceOf(tag: string, { sheets: own }: Book, sheets: readonly Worksheet[]): Source | null {
  if (attrOf(tag, 'id') !== null) {
    return null; // another file
  }
  const [ref, name, sheet] = ['ref', 'name', 'sheet'].map((attr) => attrOf(tag, attr));
  const home = own.find(({ fileName }) => fileName.toLowerCase() === sheet?.toLowerCase());
  const placed = ({ sheet: on, ...cells }: SheetArea, named = false): Source => ({
    ...{ cells, named },
    sheet: sheets[own.findIndex((one) => one.name === on)],
  });
  if (name === null) {
    const area = readArea(ref ?? undefined);
    return home && area ? placed({ ...area, sheet: home.name }) : null;
  }
  const { scope } = home ?? own[0];
  const table = scope.table(name);
  if (table) {
    return placed(table, true);
  }
  const isPart = name.includes('['); // columns of a table
  const formula = isPart ? name : scope.definedName(name);
  if (formula === null || formula.includes('#REF!')) {
    return null;
  }
  const operand = readOperand(formula, scope);
  if (operand && 'area' in operand) {
    return placed(operand.area, isPart);
  }
  return isPart ? null : { cells: null, sheet: undefined, named: false };
}

/** Whether a source has a name for each of its columns, and a row below them. */
function canBeRead({ cells, sheet, named }: Source, doc: RsfDocument): boolean {
  if (!cells || named) {
    return true;
  }
  if (!sheet || cells.bottom === cells.top || cells.right >= sheet.columnCount) {
    return false;
  }
  for (let col = cells.left; col <= cells.right; col++) {
    const head = doc.evaluateInSheet(sheet, cells.top, col);
    if (head.type === 'empty' || (head.type === 'string' && head.value === '')) {
      return false;
    }
  }
  return true;
}
