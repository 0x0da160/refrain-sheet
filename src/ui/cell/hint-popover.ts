// SPDX-License-Identifier: MIT
/**
 * The popover of the button at the end of the formula bar (`./hint.ts`):
 * what there is to tell about the selected cell, and the steps it offers.
 */
import {
  cellsInColumn,
  changeYear,
  keepAsText,
  leaveAsText,
  makeNumbers,
  otherYears,
  placeLabel,
  textNumbersMessage,
} from '../../app/commands/cell-hints';
import { getLocale, t } from '../../app/i18n';
import { joinList } from '../../app/list-text';
import { getTypeColors, setTypeColors } from '../../app/settings';
import type { AppState, Selection, Tab } from '../../app/state';
import { columnLabel } from '../../core/formula';
import { formatSerialAsDate } from '../../core/formula/text-format';
import { exactText } from '../../core/formula/value';
import {
  type CellPlace,
  type ChangedNumber,
  changedNumber,
  type TextNumbers,
} from '../../core/workbook/cell/hints';
import { type CellType, lookalikeAt } from '../../core/workbook/cell/types';
import { isKeptValue } from '../../core/workbook/entered-input';
import type { RsfDocument } from '../../core/rsf/document';
import { openFormPopover } from '../anchored-popover';
import { callout } from '../callout';
import type { CellHint } from './hint';
import { cellTypeWords } from './type-icons';
import { textButton } from '../components/button';
import { atStart } from '../dialogs/shared';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import { rectOf } from '../popup';
import { yearAndWeekday } from '../year-choice';

/** The cell a popover is about, and where it opens. */
interface HintPlace {
  state: AppState;
  tab: Tab;
  doc: RsfDocument;
  cell: Selection;
  title: string;
  anchor: HTMLElement;
  goTo: (place: CellPlace) => void;
}

/** What fills the popover, and what closes it with the step to take. */
interface PopoverParts {
  body: HTMLElement;
  buttons: HTMLElement;
  done: (act: () => void) => void;
}

type Fill = (parts: PopoverParts) => void;

/** Open the popover for `hint`; the step that is chosen in it is taken once it is closed. */
export async function openHintPopover(hint: CellHint, place: HintPlace): Promise<void> {
  const fill = await contentOf(hint, place);
  const { anchor, title } = place;
  const act = await openFormPopover<() => void>({
    placement: { kind: 'below', rect: rectOf(anchor), anchor },
    title,
    className: 'cell-hint-popover',
    build: (body, buttons, done) => fill({ body, buttons, done }),
  });
  act?.();
}

async function contentOf(hint: CellHint, place: HintPlace): Promise<Fill> {
  const { tab, cell } = place;
  switch (hint.kind) {
    case 'changed': {
      const alike = await cellsInColumn(
        tab,
        cell.col,
        (doc, row) => changedNumber(doc, row, cell.col) !== null,
      );
      return (parts) => tellChanged(place, hint.changed, alike, parts);
    }
    case 'lookalike': {
      const { like } = hint;
      const alike = await cellsInColumn(
        tab,
        cell.col,
        (doc, row) => lookalikeAt(doc, row, cell.col) === like,
      );
      return (parts) => tellLookalike(place, like, alike, parts);
    }
    case 'formula':
      return (parts) => {
        if (hint.found) tellTextNumbers(place, hint.found, parts);
        if (hint.nearMatch.length > 0) parts.body.append(...nearMatchParts(hint.nearMatch));
      };
    case 'type':
      return (parts) => tellType(place, hint.type, parts);
  }
}

/** The button for the step most people want; the keyboard starts on it. */
const mainButton = (label: string, onClick: () => void): HTMLButtonElement =>
  textButton({ label, primary: true, attrs: { 'data-autofocus': '' }, onClick });

/** The words for the cells of a column that a step is for. */
const inColumn = (cells: readonly Selection[], { col }: Selection): Record<string, string> => ({
  n: cells.length.toLocaleString('en-US'),
  column: columnLabel(col),
});

/** Why a number does not look as it was typed, and the ways to make it text. */
function tellChanged(
  { state, tab, cell }: HintPlace,
  changed: ChangedNumber,
  alike: readonly Selection[],
  { body, buttons, done }: PopoverParts,
): void {
  body.append(
    callout('info', tFormatted('cellHint.changed.message', { ...changed })),
    callout('impact', t('cellHint.changed.impact')),
  );
  const keep = (cells: readonly Selection[]) => () => done(() => keepAsText(state, tab, cells));
  if (alike.length > 1) {
    const label = t('cellHint.changed.column', inColumn(alike, cell));
    buttons.append(atStart(textButton({ label, onClick: keep(alike) })));
  }
  buttons.append(mainButton(t('cellHint.changed.cell'), keep([cell])));
}

