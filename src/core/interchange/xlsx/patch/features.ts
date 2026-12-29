// SPDX-License-Identifier: MIT
/**
 * What a worksheet has beside its cells, written into its `.xlsx` file where
 * the user changed it: comments, the filter, tables, merged cells, links, data validation,
 * conditional formats, sparklines, objects, the print area and the lock. Whatever did not change stays as the
 * file has it, and a worksheet the file does not have yet gets all of them.
 */
import type { CellConditionalFormat } from '../../../workbook/conditional/rule';
import type { CellValidation } from '../../../workbook/validation/rule';
import type { SheetFilter } from '../../../workbook/filter';
import type { RsfDocument } from '../../../rsf/document';
import type { SheetObject } from '../../../workbook/sheet/objects';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, clipArea, LAST_ROW } from '../area';
import { type CommentChange, patchComments } from './comments';
import { type FilterEffect, patchFilter } from './filter';
import type { FormulaScope } from '../read/formula';
import type { FilteredRows } from '../hidden-change';
import type { XlsxEditLossKind } from '../losses';
import { daysOn } from '../days-1904';
import type { FileNames } from '../write/formula';
import { patchLinks } from '../write/links';
import { patchMerges } from '../write/merges';
import { areaIn, attrOf, onTag } from '../move/xml';
import { patchObjects, type PictureParts } from './object-list';
import type { ObjectEdit, ObjectPlaces } from './drawing';
import type { SheetSizes } from '../write/drawing';
import type { PackagePatch } from './package';
import { prefixed, prefixOf, relatedElement, withAttr } from '../raw-xml';
import { patchSparklines } from '../sparkline/patch';
import { patchConditionalFormats, withPriorities } from '../conditional/patch';
import { patchValidations } from './validations';
import { absoluteArea, SHEET_LOCK } from '../sheet/frame';
import { patchPageSetup, titlesFormula } from '../sheet/page-setup';
import { rowBreaksInFile } from '../write/page-breaks';
import type { PageSetup } from '../../../workbook/page-setup';
import { MAX_COL_INDEX, readRoot } from '../read/sheet';
import type { SheetGeometry } from '../sheet/geometry';
import { endOfCells, SheetTail } from '../sheet/tail';
import type { StylePatcher } from './style';
import type { StyleSheet } from '../read/styles';
import type { TablesEdit } from '../table-changes';
import type { TableCells, TableParts } from './tables';
import type { NameInFile } from '../write/names';
import type { BookSheet } from '../read/workbook';
import { XmlScanner } from '../xml';

/** What the user changed beside the cells of a worksheet; a key that is absent stays. */
export interface FeatureEdit {
  comments?: readonly CommentChange[];
  /** The filter the file has, as the app read it; null when it has none or that is not known. */
  filter?: { before: SheetFilter | null };
  /** The rules the file has, as the app has them. */
  validations?: readonly CellValidation[];
  conditionalFormats?: readonly CellConditionalFormat[];
  sparklines?: true;
  objects?: ObjectEdit;
  /** The controls that changed, which the app does not do in the file. */
  controls?: readonly SheetObject[];
  printArea?: true;
  /** How the file has its pages made, as the app has it. */
  pageSetup?: { before: PageSetup | null };
  merges?: true;
  links?: true;
  tables?: TablesEdit;
  lock?: true;
  /** The picture behind the cells is another one, or gone. */
  background?: true;
}

export interface FeatureContext {
  patch: PackagePatch;
  doc: RsfDocument;
  sheet: Worksheet;
  /** The worksheet in the file, what its formulas may refer to, and its part's text. */
  inFile: BookSheet;
  scope: FormulaScope;
  /** The file counts its days from 1904. */
  date1904: boolean;
  xml: string;
  read: StyleSheet;
  styles: StylePatcher | null;
  /** What placing objects takes, with the rows a filter hides now when that is another one. */
  geometry(filter: FilteredRows | null): SheetGeometry;
  shown: SheetSizes;
  pictures: PictureParts;
  tables: TableParts;
  /** What formulas on it may refer to in the file. */
  names: FileNames;
  /** The formula of a cell as the file has it; null when it has only its result. */
  formulaAt(row: number, col: number): string | null;
  /** The name in the file of a worksheet, by its id. */
  sheetName(id: string): string | null;
  lose(kind: XlsxEditLossKind, row?: number, col?: number): void;
}

