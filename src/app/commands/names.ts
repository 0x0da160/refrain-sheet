// SPDX-License-Identifier: MIT
/**
 * Insert > Defined Names…: the panel that lists the names formulas can use
 * for cells and values, and makes, changes and deletes them, each time as one
 * undoable step. The names are `src/core/workbook/names.ts`.
 */
import type { CellRange } from '../../core/clipboard';
import { isWorkbook } from '../../core/editor-document';
import { columnLabel, isFormulaSyntax, parseFormula, quoteSheetName } from '../../core/formula';
import { enteredDefinition, markedDefinition } from '../../core/formula/definition';
import {
  countsFromCell,
  definitionFormula,
  isNameText,
  nameKey,
  shiftedDefinition,
} from '../../core/formula/names';
import type { RefArea } from '../../core/formula/functions';
import { MAX_FORMULA_LENGTH } from '../../core/formula/value';
import { MAX_NAME_COMMENT, MAX_NAMES, nameKeyOn, type WorkbookName } from '../../core/workbook/names';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import { t } from '../i18n';
import type {
  DefinedNameDraft,
  DefinedNameEntry,
  DefinedNameProblem,
  DefinedNamesPort,
  NamedFrom,
} from '../ports/defined-names-port';
import type { ConvertReason, NotifyPort } from '../ports/ui-port';
import type { AppState, Tab } from '../state';
import { addName, changeName, deleteName, formulasWith } from '../state/names';
import type { LinkCommands } from './links';
import { offerEditAccess } from './shared';

export class NameCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & DefinedNamesPort,
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
    private readonly links: LinkCommands,
  ) {}

  /** Show the names of the file, and take what the user does with them while the panel is open. */
  async open(tab: Tab): Promise<boolean> {
    const doc = await this.ensureRsf(tab, 'names');
    if (!doc) {
      return false;
    }
    const { state } = this;
    /** The panel stays open while other files are looked at; it is about this one. */
    const isShown = (): boolean => tab.doc === doc && state.activeTab === tab;
    const named = (id: string | null): WorkbookName | null =>
      doc.names.list.find((own) => idOf(own) === id) ?? null;
    await this.ui.showDefinedNames({
      from: () => ({
        sheetId: doc.activeSheetId,
        row: tab.selection?.row ?? 0,
        col: tab.selection?.col ?? 0,
      }),
      entries: (from, search, most) => {
        const wanted = search.trim().toLowerCase();
        const found = doc.names.list
          .filter(({ hidden }) => !hidden)
          .filter(({ name, formula }) => `${name}\n${formula}`.toLowerCase().includes(wanted))
          .sort((a, b) => a.name.localeCompare(b.name) || idOf(a).localeCompare(idOf(b)));
        return { list: found.slice(0, most).map((own) => entryOf(doc, own, from)), count: found.length };
      },
      entry: (id, from) => {
        const own = named(id);
        return own && entryOf(doc, own, from);
      },
      sheets: () => doc.sheets.filter(({ kind }) => kind === 'grid').map(({ id, name }) => ({ id, name })),
      selected: () => {
        const range = state.selectedRange(tab);
        return range ? fixedCells(doc.activeSheet, range) : '';
      },
      isRelative: (meaning) => countsFromCell(formulaOf(meaning)),
      check: (draft, from, of) => problemOf(doc, draft, from, named(of)),
      save: async (draft, from, of) => {
        const known = named(of);
        if (
          !isShown() ||
          problemOf(doc, draft, from, known) ||
          !(await offerEditAccess(this.ui, state, tab))
        ) {
          return null;
        }
        const now = nameOf(doc, draft, from, known);
        if (known && isSame(known, now)) {
          return idOf(known);
        }
        const saved = known ? changeName(state, tab, doc, known, now) : addName(state, tab, doc, now);
        if (saved) {
          this.ui.notify(t(known ? 'notify.nameChanged' : 'notify.nameAdded', { name: now.name }), 'info');
        }
        return saved ? idOf(now) : null;
      },
      remove: (id) => void this.remove(tab, doc, named(id)),
      show: (id) => {
        const own = named(id);
        const place = own && placeOf(doc, own, { sheetId: doc.activeSheetId, row: 0, col: 0 });
        if (place && isShown()) {
          const { sheet, ...range } = place;
          this.links.goTo(tab, doc, { sheet: sheet ?? null, range });
        }
      },
      onChange: (listener) => {
        let { list } = doc.names;
        return state.subscribe((event) => {
          // Typing in cells changes no name.
          if (event === 'sheets' || (event === 'doc' && doc.names.list !== list)) {
            ({ list } = doc.names);
            listener();
          }
        });
      },
    });
    return true;
  }

  /** The cells the name `text` stands for in the active cell, or null. */
  cellsOf({ doc, selection }: Tab, text: string): RefArea | null {
    return isWorkbook(doc) && isNameText(text.trim())
      ? doc.names.cellsOf({ kind: 'named', name: text.trim() }, doc.activeSheetId, selection ?? undefined)
      : null;
  }

  /** Select the cells the name `text` stands for. */
  goTo(tab: Tab, text: string): boolean {
    const place = this.cellsOf(tab, text);
    if (!place || !isWorkbook(tab.doc)) {
      return false;
    }
    const { sheet, ...range } = place;
    return this.links.goTo(tab, tab.doc, { sheet: sheet ?? null, range });
  }

  private async remove(tab: Tab, doc: RsfDocument, own: WorkbookName | null): Promise<void> {
    if (!own || tab.doc !== doc || !(await offerEditAccess(this.ui, this.state, tab))) {
      return;
    }
    const count = formulasWith(doc, own);
    if (deleteName(this.state, tab, doc, own)) {
      const text = count > 0 ? 'notify.nameDeletedInUse' : 'notify.nameDeleted';
      this.ui.notify(t(text, { name: own.name, n: count }), count > 0 ? 'warn' : 'info');
    }
  }
}

