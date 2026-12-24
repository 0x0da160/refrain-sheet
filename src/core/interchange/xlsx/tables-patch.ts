// SPDX-License-Identifier: MIT
/**
 * The tables of worksheets an `.xlsx` file does not have yet, each added as a
 * part of its own. A look the file has a table style for goes by the name of
 * that one, so a copied worksheet has the style of the one it was copied from.
 */
import { literalToValue } from '../../formula';
import { dateTextSerial } from '../../workbook/cell-number-format';
import type { RsfDocument } from '../../workbook/rsf-document';
import type { SheetTable } from '../../workbook/sheet-tables';
import { looksEqual, type TableLook } from '../../workbook/table-look';
import type { Worksheet } from '../../workbook/worksheet';
import { areasEqual } from './area';
import { readPalette } from './color';
import type { NewHeader } from './moved-table';
import { areaIn } from './moved-xml';
import type { PackagePatch } from './package-patch';
import { prefixed, prefixOf, relatedElement } from './raw-xml';
import { TableNames, tableXml, writtenTables } from './sheet-tables-write';
import type { SheetTail } from './sheet-tail';
import type { StylePatcher } from './style-patch';
import { tableStyleName } from './styles-write';
import { STANDARD_LOOKS, tableLooks } from './table-styles';
import type { Book } from './workbook-read';
import { child, childrenOf, numAttr, XML_DECLARATION, type XmlNode } from './xml';

const TABLE_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml';

export interface TablesContext {
  tail: SheetTail;
  /** The worksheet's part, and the start tag of its root. */
  path: string;
  root: string;
  doc: RsfDocument;
  sheet: Worksheet;
  /** The styles part, to add a look to; null when it cannot take one. */
  styles: StylePatcher | null;
  /** The formula of a cell as the file has it; null when it has only its result. */
  formulaAt(row: number, col: number): string | null;
  lose(table: SheetTable): void;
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

  /**
   * Add the tables of the worksheet; returns the texts that header cells need
   * to hold because they name columns. One that has tables in the file keeps
   * them as they are there.
   */
  add({ tail, path, root, doc, sheet, styles, formulaAt, lose }: TablesContext): NewHeader[] {
    const { patch } = this;
    const pack = patch.view();
    const inFile = pack
      .partsOfType(path, 'table')
      .map((part) => areaIn(pack.text(part) ?? '<table/>', 'ref'));
    if (inFile.length > 0) {
      sheet.tables.filter((table) => !inFile.some((area) => area && areasEqual(area, table))).forEach(lose);
      return [];
    }
    const { relationships, spreadsheet: namespace } = patch.namespaces;
    const headers: NewHeader[] = [];
    const parts: string[] = [];
    for (const [table, written] of writtenTables(sheet, doc)) {
      const style = written && table.look && this.styleName(table.look, styles);
      if (!written || (table.look && !style)) {
        lose(table);
        continue;
      }
      const own = this.fromFile();
      const xml = tableXml(written, sheet, {
        ...{ id: (own.lastId += 1), name: own.names.next(table.name), style, formulaAt, namespace },
      });
      const part = patch.freePath('xl/tables/table', '.xml');
      const id = patch.add(part, `${XML_DECLARATION}${xml}`, TABLE_TYPE, path, 'table');
      parts.push(relatedElement(root, 'tablePart', id, relationships));
      if (table.header) {
        written.names.forEach((name, i) => headers.push({ row: table.top, col: table.left + i, name }));
      }
    }
    if (parts.length > 0) {
      const [open, close] = [`<tableParts count="${parts.length}">`, '</tableParts>'];
      const prefix = prefixOf(root);
      tail.set('tableParts', [prefixed(open, prefix) + parts.join('') + prefixed(close, prefix)]);
    }
    const readsAsText = (name: string): boolean =>
      literalToValue(name).type === 'string' && dateTextSerial(name) === null;
    return headers.filter(({ row, col, name }) => sheet.getValue(row, col) !== name || !readsAsText(name));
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
