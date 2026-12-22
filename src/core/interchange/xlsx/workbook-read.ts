// SPDX-License-Identifier: MIT
/**
 * The workbook part of an `.xlsx` file: its worksheets in order and where
 * each one's part is, the names and tables formulas may use, and the
 * settings that say how its values are to be read.
 */
import { worksheetNames } from '../../workbook/rsf-document';
import { MAX_WORKSHEETS } from '../../workbook/sheet-registry';
import { readArea } from './area';
import type { FormulaScope, TableInfo } from './formula-read';
import type { LossLog } from './losses';
import type { XlsxPackage } from './package';
import { boolAttr, child, childrenOf, descend, numAttr, type XmlNode } from './xml';

export interface BookSheet {
  /** The worksheet's name in the app. */
  name: string;
  /** Its worksheet part. */
  path: string;
  /** Its place among all sheets of the file, chart sheets included. */
  index: number;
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
}

interface NamedFormula {
  name: string;
  /** The sheet it belongs to, or null for the whole workbook. */
  sheet: number | null;
  text: string;
}

export type BookError = 'missing-workbook' | 'no-sheets';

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
  const names = worksheetNames(kept.map((sheet) => sheet.fileName));
  const byKey = new Map(kept.map((sheet, i) => [sheet.fileName.toLowerCase(), names[i]]));
  const defined = childrenOf(child(root, 'definedNames'), 'definedName').map((node): NamedFormula => ({
    name: (node.attrs.name ?? '').toLowerCase(),
    sheet: numAttr(node.attrs.localSheetId),
    text: node.text.trim(),
  }));
  const own = childrenOf(child(root, 'definedNames'), 'definedName').filter(
    (node) => !/^_xlnm\./i.test(node.attrs.name ?? '') && !boolAttr(node.attrs.hidden),
  );
  losses.add('definedName', null, -1, -1, own.length);
  const tables = new Map<string, TableInfo>();
  const nameOf = (name: string, sheet: number): string | null => {
    const key = name.toLowerCase();
    const local = defined.find((d) => d.name === key && d.sheet === sheet);
    return (local ?? defined.find((d) => d.name === key && d.sheet === null))?.text ?? null;
  };
  const sheets = kept.map(({ path: part, index, hidden }, i): BookSheet => {
    if (hidden) {
      losses.add('hiddenSheet', names[i]);
    }
    readTables(pack, part, names[i], tables);
    return {
      name: names[i],
      path: part,
      index,
      scope: {
        sheet: names[i],
        sheetName: (name) => byKey.get(name.toLowerCase()) ?? null,
        definedName: (name) => nameOf(name, index),
        table: (name) => tables.get(name.toLowerCase()) ?? null,
      },
    };
  });
  if (sheets.length === 0) {
    return 'no-sheets';
  }
  const calc = child(root, 'calcPr');
  const activeTab = numAttr(descend(root, 'bookViews', 'workbookView')?.attrs.activeTab) ?? 0;
  return {
    path,
    sheets,
    date1904: boolAttr(child(root, 'workbookPr')?.attrs.date1904),
    staleResults: boolAttr(calc?.attrs.fullCalcOnLoad),
    iterative: boolAttr(calc?.attrs.iterate),
    active: Math.max(
      0,
      sheets.findIndex((sheet) => sheet.index === activeTab),
    ),
    builtInName: (name, sheet) =>
      defined.find((d) => d.name === name.toLowerCase() && d.sheet === sheet.index)?.text ?? null,
  };
}

/** The sheets that are worksheets, with their parts; any other kind has no cells to read. */
function locateSheets(
  pack: XlsxPackage,
  path: string,
  nodes: readonly XmlNode[],
  losses: LossLog,
): Array<{ fileName: string; path: string; index: number; hidden: boolean }> {
  const rels = pack.rels(path);
  const all = nodes.flatMap((node, index) => {
    const rel = rels.find((r) => r.id === node.attrs.id && !r.external);
    const fileName = node.attrs.name;
    if (rel && rel.type !== 'worksheet') {
      losses.add('sheetKind', null); // a chart sheet, a dialog or a macro sheet
      return [];
    }
    const hidden = (node.attrs.state ?? 'visible') !== 'visible';
    return [{ fileName, path: rel?.target ?? `xl/worksheets/sheet${index + 1}.xml`, index, hidden }];
  });
  if (all.length > MAX_WORKSHEETS) {
    losses.add('sheetLimit', null, -1, -1, all.length - MAX_WORKSHEETS);
  }
  return all.slice(0, MAX_WORKSHEETS);
}

/** Add the tables of the worksheet part at `path`, by the names formulas use. */
function readTables(pack: XlsxPackage, path: string, sheet: string, out: Map<string, TableInfo>): void {
  for (const rel of pack.rels(path)) {
    const node = rel.type === 'table' && !rel.external ? pack.xml(rel.target) : null;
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
      columns: childrenOf(child(node, 'tableColumns'), 'tableColumn').map((c) =>
        (c.attrs.name ?? '').toLowerCase(),
      ),
    });
  }
}
