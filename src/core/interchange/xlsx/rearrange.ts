// SPDX-License-Identifier: MIT
/**
 * An `.xlsx` file whose worksheets, rows, columns and tables changed places,
 * before anything else in it changes: every part that names cells, worksheets
 * or tables names the same ones as before, where they are now. The cells' contents and
 * looks are written afterwards, into what this makes (`src/core/interchange/xlsx/write/edit.ts`).
 *
 * Where a change would take something apart that the format keeps in one
 * piece (merged cells, an array, a table of a query, a pivot table), nothing is
 * changed and the places are reported.
 */
import { mergeIndex, tidyMerges } from '../../workbook/merged-cells';
import { type Area, areaLabel, areasEqual, overlaps, readArea } from './area';
import { areaAfter, edgeAfter, NO_STEPS, pointAfter, type SheetSteps } from './axis-steps';
import { movedCaches } from './chart/cache';
import { FormulaMover, type SheetFate, type TableFate } from './file-refs';
import type { XlsxEditBlockKind } from './losses';
import { movedBook } from './move/book';
import type { CellNews } from './move/cells';
import { anchors, linksIn, movedVml } from './move/drawing';
import { brokenRanges, keptWhole, moveSheetPart } from './move/sheet';
import { movedFilter } from './move/sheet-elements';
import { areaOfTable, movedTable, type NewHeader } from './move/table';
import {
  about,
  areaIn,
  attrOf,
  formulasIn,
  innerText,
  mapElements,
  mapTags,
  type Moves,
  rangesAfter,
  type Rewrite,
  withText,
} from './move/xml';
import { WORKSHEET_TYPE } from './patch/chart-sheet';
import type { PackagePatch } from './patch/package';
import { PIVOT_SOURCES, type SourceFate } from './patch/pivot-sources';
import { takeApart, withAttr } from './raw-xml';
import { pivotAreas, readLayout } from './sheet/layout';
import type { TablesNow } from './table-changes';
import { planTables, type TableMove } from './table-moves';
import type { Book } from './read/workbook';
import { XML_DECLARATION } from './xml';

/** A worksheet of the file as it is to be, in their new order. */
export interface SheetPlace {
  /** Which worksheet of the file it is, or null for a new one. */
  readonly from: number | null;
  /** Its name in the file now. */
  readonly name: string;
  readonly steps: SheetSteps;
  /** The size it had in the app when the file was read, if the user has changed its merged cells since. */
  readonly remerged?: { readonly rows: number; readonly cols: number };
  /** What the app has of the tables the file has there. */
  readonly tables?: TablesNow;
}

/** What the workbook shows now, as far as the file needs to know. */
export interface Shown {
  /** The text at a cell of the worksheet at `place`. */
  textAt(place: number, row: number, col: number): string;
  /** What a column of a table is called that has no name. */
  readonly columnName: string;
  /** The usual column width of a new worksheet, in the format's unit. */
  columnWidth(): number;
}

/** Told of a table that stays as it is, where the app has it. */
type KeptTable = (place: number, row: number, col: number) => void;

/** Told of what stands in the way, at a cell of the worksheet at `place` now, or by the name of one that is gone. */
export type Report = (kind: XlsxEditBlockKind, place: number | string, row: number, col: number) => void;

/** What the new places ask of the cells written next, by the worksheet's place. */
export interface Rearranged {
  /** Header cells of table columns that are new, or called something else. */
  headers: ReadonlyMap<number, readonly NewHeader[]>;
  /** Formulas with names or tables, by cell, as they are in the file now. */
  indirect: ReadonlyMap<number, ReadonlyMap<number, ReadonlyMap<number, string>>>;
  /** What became of the sources of pivot tables that hold other cells now, by the part. */
  pivots: ReadonlyMap<string, SourceFate>;
}

/** Rearrange the package of `patch`, or return null when it cannot be done; see {@link Report}. */
export async function rearrange(
  patch: PackagePatch,
  book: Book,
  places: readonly SheetPlace[],
  shown: Shown,
  report: Report,
  keptTable: KeptTable,
): Promise<Rearranged | null> {
  const work = new Rearranging(patch, book, places, shown, report, keptTable);
  return (await work.run()) && !patch.failed ? work : null;
}

