// SPDX-License-Identifier: MIT
import { isCsv } from '../../core/editor-document';
import { isFormula } from '../../core/formula';
import type { TextRun } from '../../core/workbook/rich-text';
import type { AppState, Tab } from '../state';
import { typedInput } from '../state/entered';
import { growTable } from '../state/table-growth';
import type { UiPort } from '../ports/ui-port';
import { tellAfterTyping } from './cell-hints';
import type { FormatCommands } from './format';
import { waitsForEditing } from './shared';

/** What goes into a cell: `Commands.commitCellEdit` says what the arguments are. */
export type CellEntry = [
  tab: Tab,
  row: number,
  col: number,
  value: string,
  runs?: TextRun[] | null,
  year?: number,
];

/** Takes what was typed into a cell, in the grid or the formula bar (`Commands.commitCellEdit`). */
export class CellEntryCommands {
  /** The entry that waits for an answer: a formula typed into a CSV file asks about converting it first. */
  waiting: Promise<boolean> | null = null;

  constructor(
    private readonly state: AppState,
    private readonly ui: UiPort,
    private readonly format: FormatCommands,
    /** Offers to convert a CSV file for a formula; whether it is done is for the entry to see. */
    private readonly offerConversion: (tab: Tab) => Promise<unknown>,
    private readonly isConverting: (tab: Tab) => boolean,
  ) {}

  commit(...entry: CellEntry): Promise<boolean> {
    const [tab, , , value] = entry;
    if (!isCsv(tab.doc) || !isFormula(value) || this.isConverting(tab)) {
      return this.enter(...entry);
    }
    const waiting = this.offerConversion(tab).then(() => this.enter(...entry));
    this.waiting = waiting;
    return waiting.finally(() => {
      if (this.waiting === waiting) {
        this.waiting = null;
      }
    });
  }

  private async enter(...entry: CellEntry): Promise<boolean> {
    const { state, format } = this;
    const [tab, row, col, value, runs, year] = entry;
    if (waitsForEditing(state, tab, () => void this.commit(...entry))) {
      return false;
    }
    const { input, look } = runs?.length
      ? { input: value, look: null }
      : typedInput(tab.doc, row, col, value, year);
    const before = tab.doc.getValue(row, col);
    const styled = look ?? format.styleForEdit(tab, row, col, input, runs);
    const isDone = styled
      ? format.editCellWithStyle(tab, row, col, input, styled.before, styled.after)
      : state.editCell(tab, row, col, input);
    if (isDone) {
      growTable(state, tab, [{ row, col, before, after: input }]);
      tellAfterTyping(state, this.ui, tab, row, col);
    }
    return isDone;
  }
}
