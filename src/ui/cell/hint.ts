// SPDX-License-Identifier: MIT
/**
 * What the selected cell holds, at the end of the formula bar: the type of
 * its value (「日付」), or in its place what is easy to miss about it
 * (「文字列の数値 3 個」). The button opens a popover with the reason and what
 * can be done (design system D-53, `./hint-popover.ts`). What there is
 * to tell is found by `src/core/workbook/cell/hints.ts` and `src/core/workbook/cell/types.ts`; no
 * result changes unless a button in the popover is pressed.
 */
import { Info, type IconNode } from 'lucide';
import { hintedDoc } from '../../app/commands/cell-hints';
import { t } from '../../app/i18n';
import type { AppState, Tab } from '../../app/state';
import { formatSerialAsDate } from '../../core/formula/text-format';
import {
  type CellPlace,
  type ChangedNumber,
  changedNumber,
  findTextNumbers,
  formulaHints,
  type TextNumbers,
} from '../../core/workbook/cell/hints';
import { shownParts } from '../../core/workbook/cell/number-format';
import { type CellType, cellTypeAt, lookalikeAt } from '../../core/workbook/cell/types';
import type { RsfDocument } from '../../core/rsf/document';
import { openHintPopover } from './hint-popover';
import { CELL_TYPE_ICONS, cellTypeName, cellTypeWords } from './type-icons';
import { barButton, setButtonIcon, setButtonLabel } from '../components/button';
import { setTooltip } from '../tooltip';

/** What there is to tell about one cell: a number, a text that looks like one, a formula, or just its type. */
export type CellHint =
  | { kind: 'changed'; changed: ChangedNumber }
  | { kind: 'formula'; found: TextNumbers | null; nearMatch: string[] }
  | { kind: 'lookalike'; like: CellType }
  | { kind: 'type'; type: CellType; hiddenYear: string | null };

export class CellHintButton {
  readonly element: HTMLButtonElement;
  private hint: CellHint | null = null;
  /** The document, its state and the cell the hint is for, so that a refresh for something else does no work. */
  private shownFor: { doc: RsfDocument; revision: number; sheet: string; row: number; col: number } | null =
    null;

  constructor(
    private readonly state: AppState,
    private readonly goTo: (place: CellPlace) => void,
  ) {
    this.element = barButton({
      label: '',
      icon: Info,
      className: 'cell-hint',
      attrs: { 'aria-haspopup': 'dialog' },
      onClick: () => void this.open(),
    });
    this.element.hidden = true;
    // Pressing it leaves the bar's text as it is, rather than ending an edit there.
    this.element.addEventListener('mousedown', (event) => event.preventDefault());
  }

  /** Show what there is to tell about the active cell of `tab`. */
  refresh(tab: Tab | null): void {
    const doc = tab && hintedDoc(tab);
    if (!doc || !tab.selection) {
      this.shownFor = null;
      this.show(null);
      return;
    }
    const { row, col } = tab.selection;
    const now = { doc, revision: doc.revisionCounter, sheet: doc.activeSheetId, row, col };
    const last = this.shownFor;
    if (last && Object.entries(now).every(([key, value]) => last[key as keyof typeof now] === value)) {
      this.name();
      return;
    }
    this.shownFor = now;
    const formula = formulaHints(doc, doc.activeSheet, row, col);
    const nearMatch = formula?.nearMatch ?? [];
    this.show(nearMatch.length > 0 ? { kind: 'formula', found: null, nearMatch } : hintOf(doc, row, col));
    if (formula?.ranges.length) {
      void findTextNumbers(doc, formula.ranges, () => this.shownFor !== now).then((found) => {
        if (found && this.shownFor === now) {
          this.show({ kind: 'formula', found, nearMatch });
        }
      });
    }
  }

  private show(hint: CellHint | null): void {
    this.hint = hint;
    this.element.hidden = hint === null;
    this.name();
  }

  /** Name the button; also after a change of language. */
  private name(): void {
    if (this.hint) {
      const { label, title } = wordsOf(this.hint);
      setButtonIcon(this.element, iconOf(this.hint));
      setButtonLabel(this.element, label);
      this.element.classList.toggle('is-type', this.hint.kind === 'type');
      this.element.setAttribute('aria-label', `${title}: ${label}`);
      setTooltip(this.element, title);
    }
  }

  private async open(): Promise<void> {
    const [{ hint }, tab] = [this, this.state.activeTab];
    const doc = tab && hintedDoc(tab);
    if (hint && doc && tab.selection) {
      const { title } = wordsOf(hint);
      const { state, goTo, element: anchor } = this;
      await openHintPopover(hint, {
        ...{ state, tab, doc, cell: tab.selection },
        ...{ title, anchor, goTo },
      });
    }
  }
}

/** What there is to tell about a cell by what it holds, or null for an empty one. */
function hintOf(doc: RsfDocument, row: number, col: number): CellHint | null {
  const changed = changedNumber(doc, row, col);
  if (changed) {
    return { kind: 'changed', changed };
  }
  const like = lookalikeAt(doc, row, col);
  const type = like ? null : cellTypeAt(doc, row, col);
  return like
    ? { kind: 'lookalike', like }
    : type && { kind: 'type', type, hiddenYear: type === 'date' ? hiddenYear(doc, row, col) : null };
}

/** The year of a date whose cell does not show it (`12/24`), or null. */
function hiddenYear(doc: RsfDocument, row: number, col: number): string | null {
  const value = doc.evaluateCell(row, col);
  const isShown = shownParts(doc.getStyle(row, col)?.numberFormat).year;
  return isShown || value.type !== 'number' ? null : formatSerialAsDate(value.value, 'yyyy');
}

const iconOf = (hint: CellHint): IconNode => (hint.kind === 'type' ? CELL_TYPE_ICONS[hint.type] : Info);

/** The most digits the button shows of a number. */
const MAX_LABEL_DIGITS = 20;
const shortened = (typed: string): string =>
  typed.length > MAX_LABEL_DIGITS ? `${typed.slice(0, MAX_LABEL_DIGITS)}…` : typed;

function wordsOf(hint: CellHint): { label: string; title: string } {
  switch (hint.kind) {
    case 'type': {
      const { type, hiddenYear: year } = hint;
      const label = year === null ? cellTypeName(type) : t('cellType.dateIn', { year });
      return { title: t('cellType.title'), label };
    }
    case 'lookalike': {
      const words = cellTypeWords(hint.like);
      return { title: t('cellHint.lookalike.title', words), label: t('cellHint.lookalike.label', words) };
    }
    case 'changed': {
      const typed = shortened(hint.changed.typed);
      return { title: t('cellHint.changed.title'), label: t('cellHint.changed.label', { typed }) };
    }
    case 'formula': {
      const n = hint.found?.count.toLocaleString('en-US');
      return n === undefined
        ? { title: t('cellHint.nearMatch.title'), label: t('cellHint.nearMatch.label') }
        : { title: t('cellHint.skipped.title'), label: t('cellHint.skipped.label', { n }) };
    }
  }
}