class Rearranging implements Rearranged {
  readonly headers = new Map<number, NewHeader[]>();
  readonly indirect = new Map<number, Map<number, Map<number, string>>>();
  readonly pivots = new Map<string, SourceFate>();
  private readonly tables = new Map<number, TableMove[]>();
  private readonly spilled = new Map<number, readonly Area[]>();
  private readonly tableFates = new Map<string, TableFate>();
  private readonly fates = new Map<string, SheetFate>();
  private readonly formulas: FormulaMover;
  private readonly unfiltered = new Set<number>();
  /** Parts already changed: some are related to several others. */
  private readonly seen = new Set<string>();
  private blocked = false;
  /** The ids of the tables and the worksheets that slicers and timelines filter. */
  private readonly sliced: { tableId: ReadonlySet<string>; tabId: ReadonlySet<string> };

  constructor(
    private readonly patch: PackagePatch,
    private readonly book: Book,
    private readonly places: readonly SheetPlace[],
    private readonly shown: Shown,
    private readonly tell: Report,
    private readonly keptTable: KeptTable,
  ) {
    const byFrom = new Map(places.map((place) => [place.from, place]));
    book.sheets.forEach(({ fileName }, i) => {
      const place = byFrom.get(i);
      this.fates.set(fileName.toLowerCase(), { name: place?.name ?? null, steps: place?.steps ?? NO_STEPS });
    });
    this.formulas = new FormulaMover((name) => this.fates.get(name.toLowerCase()), this.tableFates);
    this.sliced = slicedIds(patch, book);
  }

  async run(): Promise<boolean> {
    const { book, places, patch } = this;
    const pack = patch.base;
    // What would come apart is found before anything is changed.
    const sources = new Map<number, string>();
    for (const [place, { from, steps }] of places.entries()) {
      if (from === null) {
        continue;
      }
      const { path } = book.sheets[from];
      const xml = pack.source(path);
      if (xml === null) {
        return false;
      }
      sources.set(place, xml);
      if (isMoved(steps)) {
        this.check(place, path, xml, steps);
      }
      this.checkTables(place, path);
    }
    const kept = new Set(places.map(({ from }) => from));
    const removed = book.sheets.filter((_, i) => !kept.has(i));
    for (const { path } of removed) {
      for (const part of pack.partsOfType(path, 'table')) {
        const { tag } = takeApart(pack.text(part) ?? '<table/>');
        const name = attrOf(tag, 'displayName') ?? attrOf(tag, 'name') ?? '';
        this.tableFates.set(name.toLowerCase(), { lost: 'all' });
      }
    }
    this.checkSlicers(removed.map(({ path }) => path));
    if (this.blocked) {
      return false;
    }
    for (const [place, xml] of sources) {
      if (!(await this.moveSheet(place, xml))) {
        return false;
      }
    }
    if (this.blocked) {
      return false;
    }
    this.moveOthers();
    this.writeBook(removed.map(({ path }) => path));
    return true;
  }

  private report(kind: XlsxEditBlockKind, place: number, area: Pick<Area, 'top' | 'left'>): void {
    this.blocked = true;
    const { steps } = this.places[place];
    this.tell(kind, place, edgeAfter(steps.rows, area.top, 'rows'), edgeAfter(steps.cols, area.left, 'cols'));
  }

  // ----- What would come apart -----

  private check(place: number, path: string, xml: string, steps: SheetSteps): void {
    const pack = this.patch.base;
    const layout = readLayout(pack, path, xml);
    const broken = brokenRanges(steps, layout);
    const { remerged } = this.places[place];
    // The ones the app had are written as it has them now, whatever has become of them here.
    const known = remerged && mergeIndex(tidyMerges(layout.merged, remerged.rows, remerged.cols));
    broken.merged
      .filter(({ top, left }) => !known?.at(top, left))
      .forEach((area) => this.report('mergedMoved', place, area));
    broken.arrays.forEach((area) => this.report('arrayMoved', place, area));
    broken.pivots.forEach((area) => this.report('pivotMoved', place, area));
    this.spilled.set(place, broken.spilled);
  }

