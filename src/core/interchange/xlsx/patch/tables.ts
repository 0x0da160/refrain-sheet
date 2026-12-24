// SPDX-License-Identifier: MIT
/**
 * The looks of the tables an `.xlsx` file has, as the user changed them, and
 * the tables it does not have yet, each added as a part of its own. A look the
 * file has a table style for goes by the name of that one, so a copied
 * worksheet has the style of the one it was copied from.
 */
import { dateTextSerial, typedValue } from '../../../workbook/cell/number-format';
import type { RsfDocument } from '../../../rsf/document';
import { sameRange } from '../../../workbook/range-index';
import type { SheetTable, SheetTables } from '../../../workbook/sheet/tables';
import { hasData } from '../../../workbook/table/edit';
import { looksEqual, type TableLook } from '../../../workbook/table/look';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, overlaps } from '../area';
import { readPalette } from '../color';
import type { NewHeader } from '../move/table';
import { areaIn, attrOf, mapElements } from '../move/xml';
import type { PackagePatch } from './package';
import { prefixed, prefixOf, putTogether, relatedElement, takeApart, withAttr } from '../raw-xml';
import { pivotAreas } from '../sheet/layout';
import {
  columnTotal,
  inAttribute,
  TableNames,
  tableStyleInfo,
  tableXml,
  writtenTables,
} from '../write/sheet-tables';
import type { SheetTail } from '../sheet/tail';
import type { StylePatcher } from './style';
import { tableStyleName } from '../write/styles';
import { hasNewTotals, isChanged, isRestyled, type TableChange, type TablesEdit } from '../table-changes';
import { STANDARD_LOOKS, tableLooks } from '../table-styles';
import type { Book } from '../read/workbook';
import { child, childrenOf, numAttr, XML_DECLARATION, type XmlNode } from '../xml';

const TABLE_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml';

export interface TablesContext {
  tail: SheetTail;
  /** The worksheet's part, and the start tag of its root. */
  path: string;
  root: string;
  doc: RsfDocument;
  sheet: Worksheet;
  edit: TablesEdit;
  /** The styles part, to add a look to; null when it cannot take one. */
  styles: StylePatcher | null;
  /** The formula of a cell as the file has it; null when it has only its result. */
  formulaAt(row: number, col: number): string | null;
  lose(table: SheetTable): void;
}

/** What the cells of tables are to hold now. */
export interface TableCells {
  /** The texts that header cells need to hold because they name columns. */
  headers: NewHeader[];
  /** The totals rows that say what their cells hold now. */
  totals: Area[];
}

/** A part with a table of the worksheet, and where that is. */
interface FilePart {
  readonly part: string;
  readonly area: Area;
  readonly hasTotals: boolean;
}

/** A table style the file has, or gets. */
interface NamedLook {
  name: string;
  look: TableLook;
}

/** Adds tables to a file: what is once for all of its worksheets. */
export class TableParts {
  private known: { names: TableNames; looks: NamedLook[]; lastId: number } | null = null;

  constructor(
    private readonly patch: PackagePatch,
    private readonly book: Book,
  ) {}

  /** Give the worksheet the tables of `ctx.edit`; those that are to be elsewhere are there already. */
  apply(ctx: TablesContext): TableCells {
    const pack = this.patch.view();
    const inFile = pack.partsOfType(ctx.path, 'table').flatMap((part) => {
      const { tag } = takeApart(pack.text(part) ?? '<table/>');
      const area = areaIn(tag, 'ref');
      return area ? [{ part, area, hasTotals: Number(attrOf(tag, 'totalsRowCount') ?? 0) > 0 }] : [];
    });
    const totals = this.restyle(ctx, inFile);
    const areas = inFile.map(({ area }) => area);
    // One the file could not have before, which was said then, may be one for it now.
    const isInFile = ({ known, now }: TableChange): boolean =>
      areas.some((area) => sameRange(area, known) || (now !== null && sameRange(area, now)));
    const late = ctx.edit.changes.flatMap((change) =>
      change.now && hasData(change.now) && isChanged(change) && !isInFile(change) ? [change.now] : [],
    );
    const taken = [...areas, ...pivotAreas(pack, ctx.path)];
    const headers = this.add(ctx, [...late, ...ctx.edit.added], taken);
    return { headers, totals };
  }

