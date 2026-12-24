// SPDX-License-Identifier: MIT
/**
 * What is easy to miss about the selected cell, at the end of the formula
 * bar: a button in a few words (「文字列の数値 3 個」) that opens a popover
 * with the reason and what can be done (design system D-53). The cells it
 * tells of are found by `core/workbook/cell-hints.ts`; no result changes
 * unless a button in the popover is pressed.
 */
import { Info } from 'lucide';
import {
  changedInColumn,
  hintedDoc,
  keepAsText,
  makeNumbers,
  placeLabel,
  textNumbersMessage,
} from '../app/commands/cell-hints';
import { t } from '../app/i18n';
import type { AppState, Selection, Tab } from '../app/state';
import { columnLabel } from '../core/formula';
import {
  type CellPlace,
  type ChangedNumber,
  changedNumber,
  findTextNumbers,
  formulaHints,
  type TextNumbers,
} from '../core/workbook/cell-hints';
import type { RsfDocument } from '../core/workbook/rsf-document';
import { openFormPopover } from './anchored-popover';
import { callout } from './callout';
import { barButton, setButtonLabel, textButton } from './components/button';
import { atStart } from './dialogs/shared';
import { tFormatted } from './formatted-text';
import { rectOf } from './popup';
import { setTooltip } from './tooltip';

/** What there is to tell about one cell: a number, or a formula with either or both. */
type Hint =
  | { kind: 'changed'; changed: ChangedNumber }
  | { kind: 'formula'; found: TextNumbers | null; nearMatch: string[] };

export class CellHintButton {
  readonly element: HTMLButtonElement;
  private hint: Hint | null = null;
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
    const changed = changedNumber(doc, row, col);
    const formula = changed ? null : formulaHints(doc, doc.activeSheet, row, col);
    const nearMatch = formula?.nearMatch ?? [];
    if (changed) {
      this.show({ kind: 'changed', changed });
    } else {
      this.show(nearMatch.length > 0 ? { kind: 'formula', found: null, nearMatch } : null);
    }
    if (formula?.ranges.length) {
      void findTextNumbers(doc, formula.ranges, () => this.shownFor !== now).then((found) => {
        if (found && this.shownFor === now) {
          this.show({ kind: 'formula', found, nearMatch });
        }
      });
    }
  }

  private show(hint: Hint | null): void {
    this.hint = hint;
    this.element.hidden = hint === null;
    this.name();
  }

  /** Name the button; also after a change of language. */
  private name(): void {
    if (this.hint) {
      const { label, title } = wordsOf(this.hint);
      setButtonLabel(this.element, label);
      this.element.setAttribute('aria-label', `${title}: ${label}`);
      setTooltip(this.element, title);
    }
  }

  private async open(): Promise<void> {
    const [{ hint }, tab] = [this, this.state.activeTab];
    const doc = tab && hintedDoc(tab);
    if (!hint || !doc || !tab.selection) {
      return;
    }
    const cell = tab.selection;
    const inColumn = hint.kind === 'changed' ? ((await changedInColumn(tab, cell.col)) ?? []) : [];
    const act = await openFormPopover<() => void>({
      placement: { kind: 'below', rect: rectOf(this.element), anchor: this.element },
      title: wordsOf(hint).title,
      className: 'cell-hint-popover',
      build: (body, buttons, done) => {
        if (hint.kind === 'changed') {
          this.tellChanged(tab, cell, hint.changed, inColumn, { body, buttons, done });
        } else {
          if (hint.found) this.tellTextNumbers(tab, doc, hint.found, { body, buttons, done });
          if (hint.nearMatch.length > 0) body.append(...nearMatchParts(hint.nearMatch));
        }
      },
    });
    act?.();
  }

  /** Why a number does not look as it was typed, and the ways to make it text. */
  private tellChanged(
    tab: Tab,
    cell: Selection,
    changed: ChangedNumber,
    inColumn: readonly Selection[],
    { body, buttons, done }: PopoverParts,
  ): void {
    body.append(
      callout('info', tFormatted('cellHint.changed.message', { ...changed })),
      callout('impact', t('cellHint.changed.impact')),
    );
    const keep = (cells: readonly Selection[]) => () => done(() => keepAsText(this.state, tab, cells));
    if (inColumn.length > 1) {
      const label = t('cellHint.changed.column', {
        n: inColumn.length.toLocaleString('en-US'),
        column: columnLabel(cell.col),
      });
      buttons.append(atStart(textButton({ label, onClick: keep(inColumn) })));
    }
    buttons.append(mainButton(t('cellHint.changed.cell'), keep([cell])));
  }

  /** Which numbers a formula passes over, the way to the first one, and the way to make them numbers. */
  private tellTextNumbers(
    tab: Tab,
    doc: RsfDocument,
    found: TextNumbers,
    { body, buttons, done }: PopoverParts,
  ): void {
    const sheet = doc.activeSheet;
    body.append(callout('info', textNumbersMessage(found, sheet)));
    if (found.own.length < found.count) {
      body.append(callout('tip', tFormatted('cellHint.skipped.byFormula')));
    }
    const label = t('cellHint.skipped.goTo', { cell: placeLabel(found.first, sheet) });
    const go = textButton({ label, onClick: () => done(() => this.goTo(found.first)) });
    if (found.own.length === 0) {
      buttons.append(go);
      return;
    }
    const n = found.own.length.toLocaleString('en-US');
    const convert = (): void => done(() => makeNumbers(this.state, tab, found.own));
    buttons.append(atStart(go), mainButton(t('cellHint.skipped.convert', { n }), convert));
  }
}

/** What fills the popover, and what closes it with the step to take. */
interface PopoverParts {
  body: HTMLElement;
  buttons: HTMLElement;
  done: (act: () => void) => void;
}

/** The button for the step most people want; the keyboard starts on it. */
const mainButton = (label: string, onClick: () => void): HTMLButtonElement =>
  textButton({ label, primary: true, attrs: { 'data-autofocus': '' }, onClick });

/** What the functions named `functions` do without their last argument, and how to find exact matches. */
function nearMatchParts(functions: readonly string[]): HTMLElement[] {
  const exact = functions.every((name) => name === 'MATCH') ? '0' : 'FALSE';
  return [
    callout('info', tFormatted('cellHint.nearMatch.message', { functions: functions.join(', ') })),
    callout('tip', tFormatted('cellHint.nearMatch.exact', { exact })),
  ];
}

/** The most digits the button shows of a number. */
const MAX_LABEL_DIGITS = 20;
const shortened = (typed: string): string =>
  typed.length > MAX_LABEL_DIGITS ? `${typed.slice(0, MAX_LABEL_DIGITS)}…` : typed;

function wordsOf(hint: Hint): { label: string; title: string } {
  if (hint.kind === 'changed') {
    const typed = shortened(hint.changed.typed);
    return { title: t('cellHint.changed.title'), label: t('cellHint.changed.label', { typed }) };
  }
  if (hint.found) {
    const n = hint.found.count.toLocaleString('en-US');
    return { title: t('cellHint.skipped.title'), label: t('cellHint.skipped.label', { n }) };
  }
  return { title: t('cellHint.nearMatch.title'), label: t('cellHint.nearMatch.label') };
}