  private checkTables(place: number, path: string): void {
    const pack = this.patch.base;
    const { steps, tables: now } = this.places[place];
    const { sliced, shown, book } = this;
    const parts = pack.partsOfType(path, 'table').map((part) => [part, pack.source(part)] as const);
    const sheet = book.sheets[this.places[place].from!].fileName;
    const moves = planTables(parts, {
      sheet,
      steps,
      texts: { columnName: shown.columnName, textAt: (row, col) => shown.textAt(place, row, col) },
      now,
      taken: pivotAreas(pack, path).flatMap((area) => areaAfter(steps, area) ?? []),
      isHeld: (part) => sliced.tableId.has(attrOf(takeApart(pack.text(part) ?? '<table/>').tag, 'id') ?? ''),
      lose: ({ top, left }) => this.keptTable(place, top, left),
      block: (at) => this.report('tableMoved', place, at),
    });
    for (const { table, plan } of moves) {
      const stays = (row: number, col: number): boolean => {
        const [down, right] = [pointAfter(steps.rows, row, 'rows'), pointAfter(steps.cols, col, 'cols')];
        const at = down !== null && right !== null && { top: down, left: right, bottom: down, right };
        return at !== false && plan.area !== null && overlaps(plan.area, at);
      };
      const home = { name: table.title, sheet, area: table.area, stays };
      this.tableFates.set(plan.name, { ...plan.fate, home });
    }
    this.headers.set(
      place,
      moves.flatMap(({ plan }) => plan.headers),
    );
    this.tables.set(place, moves);
  }

  /** The buttons to filter a table or a pivot table by, whose cells or columns are gone. */
  private checkSlicers(removed: readonly string[]): void {
    const { patch, book, places, sliced } = this;
    const pack = patch.base;
    const uses = (attr: keyof typeof sliced, id: string | null | undefined): boolean =>
      sliced[attr].has(id ?? '');
    const root = pack.xml(book.path);
    const sheetIds = root?.children.find(({ name }) => name === 'sheets')?.children ?? [];
    book.sheets.forEach(({ path, index, fileName }) => {
      const tables = pack
        .partsOfType(path, 'table')
        .map((part) => attrOf(takeApart(pack.text(part) ?? '<table/>').tag, 'id'));
      if (
        removed.includes(path) &&
        (uses('tabId', sheetIds[index]?.attrs.sheetId) || tables.some((id) => uses('tableId', id)))
      ) {
        this.blocked = true;
        this.tell('slicerMoved', fileName, -1, -1);
      }
    });
    places.forEach((_, place) => {
      for (const { xml, plan } of this.tables.get(place) ?? []) {
        const { tag } = takeApart(xml);
        const { lost } = plan.fate;
        if ((lost === 'all' || lost.size > 0) && uses('tableId', attrOf(tag, 'id'))) {
          this.report('slicerMoved', place, areaIn(tag, 'ref') ?? { top: 0, left: 0 });
        }
      }
    });
  }

  // ----- Worksheets and what belongs to them -----

  private movesOf(place: number): Moves {
    const { from, steps } = this.places[place];
    return { steps, home: this.book.sheets[from!].fileName, formulas: this.formulas };
  }

  private async moveSheet(place: number, xml: string): Promise<boolean> {
    const { patch, book } = this;
    const { path } = book.sheets[this.places[place].from!];
    const moves = this.movesOf(place);
    const news: CellNews = {
      indirect: (row, col, formula) => {
        const lines = this.indirect.get(place) ?? new Map<number, Map<number, string>>();
        const line = lines.get(row) ?? new Map<number, string>();
        this.indirect.set(place, lines.set(row, line.set(col, formula)));
      },
      pushedOut: (row, col) => this.report('pushedOut', place, { top: row, left: col }),
    };
    const gone = this.goneParts(place, path);
    const moved = await moveSheetPart(xml, moves, news, gone, this.spilled.get(place));
    if (!moved) {
      return false;
    }
    if (moved.unfiltered) {
      this.unfiltered.add(place);
    }
    if (moved.pieces) {
      patch.set(path, moved.pieces);
    }
    for (const { part, xml: source, plan } of this.tables.get(place) ?? []) {
      if (plan.area) {
        const now = movedTable(source, plan.area, plan, moves);
        if (now !== source) patch.set(part, now);
      }
    }
    this.moveRelated(path, moves);
    patch.unrelate(path, new Set([...gone, ...moved.unlinked]));
    return true;
  }

  /** The relationships of a worksheet to tables and pivot tables whose cells are all gone. */
  private goneParts(place: number, path: string): Set<string> {
    const pack = this.patch.base;
    const { steps } = this.places[place];
    const gone = new Set(
      (this.tables.get(place) ?? []).filter(({ plan }) => !plan.area).map(({ part }) => part),
    );
    for (const part of isMoved(steps) ? pack.partsOfType(path, 'pivottable') : []) {
      const place = pack.xml(part)?.children.find(({ name }) => name === 'location');
      const area = readArea(place?.attrs.ref);
      if (area && !areaAfter(steps, area)) gone.add(part);
    }
    return new Set(pack.rels(path).flatMap(({ id, target }) => (gone.has(target) ? [id] : [])));
  }