/** What is left to be written with the cells, and into the workbook part. */
export interface FeatureChange {
  tail: { from: number; text: string };
  filter: FilterEffect | null;
  /** Whether the cells are fitted to a number of pages, when that changed. */
  fitted: boolean | undefined;
  names: NameInFile[];
  /** The merged cells there are now, when any of them changed. */
  merged: Area[] | null;
  /** Where the objects are in the drawing now, when any of them changed. */
  places: ObjectPlaces | null;
  /** What the cells of tables have to hold. */
  tables: TableCells;
}

/** Make `edit` to the parts of `ctx.patch`, all but the worksheet's own and the workbook's. */
export async function patchFeatures(edit: FeatureEdit, ctx: FeatureContext): Promise<FeatureChange> {
  const { patch, doc, sheet, inFile, scope, xml, read, styles, date1904, lose } = ctx;
  const { path, index, fileName } = inFile;
  const tail = new SheetTail(xml, endOfCells(xml));
  const scan = new XmlScanner(xml);
  const root = readRoot(scan) ? xml.slice(scan.from, scan.to) : '';
  const prefix = prefixOf(root);
  const lost =
    (kind: XlsxEditLossKind) =>
    ({ top, left }: Area): void =>
      lose(kind, top, left);
  const nameInFile = (name: string): string | null => ctx.sheetName(doc.sheetByName(name)?.id ?? '');
  const names: NameInFile[] = [];

  if (edit.lock) {
    patchLock(tail, prefix, sheet.locked, () => lose('lock'));
  }
  // Before the filter, which may be the one of a table.
  const tables = edit.tables
    ? ctx.tables.apply({
        ...{ tail, path, root, doc, sheet, styles, formulaAt: ctx.formulaAt, lose: lost('table') },
        edit: edit.tables,
      })
    : { headers: [], totals: [] };
  const filter = edit.filter
    ? patchFilter(tail, edit.filter.before, { patch, path, prefix, doc, sheet, date1904 })
    : null;
  if (edit.filter && !filter) {
    lose('filter', sheet.filter?.top, sheet.filter?.left);
  }
  if (filter?.own !== undefined) {
    const formula = filter.own && absoluteArea(fileName, filter.own);
    names.push({ name: '_xlnm._FilterDatabase', sheet: index, formula, hidden: true });
  }
  const pack = patch.view();
  const taken = edit.merges ? pack.partsOfType(path, 'table') : [];
  const areas = taken.flatMap((part) => areaIn(pack.text(part) ?? '<table/>', 'ref') ?? []);
  const merged = edit.merges ? patchMerges(tail, prefix, sheet, areas, lost('tableMerged')) : null;
  if (edit.conditionalFormats) {
    const moved = patchConditionalFormats(
      tail,
      edit.conditionalFormats,
      sheet,
      {
        ...{ prefix, index, looks: styles, language: doc.displayLanguage },
        source: { scope, styles: read, daysIn: date1904 ? daysOn(sheet) : undefined },
        names: ctx.names,
      },
      lost('conditionalFormat'),
    );
    // A pivot table names the rules for its cells by their priority.
    for (const part of moved.size > 0 ? patch.view().partsOfType(path, 'pivottable') : []) {
      patch.edit(part, (own) => withPriorities(own, 'conditionalFormat', moved));
    }
  }
  if (edit.validations) {
    patchValidations(
      tail,
      edit.validations,
      sheet,
      { prefix, source: { scope, date1904 }, names: ctx.names },
      lost('validation'),
    );
  }
  if (edit.sparklines) {
    const source = { scope, palette: read.palette };
    patchSparklines(tail, sheet, { prefix, source, sheetName: nameInFile }, lost('sparkline'));
  }
  if (edit.links) {
    patchLinks(tail, {
      ...{ patch, path, root, prefix, sheet, scope },
      sheetName: nameInFile,
      lose: lost('hyperlink'),
    });
  }
  names.push(...patchPrint(edit, ctx, tail, prefix));
  if (edit.comments) {
    const isInside = ({ row, col }: CommentChange): boolean => row <= LAST_ROW && col <= MAX_COL_INDEX;
    edit.comments
      .filter((comment) => !isInside(comment))
      .forEach(({ row, col }) => lose('outside', row, col));
    patchComments(
      tail,
      edit.comments.filter(isInside),
      { patch, path, root, sheet: index + 1, font: read.defaultFont.family ?? 'Arial' },
      (row, col) => lose('threadedComment', row, col),
    );
  }
  edit.controls?.forEach(({ row, col }) => lose('object', row, col));
  const places = edit.objects
    ? await patchObjects(edit.objects, {
        ...{ patch, tail, doc, path, root, shown: ctx.shown, pictures: ctx.pictures },
        geometry: ctx.geometry(filter?.rows ?? null),
        ...{ sheetName: ctx.sheetName, date1904 },
        lose: ({ row, col }) => lose('object', row, col),
        loseLink: ({ row, col }) => lose('hyperlink', row, col),
      })
    : null;
  if (edit.background && !(await patchBackground(ctx, tail, root))) {
    lose('background');
  }
  const fitted = edit.pageSetup && isFittedNow(edit.pageSetup.before, sheet.pageSetup);
  return { tail: { from: tail.from, text: tail.text() }, filter, names, merged, places, tables, fitted };
}