  /** Change the looks and the totals of tables the file has; returns the totals rows that were. */
  private restyle(
    { edit, styles, sheet, formulaAt, lose }: TablesContext,
    inFile: readonly FilePart[],
  ): Area[] {
    const done: Area[] = [];
    for (const change of edit.changes) {
      const { known, now } = change;
      const own = now && inFile.find(({ area }) => sameRange(area, now));
      if (!now || !own) {
        continue; // it is gone, or stays elsewhere, which was said when it was not moved
      }
      const { part, hasTotals } = own;
      if (isRestyled(change)) {
        const isSame = looksEqual(known.look, now.look);
        const style = isSame || !now.look ? null : this.styleName(now.look, styles);
        if (!isSame && now.look && !style) lose(now);
        this.patch.edit(part, (xml) => withStyle(xml, now, isSame ? undefined : style));
      }
      if (hasTotals && hasNewTotals(change)) {
        this.patch.edit(part, (xml) =>
          withTotals(xml, (i) => columnTotal(sheet, now.bottom, now.left + i, formulaAt)),
        );
        done.push({ ...now, top: now.bottom });
      }
    }
    return done;
  }

  /** Add `tables`, which the file does not have; `areas` are where it has others, or pivot tables. */
  private add(
    { tail, path, root, doc, sheet, styles, formulaAt, lose }: TablesContext,
    tables: SheetTables,
    areas: readonly Area[],
  ): NewHeader[] {
    const { patch } = this;
    const { relationships, spreadsheet: namespace } = patch.namespaces;
    const headers: NewHeader[] = [];
    const parts: string[] = [];
    for (const [table, written] of writtenTables(sheet, doc, tables)) {
      const isFree = !areas.some((area) => overlaps(area, table));
      const style = written && isFree && table.look && this.styleName(table.look, styles);
      if (!written || !isFree || (table.look && !style)) {
        lose(table);
        continue;
      }
      const own = this.fromFile();
      const xml = tableXml(written, sheet, {
        ...{ id: (own.lastId += 1), name: own.names.next(table.name), formulaAt, namespace },
        style: style || null,
      });
      const part = patch.freePath('xl/tables/table', '.xml');
      const id = patch.add(part, `${XML_DECLARATION}${xml}`, TABLE_TYPE, path, 'table');
      parts.push(relatedElement(root, 'tablePart', id, relationships));
      if (table.header) {
        written.names.forEach((name, i) => headers.push({ row: table.top, col: table.left + i, name }));
      }
    }
    if (parts.length > 0) {
      const [known] = tail.all('tableParts');
      const { tag, children } = takeApart(known ?? prefixed('<tableParts/>', prefixOf(root)));
      const all = [...children, ...parts.map((xml) => ({ name: 'tablePart', xml }))];
      tail.set('tableParts', [putTogether({ tag: withAttr(tag, 'count', all.length), children: all })]);
    }
    // The cells of the names hold text in the file, a date typed there included.
    const readsAsText = ({ row, col, name }: NewHeader): boolean =>
      sheet.getValue(row, col) === name &&
      dateTextSerial(name) === null &&
      typedValue(name, () => sheet.getStyle(row, col)?.numberFormat).type === 'string';
    return headers.filter((header) => !readsAsText(header));
  }

