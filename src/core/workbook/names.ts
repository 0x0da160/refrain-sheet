// SPDX-License-Identifier: MIT
/**
 * The defined names of a workbook, and what each of them stands for in a
 * formula. The list is replaced as a whole, one undoable step each time
 * (`Workbook.setNames`); what is worked out from it is kept here and never saved.
 */
import type { AstNode } from '../formula';
import { writtenArea } from '../formula/areas';
import type { FormulaCell, RefArea } from '../formula/functions';
import { bindNames, type DefinedName, type KnownName, nameKey } from '../formula/names';
import type { SheetNames } from './formula-runs';

/** A name as the workbook keeps it. */
export interface WorkbookName extends DefinedName {
  /** What a person wrote about it. */
  comment?: string;
  /** Not listed anywhere, as the names other applications keep for themselves are. */
  hidden?: boolean;
}

/** What no two names of a workbook have in common: the worksheet they are of, and the name in any case. */
export const nameKeyOn = (name: string, sheetId: string | null): string =>
  `${sheetId ?? ''}!${nameKey(name)}`;

/** Most names a workbook has, and the longest comment on one. */
export const MAX_NAMES = 20_000;
export const MAX_NAME_COMMENT = 255;

/** The worksheets of the workbook, by name. */
interface SheetsByName {
  byName(name: string): { readonly id: string } | null;
}

export class NameBook implements SheetNames {
  /** In the order they are saved in. */
  private all: readonly WorkbookName[] = [];
  /** By worksheet (`''` for the workbook) and {@link nameKey}; null when it has to be built. */
  private byKey: Map<string, WorkbookName> | null = null;
  version = 0;
  known = new Map<DefinedName, KnownName>();
  parts = 0;
  /** Formulas of rules with their names written out, by worksheet, where that is the same in all of its cells. */
  private rules = new Map<string, WeakMap<AstNode, AstNode>>();

  constructor(private readonly sheets: SheetsByName) {}

  get list(): readonly WorkbookName[] {
    return this.all;
  }

  /** Take `list` for the names there are. */
  replace(list: readonly WorkbookName[]): void {
    this.all = list;
    this.byKey = null;
    this.known = new Map();
    this.changed();
  }

  /** The worksheets, or their names, are others now. */
  changed(): void {
    this.version += 1;
    this.parts = 0;
    this.known.forEach((own) => delete own.bound);
    this.rules = new Map();
  }

  find(name: string, sheetId: string | null, sheet?: string): WorkbookName | null {
    if (this.all.length === 0) {
      return null;
    }
    const byKey = (this.byKey ??= new Map(this.all.map((one) => [nameKeyOn(one.name, one.sheetId), one])));
    const on = sheet === undefined ? sheetId : (this.sheets.byName(sheet)?.id ?? null);
    return (
      (on === null ? undefined : byKey.get(nameKeyOn(name, on))) ?? byKey.get(nameKeyOn(name, null)) ?? null
    );
  }

  /**
   * What `name` stands for in the formulas of the worksheet `sheetId`, `sheet`
   * being written before it; null when it cannot be worked out.
   */
  standsFor(name: string, sheetId: string | null, sheet?: string): AstNode | null {
    if (!this.find(name, sheetId, sheet)) {
      return null;
    }
    const named: AstNode = { kind: 'named', name, ...(sheet === undefined ? {} : { sheet }) };
    const bound = bindNames(named, this, { sheetId, row: 0, col: 0 });
    return bound.unknown ? null : bound.ast;
  }

  /** The cells `named` stands for in a formula of the worksheet `sheetId`, in `cell`; null for anything but cells. */
  cellsOf(named: AstNode, sheetId: string, cell: FormulaCell = { row: 0, col: 0 }): RefArea | null {
    return writtenArea(bindNames(named, this, { sheetId, ...cell }).ast);
  }

  /**
   * The formula `ast` of a rule on the worksheet `sheetId` with its names
   * written out. It is written for a cell `shift` rows above the one at `row`,
   * `col`, for which it is worked out.
   */
  inRule(ast: AstNode, sheetId: string, row: number, col: number, shift: number): AstNode {
    if (this.all.length === 0) {
      return ast;
    }
    let onSheet = this.rules.get(sheetId);
    if (!onSheet) this.rules.set(sheetId, (onSheet = new WeakMap()));
    const known = onSheet.get(ast);
    if (known) {
      return known;
    }
    const bound = bindNames(ast, this, { sheetId, row, col }, shift);
    if (bound.fixed) {
      onSheet.set(ast, bound.ast);
    }
    return bound.ast;
  }
}
