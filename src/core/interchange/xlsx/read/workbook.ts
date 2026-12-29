// SPDX-License-Identifier: MIT
/**
 * The workbook part of an `.xlsx` file: its worksheets in order and where
 * each one's part is, the names and tables formulas may use, and the
 * settings that say how its values are to be read.
 */
import { worksheetNames } from '../../../rsf/document';
import type { NameBook } from '../../../workbook/names';
import { MAX_WORKSHEETS } from '../../../workbook/sheet/registry';
import { contains, readArea } from '../area';
import { columnIndexes, type FormulaScope, type TableInfo } from './formula';
import { BUILT_IN, type FileName, nameBookOf, readNames, type ScopeOf } from './names';
import type { LossLog } from '../losses';
import type { XlsxPackage } from '../package';
import { ScanBudget } from '../scan-budget';
import { boolAttr, child, childrenOf, decodeXString, descend, numAttr, type XmlNode } from '../xml';

export interface BookSheet {
  /** The worksheet's name in the app, and in the file. */
  name: string;
  fileName: string;
  /** Its worksheet part, or that of a chart sheet. */
  path: string;
  isChart: boolean;
  /** Its place among all sheets of the file, those the app does not have included. */
  index: number;
  hidden: boolean;
  scope: FormulaScope;
}

export interface Book {
  /** The workbook part. */
  path: string;
  sheets: BookSheet[];
  date1904: boolean;
  /** The file is to be recalculated on opening: its stored results may be placeholders. */
  staleResults: boolean;
  /** Circular references are resolved by iterating. */
  iterative: boolean;
  /** The worksheet shown first, by its place in {@link sheets}. */
  active: number;
  /** A name the format reserves (`_xlnm.Print_Area`), for one worksheet. */
  builtInName(name: string, sheet: BookSheet): string | null;
  /** The defined names the app can have. */
  names: readonly FileName[];
  /** What the definitions of names for the whole workbook may refer to. */
  scope: FormulaScope;
  /** {@link names} by other scopes, where the worksheets are called something else in the app. */
  namesIn(scopeOf: ScopeOf): FileName[];
}

/** Where a defined name is kept: by its name and the sheet it belongs to (null: the whole workbook). */
const nameKey = (name: string, sheet: number | null): string => `${sheet ?? ''}!${name.toLowerCase()}`;

export type BookError = 'missing-workbook' | 'no-sheets' | 'corrupt-entry';

/** Read the workbook part, or say why the package is not a workbook. */
export function readBook(pack: XlsxPackage, losses: LossLog): Book | BookError {
  const path = pack.partOfType('', 'officedocument') ?? 'xl/workbook.xml';
  const root = pack.xml(path) ?? undefined;
  if (!root) {
    return 'missing-workbook';
  }
  const found = childrenOf(child(root, 'sheets'), 'sheet').filter((node) => node.attrs.name !== undefined);
  if (found.length === 0) {
    return 'no-sheets';
  }
  const kept = locateSheets(pack, path, found, losses);
  if (new Set(kept.map((sheet) => sheet.path.toLowerCase())).size < kept.length) {
    return 'corrupt-entry'; // a worksheet part is one worksheet; read again for each name, it is never done
  }
  const names = worksheetNames(kept.map((sheet) => sheet.fileName));
  const byKey = new Map(kept.map((sheet, i) => [sheet.fileName.toLowerCase(), names[i]]));
  // Every formula may look names up, so they are kept by key; the first of two alike counts.
  const defined = new Map<string, string>();
  const definitions = childrenOf(child(root, 'definedNames'), 'definedName');
  for (const node of definitions) {
    const key = nameKey(node.attrs.name ?? '', numAttr(node.attrs.localSheetId));
    if (!defined.has(key)) {
      defined.set(key, node.text.trim());
    }
  }
  const isFixed = boolAttr(child(root, 'workbookProtection')?.attrs.lockStructure);
  losses.add('protection', null, -1, -1, isFixed ? 1 : 0);
  const tables = new Map<string, TableInfo>();
  const nameOf = (name: string, sheet: number | null): string | null =>
    defined.get(nameKey(name, sheet)) ?? defined.get(nameKey(name, null)) ?? null;
  const inBook: FormulaScope = {
    sheet: '',
    sheetName: (name) => byKey.get(name.toLowerCase()) ?? null,
    definedName: (name) => nameOf(name, null),
    table: (name) => tables.get(name.toLowerCase()) ?? null,
    tableAt: () => null,
    kept: () => null,
  };
  let own: NameBook | null = null;
  // A workbook shows at least one worksheet.
  const isShown = kept.some(({ hidden }) => !hidden);
  if (!isShown) {
    losses.add('hiddenSheet', names[0]);
  }
  const sheets = kept.map(({ fileName, path: part, index, hidden, isChart }, i): BookSheet => {
    readTables(pack, part, names[i], tables);
    return {
      name: names[i],
      fileName,
      path: part,
      isChart,
      index,
      hidden: hidden && (isShown || i > 0),
      scope: {
        ...inBook,
        sheet: names[i],
        definedName: (name) => nameOf(name, index),
        tableAt: tableFinder(tables, names[i]),
        kept: (name, sheet) => own?.standsFor(name, names[i], sheet) ?? null,
      },
    };
  });
  if (sheets.length === 0) {
    return 'no-sheets';
  }
  const bookNames = (scopeOf: ScopeOf): FileName[] => readNames(definitions, scopeOf);
  const known = bookNames((sheet) =>
    sheet === null ? inBook : (sheets.find(({ index }) => index === sheet)?.scope ?? null),
  );
  const nameAt = new Map(sheets.map(({ index, name }) => [index, name]));
  own = nameBookOf(
    known.map(({ sheet, ...name }) => ({ ...name, sheetId: sheet === null ? null : nameAt.get(sheet)! })),
  );
  const isListed = ({ attrs }: XmlNode): boolean =>
    !BUILT_IN.test(attrs.name ?? '') && !boolAttr(attrs.hidden);
  const lost = definitions.filter(isListed).length - known.filter(({ hidden }) => !hidden).length;
  losses.add('definedName', null, -1, -1, lost);
  const calc = child(root, 'calcPr');
  const activeTab = numAttr(descend(root, 'bookViews', 'workbookView')?.attrs.activeTab) ?? 0;
  return {
    path,
    sheets,
    date1904: boolAttr(child(root, 'workbookPr')?.attrs.date1904),
    staleResults: boolAttr(calc?.attrs.fullCalcOnLoad),
    iterative: boolAttr(calc?.attrs.iterate),
    active: openedOn(sheets, activeTab),
    builtInName: (name, sheet) => defined.get(nameKey(name, sheet.index)) ?? null,
    names: known,
    scope: inBook,
    namesIn: bookNames,
  };
}