  /** Change the parts that the one at `owner`, a worksheet or a drawing on it, is related to. */
  private moveRelated(owner: string, moves: Moves): void {
    for (const rel of this.patch.base.rels(owner)) {
      const change = CHANGES.get(rel.type);
      if (rel.external || !change || this.seen.has(rel.target.toLowerCase())) {
        continue;
      }
      this.seen.add(rel.target.toLowerCase());
      if (this.patch.base.has(rel.target)) {
        this.patch.edit(rel.target, (xml) => change(xml, moves));
        this.moveRelated(rel.target, moves);
      }
    }
  }

  /** Change what belongs to the workbook, and the sheets that are no worksheets. */
  private moveOthers(): void {
    const { patch, book } = this;
    const moves: Moves = { steps: NO_STEPS, home: '', formulas: this.formulas };
    for (const rel of patch.base.rels(book.path)) {
      if (rel.type === 'chartsheet' && !rel.external) {
        this.moveRelated(rel.target, moves);
      } else if (rel.type === 'pivotcachedefinition' && !rel.external && patch.base.has(rel.target)) {
        patch.edit(rel.target, (xml) => this.movedCache(rel.target, xml));
      }
    }
  }

  /** Where the data of the pivot tables with the cache `xml`, in `part`, is. */
  private movedCache(part: string, xml: string): string {
    const found = (fate: SourceFate): unknown =>
      this.pivots.get(part) !== 'lost' && this.pivots.set(part, fate);
    return mapTags(xml, (name, own) => {
      if (!PIVOT_SOURCES.includes(name) || attrOf(own, 'id') !== null) {
        return own;
      }
      if (this.hasOtherCells(attrOf(own, 'name')?.toLowerCase())) found('changed');
      const tag = this.untabled(own);
      const [sheet, ref] = [attrOf(tag, 'sheet'), attrOf(tag, 'ref')];
      const fate = sheet === null ? undefined : this.fates.get(sheet.toLowerCase());
      if (!fate || fate.name === null) {
        return tag;
      }
      const now = ref === null ? null : rangesAfter(fate.steps, ref);
      const area = readArea(ref ?? undefined);
      if (area && !keptWhole(fate.steps, area)) found('changed');
      if (area && now === null) found('lost');
      const placed = now === null || now === ref ? tag : withAttr(tag, 'ref', now);
      return fate.name === sheet ? placed : withAttr(placed, 'sheet', fate.name);
    });
  }

  /** Whether the file's table called `name` is over other cells now than the ones it had, wherever these went. */
  private hasOtherCells(name: string | undefined): boolean {
    return [...this.tables].some(([place, moves]) => {
      const { steps } = this.places[place];
      return moves.some(({ table, plan }) => {
        const own = plan.name === name ? areaOfTable(table, steps) : null;
        const isSame =
          own &&
          plan.area &&
          keptWhole(steps, table.area) &&
          areasEqual(own, plan.area) &&
          plan.headerRows === table.headerRows &&
          plan.totalRows === table.totalRows;
        return own !== null && !isSame;
      });
    });
  }

  /** The source of a pivot table that was a table and is only its cells now. */
  private untabled(tag: string): string {
    const table = this.tableFates.get(attrOf(tag, 'name')?.toLowerCase() ?? '')?.cells;
    return table
      ? withAttr(withAttr(withAttr(tag, 'name', undefined), 'ref', areaLabel(table)), 'sheet', table.sheet)
      : tag;
  }

  // ----- The workbook -----

  private writeBook(removed: readonly string[]): void {
    const { patch, book, places } = this;
    const pack = patch.base;
    const gone = new Set(removed);
    const relOf = (path: string): string[] =>
      pack.rels(book.path).flatMap(({ id, target }) => (target === path ? [id] : []));
    patch.unrelate(book.path, new Set([...gone].flatMap(relOf)));
    const made = places.map(({ from, name }, place) => ({
      index: from === null ? null : book.sheets[from].index,
      name,
      rel: from === null ? this.addSheet() : undefined,
      unfiltered: this.unfiltered.has(place),
    }));
    const worksheets = new Set(book.sheets.map(({ index }) => index));
    patch.edit(book.path, (xml) => movedBook(xml, made, (index) => worksheets.has(index), this.formulas));
    if (
      places.length !== book.sheets.length ||
      made.some(({ name }, i) => name !== book.sheets[i].fileName)
    ) {
      this.forgetTitles();
    }
  }