/** Change what prints of the worksheet and how; returns the names that say a part of it. */
function patchPrint(edit: FeatureEdit, ctx: FeatureContext, tail: SheetTail, prefix: string): NameInFile[] {
  const { doc, sheet, lose } = ctx;
  const { index, fileName } = ctx.inFile;
  const names: NameInFile[] = [];
  if (edit.printArea) {
    const area = sheet.printArea && clipArea(sheet.printArea, LAST_ROW + 1, MAX_COL_INDEX + 1);
    names.push({ name: '_xlnm.Print_Area', sheet: index, formula: area && absoluteArea(fileName, area) });
  }
  if (edit.pageSetup) {
    const [before, now] = [edit.pageSetup.before ?? {}, sheet.pageSetup ?? {}];
    patchPageSetup(tail, prefix, before, now, {
      rows: rowBreaksInFile(doc, sheet, now, (row) => lose('pageBreaks', row, 0)),
      size: { rows: sheet.rowCount, cols: sheet.columnCount },
    });
    const titles = titlesFormula(now, fileName);
    if (titles !== titlesFormula(before, fileName)) {
      names.push({ name: '_xlnm.Print_Titles', sheet: index, formula: titles });
    }
  }
  return names;
}

const isFittedNow = (before: PageSetup | null, now: PageSetup | null): boolean | undefined =>
  !before?.fit === !now?.fit ? undefined : now?.fit !== undefined;

/** Have the worksheet show its picture behind the cells, or none; false when that cannot be written. */
async function patchBackground(
  { patch, sheet, inFile: { path }, pictures }: FeatureContext,
  tail: SheetTail,
  root: string,
): Promise<boolean> {
  const { background } = sheet;
  const files = background === undefined ? null : await pictures.partsOf(background, patch);
  if (background !== undefined && !files) {
    return false;
  }
  const [known] = tail.all('picture');
  const id = files && patch.relate(path, files.bitmap, 'image');
  tail.set(
    'picture',
    id === null ? [] : [relatedElement(root, 'picture', id, patch.namespaces.relationships)],
  );
  const old = known === undefined ? null : attrOf(known, 'id');
  // An embedded file may show the same picture.
  if (old !== null && !tail.text().includes(`"${old}"`)) {
    patch.unrelate(path, new Set([old]));
  }
  return true;
}

/** Lock the worksheet or unlock it, which is not done when that takes a password. */
function patchLock(tail: SheetTail, prefix: string, locked: boolean, lost: () => void): void {
  const [known] = tail.all('sheetProtection');
  if (locked) {
    const lock = known ? onTag(known, (tag) => withAttr(tag, 'sheet', 1)) : prefixed(SHEET_LOCK, prefix);
    tail.set('sheetProtection', [lock]);
  } else if (['password', 'hashValue'].some((name) => known && attrOf(known, name))) {
    lost();
  } else {
    tail.set('sheetProtection', []);
  }
}