/** The place of the worksheet the file opens on, or of the next one that is shown. */
function openedOn(sheets: readonly BookSheet[], activeTab: number): number {
  const from = sheets.some(({ index }) => index === activeTab) ? activeTab : 0;
  const shown = sheets.flatMap(({ index, hidden }, place) => (hidden ? [] : [{ index, place }]));
  return (shown.find(({ index }) => index >= from) ?? shown[0]).place;
}

/** The relationships to the sheets that are read. */
const KINDS = ['worksheet', 'chartsheet'];

/**
 * The sheets that are worksheets or a chart, with their parts; any other kind has
 * nothing to read, and neither has one whose part the file does not have (a
 * module of old macros). A file that relates no worksheet at all to its
 * workbook keeps them under the usual names.
 */
function locateSheets(
  pack: XlsxPackage,
  path: string,
  nodes: readonly XmlNode[],
  losses: LossLog,
): Array<{ fileName: string; path: string; index: number; hidden: boolean; isChart: boolean }> {
  const related = KINDS.some((type) => pack.partOfType(path, type) !== null);
  const all = nodes.flatMap((node, index) => {
    const found = pack.rel(path, node.attrs.id);
    const rel = found?.external ? undefined : found;
    const fileName = node.attrs.name;
    if (rel ? !KINDS.includes(rel.type) : related) {
      losses.add('sheetKind', null); // a dialog or a macro sheet
      return [];
    }
    const hidden = (node.attrs.state ?? 'visible') !== 'visible';
    const part = rel?.target ?? `xl/worksheets/sheet${index + 1}.xml`;
    return [{ fileName, path: part, index, hidden, isChart: rel?.type === 'chartsheet' }];
  });
  if (all.length > MAX_WORKSHEETS) {
    losses.add('sheetLimit', null, -1, -1, all.length - MAX_WORKSHEETS);
  }
  return all.slice(0, MAX_WORKSHEETS);
}

/**
 * Finds the one of `tables` a cell of `sheet` is in, for formulas that do not
 * name it. A run of them is mostly in one table; past what is reasonable to
 * look through, a cell is in none.
 */
function tableFinder(tables: ReadonlyMap<string, TableInfo>, sheet: string): FormulaScope['tableAt'] {
  const budget = new ScanBudget();
  let own: TableInfo[] | null = null;
  let last: TableInfo | undefined;
  return (row, col) => {
    if (!last || !contains(last, row, col)) {
      own ??= [...tables.values()].filter((table) => table.sheet === sheet);
      last = budget.take(own.length) ? own.find((table) => contains(table, row, col)) : undefined;
    }
    return last ?? null;
  };
}

/** Add the tables of the worksheet part at `path`, by the names formulas use. */
function readTables(pack: XlsxPackage, path: string, sheet: string, out: Map<string, TableInfo>): void {
  for (const part of pack.partsOfType(path, 'table')) {
    const node = pack.xml(part);
    const area = readArea(node?.attrs.ref);
    const name = node?.attrs.displayName ?? node?.attrs.name;
    if (!node || !area || name === undefined) {
      continue;
    }
    out.set(name.toLowerCase(), {
      sheet,
      ...area,
      headerRows: numAttr(node.attrs.headerRowCount) ?? 1,
      totalRows: numAttr(node.attrs.totalsRowCount) ?? 0,
      columns: columnIndexes(
        childrenOf(child(node, 'tableColumns'), 'tableColumn').map((c) => decodeXString(c.attrs.name ?? '')),
      ),
    });
  }
}

/** The part of the looks of a workbook, or null when it has none. */
export function relatedXml(pack: XlsxPackage, book: Book, type: 'styles' | 'theme'): XmlNode | null {
  const path =
    pack.partOfType(book.path, type) ?? (type === 'styles' ? 'xl/styles.xml' : 'xl/theme/theme1.xml');
  return pack.xml(path);
}