  /** The properties of the document may list the sheets by name, those that are gone included. */
  private forgetTitles(): void {
    const { patch } = this;
    for (const part of patch.base.partsOfType('', 'extended-properties')) {
      patch.edit(part, (xml) =>
        mapElements(
          xml,
          new Map([
            ['HeadingPairs', () => null],
            ['TitlesOfParts', () => null],
          ]),
        ),
      );
    }
  }

  /** Add the part of a new worksheet, and return the relationship to it. */
  private addSheet(): string {
    const { patch, book, shown } = this;
    const format = `<sheetFormatPr defaultColWidth="${shown.columnWidth()}" defaultRowHeight="15"/>`;
    const space = patch.namespaces.spreadsheet;
    const xml = `${XML_DECLARATION}<worksheet xmlns="${space}"><dimension ref="A1"/>${format}<sheetData/></worksheet>`;
    return patch.add(
      patch.freePath('xl/worksheets/sheet', '.xml'),
      xml,
      WORKSHEET_TYPE,
      book.path,
      'worksheet',
    );
  }
}

/** The tables and worksheets, by their ids, that the buttons to filter by are for. */
function slicedIds(patch: PackagePatch, book: Book): { tableId: Set<string>; tabId: Set<string> } {
  const pack = patch.base;
  const caches = ['slicercache', 'timelinecache']
    .flatMap((type) => pack.partsOfType(book.path, type))
    .map((part) => pack.text(part) ?? '');
  const idsIn = (pattern: RegExp): Set<string> =>
    new Set(caches.flatMap((text) => [...text.matchAll(pattern)].map(([, id]) => id)));
  return {
    tableId: idsIn(/\stableId\s*=\s*["']([^"']*)["']/g),
    tabId: idsIn(/\stabId\s*=\s*["']([^"']*)["']/g),
  };
}

const isMoved = ({ rows, cols }: SheetSteps): boolean => rows.length > 0 || cols.length > 0;

/** An element about a place on the worksheet, wherever it stands in its part. */
const each =
  (name: string, rewrite: Rewrite): Rewrite =>
  (xml, moves) =>
    isMoved(moves.steps) ? mapElements(xml, new Map([[name, (own) => rewrite(own, moves)]])) : xml;

/** The pivot table a chart shows is named with its worksheet: `[Book.xlsx]Sheet1!PivotTable1`. */
function movedPivotSource(xml: string, moves: Moves): string {
  const name = (own: string): string => {
    const [, file, sheet, table] = /^(\[[^\]]*\])?(.*)!([^!]*)$/s.exec(innerText(own)) ?? [];
    if (sheet === undefined) {
      return own;
    }
    const before = sheet.replace(/^'(.*)'$/s, '$1').replace(/''/g, "'");
    const now = moves.formulas.sheetNow(before);
    return now === null || now === before ? own : withText(own, `${file ?? ''}${now}!${table}`);
  };
  return mapElements(xml, new Map([['pivotSource', (own) => mapElements(own, new Map([['name', name]]))]]));
}

/** What a change of places asks of the parts of a worksheet, by the type of the relationship to them. */
const CHANGES: ReadonlyMap<string, (xml: string, moves: Moves) => string | null> = new Map<
  string,
  (xml: string, moves: Moves) => string | null
>([
  ['drawing', anchors],
  [
    'chart',
    (xml, moves) => {
      const now = movedCaches(xml, (own) => formulasIn(own, ['f', 'sqref'], moves));
      return movedPivotSource(now, moves);
    },
  ],
  ['chartex', (xml, moves) => formulasIn(xml, ['f'], moves)],
  ['comments', each('comment', about('ref'))],
  ['threadedcomment', each('threadedComment', about('ref'))],
  ['vmldrawing', movedVml],
  ['ctrlprop', linksIn],
  ['pivottable', each('location', about('ref'))],
  ['namedsheetview', each('nsvFilter', movedFilter)],
  ['tablesinglecells', each('singleXmlCell', about('r'))],
]);