  /** The name of a table style that looks like `look`, added when the file has none. */
  private styleName(look: TableLook, styles: StylePatcher | null): string | null {
    const { looks } = this.fromFile();
    const known = looks.find((own) => looksEqual(own.look, look));
    if (known || !styles) {
      return known?.name ?? null;
    }
    const taken = new Set(looks.map(({ name }) => name.toLowerCase()));
    let number = 1;
    while (taken.has(tableStyleName(number).toLowerCase())) number += 1;
    const name = tableStyleName(number);
    styles.addTableStyle(name, look);
    looks.push({ name, look });
    return name;
  }

  /** The names and ids that are taken, and the looks that have a name. */
  private fromFile(): NonNullable<TableParts['known']> {
    if (this.known) {
      return this.known;
    }
    const { book, patch } = this;
    const pack = patch.view();
    const tables = book.sheets
      .flatMap(({ path }) => pack.partsOfType(path, 'table'))
      .map((part) => pack.xml(part)?.attrs ?? {});
    const defined = childrenOf(child(pack.xml(book.path) ?? undefined, 'definedNames'), 'definedName');
    const names = [
      ...tables.flatMap(({ name = '', displayName = '' }) => [name, displayName]),
      ...defined.map(({ attrs }) => attrs.name ?? ''),
    ];
    const root = (type: string): XmlNode | null => {
      const part = pack.partOfType(book.path, type);
      return part === null ? null : pack.xml(part);
    };
    const styles = root('styles');
    const lookOf = tableLooks(styles, readPalette(root('theme'), child(styles ?? undefined, 'colors')));
    const own = childrenOf(child(styles ?? undefined, 'tableStyles'), 'tableStyle');
    const looks = [...own.map(({ attrs }) => attrs.name ?? ''), ...STANDARD_LOOKS].flatMap((name) => {
      const found = lookOf(name);
      return found?.exact ? [{ name, look: found.look }] : [];
    });
    const lastId = tables.reduce((last, { id }) => Math.max(last, numAttr(id) ?? 0), 0);
    return (this.known = { names: new TableNames(names), looks, lastId });
  }
}

/** The table part `xml` with the look of `table`, by the name `style` unless that is undefined: then it keeps its own. */
function withStyle(xml: string, table: SheetTable, style: string | null | undefined): string {
  const { tag, children } = takeApart(xml);
  const known = children.find(({ name }) => name === 'tableStyleInfo')?.xml;
  const own = known === undefined ? null : attrOf(takeApart(known).tag, 'name');
  const made = tableStyleInfo(table, style === undefined ? own : style);
  const info = { name: 'tableStyleInfo', xml: prefixed(made, prefixOf(tag)) };
  // It stands behind the columns, before what later versions of the format added.
  const rest = children.filter(({ name }) => name === 'extLst');
  const first = children.filter(({ name }) => name !== 'extLst' && name !== 'tableStyleInfo');
  return putTogether({ tag, children: [...first, info, ...rest] });
}

/** The table part `xml` with what `totalOf` gives for the totals cell of each column. */
function withTotals(xml: string, totalOf: (i: number) => ReturnType<typeof columnTotal>): string {
  let i = 0;
  const column = (own: string): string => {
    const { label, fn, formula } = totalOf(i++);
    const { tag, children } = takeApart(own);
    const bare = ['totalsRowLabel', 'totalsRowFunction'].reduce(
      (now, name) => withAttr(now, name, undefined),
      tag,
    );
    const said =
      (label === undefined ? '' : ` totalsRowLabel="${inAttribute(label)}"`) +
      (fn === undefined ? '' : ` totalsRowFunction="${fn}"`);
    const [head, calculated, rest] = [
      bare.replace(/>$/, () => `${said}>`),
      children.filter(({ name }) => name === 'calculatedColumnFormula'),
      children.filter(({ name }) => name !== 'calculatedColumnFormula' && name !== 'totalsRowFormula'),
    ];
    const total = formula === '' ? [] : [{ name: 'totalsRowFormula', xml: prefixed(formula, prefixOf(tag)) }];
    return putTogether({ tag: head, children: [...calculated, ...total, ...rest] });
  };
  return mapElements(xml, new Map([['tableColumn', column]]));
}