const idOf = ({ name, sheetId }: WorkbookName): string => nameKeyOn(name, sheetId);

const isSame = (a: WorkbookName, b: WorkbookName): boolean =>
  a.name === b.name && a.formula === b.formula && (a.comment ?? '') === (b.comment ?? '');

const entryOf = (doc: RsfDocument, own: WorkbookName, from: NamedFrom): DefinedNameEntry => ({
  id: idOf(own),
  name: own.name,
  meaning: meaningOf(own.formula, from),
  sheetId: own.sheetId,
  comment: own.comment ?? '',
  isPlace: placeOf(doc, own, from) !== null,
});

/** `range` as a definition for any cell: whole columns and rows as such, so that new ones are in it too. */
function fixedCells({ name, rowCount, columnCount }: Worksheet, range: CellRange): string {
  const { top, left, bottom, right } = range;
  const [from, to] = [`$${columnLabel(left)}`, `$${columnLabel(right)}`];
  const cells =
    top === 0 && bottom === rowCount - 1 && rowCount > 1
      ? `${from}:${to}`
      : left === 0 && right === columnCount - 1 && columnCount > 1
        ? `$${top + 1}:$${bottom + 1}`
        : `${from}$${top + 1}${top === bottom && left === right ? '' : `:${to}$${bottom + 1}`}`;
  return `=${quoteSheetName(name)}!${cells}`;
}

/** The definition `formula` as it reads in the cell `from`. */
const meaningOf = (formula: string, { row, col }: NamedFrom): string =>
  markedDefinition(shiftedDefinition(formula, row, col));

/** The cells `own` stands for in the cell `from`; null for anything but cells. */
const placeOf = (doc: RsfDocument, own: WorkbookName, { sheetId, row, col }: NamedFrom): RefArea | null =>
  doc.names.cellsOf({ kind: 'named', name: own.name, ...sheetBefore(doc, own) }, own.sheetId ?? sheetId, {
    row,
    col,
  });

/** The worksheet to write before a name so that it is this one and not another worksheet's own. */
const sheetBefore = (doc: RsfDocument, { sheetId }: WorkbookName): { sheet?: string } =>
  sheetId === null ? {} : { sheet: doc.sheetById(sheetId)!.name };

/** What was entered as a formula: a number, a reference or a calculation as it is, and anything else as a text. */
function formulaOf(meaning: string): string {
  const text = meaning.trim();
  if (text.startsWith('=')) {
    return `=${text.slice(1).trim()}`;
  }
  const parsed = parseFormula(`=${text}`);
  // `2026-01-05` and `A-1` are no calculations.
  const isMeant = parsed.ok && (parsed.ast.kind !== 'binary' || /[!(]/.test(text));
  return isMeant ? `=${text}` : `="${text.replaceAll('"', '""')}"`;
}

/** The definition that was entered as `meaning` for the cell `from`. */
function definitionOf(doc: RsfDocument, meaning: string, { sheetId, row, col }: NamedFrom): string {
  const { name } = doc.sheetById(sheetId) ?? doc.activeSheet;
  return shiftedDefinition(enteredDefinition(formulaOf(meaning), name), -row, -col);
}

function nameOf(
  doc: RsfDocument,
  { name, meaning, sheetId, comment }: DefinedNameDraft,
  from: NamedFrom,
  known: WorkbookName | null,
): WorkbookName {
  const note = comment.trim().slice(0, MAX_NAME_COMMENT);
  return {
    name: name.trim(),
    // One that was not touched stays as it is written, not as it reads from here.
    formula:
      known && meaning === meaningOf(known.formula, from) ? known.formula : definitionOf(doc, meaning, from),
    sheetId: known ? known.sheetId : sheetId,
    ...(note ? { comment: note } : {}),
  };
}

function problemOf(
  doc: RsfDocument,
  { name, meaning, sheetId }: DefinedNameDraft,
  from: NamedFrom,
  known: WorkbookName | null,
): DefinedNameProblem | null {
  const own = name.trim();
  if (own === '') {
    return 'noName';
  }
  if (!isNameText(own)) {
    return 'badName';
  }
  const id = nameKeyOn(own, known ? known.sheetId : sheetId);
  if (doc.names.list.some((other) => other !== known && idOf(other) === id)) {
    return 'taken';
  }
  if (doc.sheets.some(({ tables }) => tables.some((table) => nameKey(table.name ?? '') === nameKey(own)))) {
    return 'tableName';
  }
  if (/^\s*=?\s*$/.test(meaning)) {
    return 'noMeaning';
  }
  const formula = definitionOf(doc, meaning, from);
  if (formula.length > MAX_FORMULA_LENGTH || !isFormulaSyntax(definitionFormula(formula))) {
    return 'badMeaning';
  }
  return known === null && doc.names.list.length >= MAX_NAMES ? 'tooMany' : null;
}