/** That a text only looks like a number or a date, the way to make it one, and the way to leave it as it is. */
function tellLookalike(
  { state, tab, doc, cell }: HintPlace,
  like: CellType,
  alike: readonly Selection[],
  { body, buttons, done }: PopoverParts,
): void {
  const words = { ...cellTypeWords(like), ...inColumn(alike, cell) };
  const several = alike.length > 1;
  const all = several ? alike : [cell];
  body.append(
    callout(
      'info',
      tFormatted('cellHint.lookalike.message', { ...words, text: doc.getDisplayValue(cell.row, cell.col) }),
    ),
    callout('tip', t(several ? 'cellHint.lookalike.leaveAll' : 'cellHint.lookalike.leave', words)),
  );
  const leave = (): void => done(() => leaveAsText(state, tab, all));
  const make = (cells: readonly Selection[]) => () => done(() => makeNumbers(state, tab, cells));
  buttons.append(atStart(textButton({ label: t('cellHint.lookalike.keep'), onClick: leave })));
  if (several) {
    const label = t('cellHint.lookalike.column', words);
    buttons.append(textButton({ label, onClick: make(alike) }));
  }
  buttons.append(mainButton(t('cellHint.lookalike.cell', words), make([cell])));
}

/** Which numbers a formula passes over, the way to the first one, and the way to make them numbers. */
function tellTextNumbers(
  { state, tab, doc, goTo }: HintPlace,
  found: TextNumbers,
  { body, buttons, done }: PopoverParts,
): void {
  const sheet = doc.activeSheet;
  body.append(callout('info', textNumbersMessage(found, sheet)));
  if (found.own.length < found.count) {
    body.append(callout('tip', tFormatted('cellHint.skipped.byFormula')));
  }
  const label = t('cellHint.skipped.goTo', { cell: placeLabel(found.first, sheet) });
  const go = textButton({ label, onClick: () => done(() => goTo(found.first)) });
  if (found.own.length === 0) {
    buttons.append(go);
    return;
  }
  const n = found.own.length.toLocaleString('en-US');
  const convert = (): void => done(() => makeNumbers(state, tab, found.own));
  buttons.append(atStart(go), mainButton(t('cellHint.skipped.convert', { n }), convert));
}

/** What the functions named `functions` do without their last argument, and how to find exact matches. */
function nearMatchParts(functions: readonly string[]): HTMLElement[] {
  const exact = functions.every((name) => name === 'MATCH') ? '0' : 'FALSE';
  return [
    callout('info', tFormatted('cellHint.nearMatch.message', { functions: joinList(functions) })),
    callout('tip', tFormatted('cellHint.nearMatch.exact', { exact })),
  ];
}

/** What a value of this type is good for, all of it where the cell shows a part, and the colors for the whole sheet. */
function tellType(
  { state, tab, doc, cell }: HintPlace,
  type: CellType,
  { body, buttons, done }: PopoverParts,
): void {
  const isWorkedOut = doc.isFormulaCell(cell.row, cell.col) && !isKeptValue(doc.getValue(cell.row, cell.col));
  const about = t(`cellType.${type}.about`);
  body.append(callout('info', isWorkedOut ? t('cellType.byFormula', { about }) : about));
  // What was typed is in the formula bar; what a formula works out is not.
  const whole = type === 'date' || isWorkedOut ? wholeValue(doc, cell, type) : null;
  if (whole !== null) {
    body.append(callout('tip', tFormatted('cellType.whole', { value: whole })));
  }
  const days = type === 'date' ? otherYears(doc, cell) : [];
  if (days.length > 0) {
    body.append(
      el('div', { text: t('yearChoice.change'), attrs: { 'aria-hidden': 'true' } }),
      el('div', { className: 'button-row', attrs: { role: 'group', 'aria-label': t('yearChoice.change') } }, [
        ...days.map((day) =>
          textButton({
            label: yearAndWeekday(day),
            onClick: () => done(() => changeYear(state, tab, cell, day.year)),
          }),
        ),
      ]),
    );
  }
  const isOn = getTypeColors();
  const label = t(isOn ? 'cellType.colorOff' : 'cellType.colorAll');
  const toggle = (): void => {
    setTypeColors(!isOn);
    state.emit('view');
  };
  buttons.append(textButton({ label, onClick: () => done(toggle) }));
}

/** The whole value of a number or a date whose cell shows it otherwise, or null when it shows all of it. */
function wholeValue(doc: RsfDocument, { row, col }: Selection, type: CellType): string | null {
  const value = doc.evaluateCell(row, col);
  if (value.type !== 'number' || type === 'time') {
    return null;
  }
  const whole =
    type === 'date' ? formatSerialAsDate(value.value, DAY_CODE[getLocale()], getLocale()) : exactText(value);
  return whole === doc.getDisplayValue(row, col).replaceAll(',', '') ? null : whole;
}

/** How a day is written in full. */
const DAY_CODE = { en: 'mmmm d, yyyy (ddd)', ja: 'yyyy年m月d日(ddd)' };
