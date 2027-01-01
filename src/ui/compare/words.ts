// SPDX-License-Identifier: MIT
/** One change of a comparison in words. What was found as a whole is told by `app/commands/compare/wording.ts`. */
import { columnTitle, number } from '../../app/commands/compare/wording';
import { getLocale, t } from '../../app/i18n';
import { joinList } from '../../app/list-text';
import { aroundDifference } from '../../core/compare/lines';
import { numericChange, withSpacesShown } from '../../core/compare/loose';
import type { Step, StepKind, TableComparison } from '../../core/compare/tables';
import { comparedName, type Comparison } from '../../app/state/comparisons';
import type { ChangedCell, CompareSession } from './session';

/** The kinds of changes in the order they are listed, each with the sign it is marked by. */
export const CHANGE_SIGNS: ReadonlyArray<readonly [StepKind, string]> = [
  ['changed', '≠'],
  ['added', '＋'],
  ['removed', '−'],
  ['moved', '⇅'],
  ['style', '≈'],
];

/** Both files' names, for the tab of a comparison. */
export const comparisonName = ({ left, right }: Comparison): string =>
  t('compare.tab', { left: comparedName(left), right: comparedName(right) });

export const kindName = (kind: StepKind): string => t(`compare.kind.${kind}`);

/** A value with its hidden characters and outer spaces drawn, or a word for an empty one. */
export const shownValue = (value: string): string => withSpacesShown(value) || t('compare.empty');

/** How much more or less a number is, with its sign; empty when either value is no number. */
export function changeOf(left: string, right: string): string {
  const change = numericChange(left, right);
  if (!change) return '';
  const size = Math.abs(change).toLocaleString(getLocale(), { maximumFractionDigits: 10 });
  return `${change > 0 ? '＋' : '−'}${size}`;
}

/** Where a step stands: its row, or the row of the earlier file for one that was removed. */
export function placeOf(session: CompareSession, step: Step): string {
  const side = step.right < 0 ? 'left' : 'right';
  return t(`compare.row.${side}`, { n: number((session.fileRow(step, side) ?? 0) + 1) });
}

/** The most of a value that is needed to recognize its row. */
const NAME_LENGTH = 40;

/** The values a row is recognized by, each as one short line. */
export function rowName(session: CompareSession, table: TableComparison, step: Step): string[] {
  const side = step.right < 0 ? 'left' : 'right';
  return session
    .nameColumns(table)
    .map((column) => table.value(step, column, side))
    .filter((value) => value !== '')
    .map((value) => {
      const letters = Array.from(value.slice(0, NAME_LENGTH * 2).replace(/\s+/g, ' '));
      return letters.length > NAME_LENGTH ? `${letters.slice(0, NAME_LENGTH).join('')}…` : letters.join('');
    });
}

/** Two values with more characters than this are told only where they differ. */
const LONG_VALUES = 60;

function changedCellText(
  session: CompareSession,
  table: TableComparison,
  step: Step,
  { column, difference }: ChangedCell,
): string {
  const [left, right] = session.values(table, step, column);
  const change = changeOf(left, right);
  const near = left.length + right.length > LONG_VALUES ? aroundDifference(left, right) : { left, right };
  const parts = {
    column: columnTitle(column),
    left: shownValue(near.left),
    right: shownValue(near.right),
  };
  if (difference === 'style') return t('compare.cell.style', parts);
  return change === '' ? t('compare.cell', parts) : t('compare.cell.by', { ...parts, change });
}

/** Cells told in the line about a change; the rest are counted. */
const CELLS_TOLD = 4;

/** One change in a line of text, shown under the comparison and read aloud. */
export function describeChange(session: CompareSession, at: number): string {
  const step = session.steps[at];
  const { result } = session;
  const table = result?.as === 'table' ? result.table : null;
  const name = table ? rowName(session, table, step).join(' ') : '';
  const place = [placeOf(session, step), name].filter((part) => part !== '').join(' ');
  const count = session.runLength(at);
  if (count > 1) {
    return t('compare.change', { place, what: t(`compare.run.${step.kind}`, { n: number(count) }) });
  }
  const cells = table ? session.changedCells(table, step) : [];
  if (!table || cells.length === 0) {
    return t('compare.change', { place, what: kindName(session.shownKind(step)) });
  }
  const told = cells.slice(0, CELLS_TOLD).map((cell) => changedCellText(session, table, step, cell));
  if (cells.length > CELLS_TOLD) {
    told.push(t('compare.moreColumns', { n: number(cells.length - CELLS_TOLD) }));
  }
  return t('compare.change', { place, what: joinList(told) });
}

/** How much was compared, and in how much of it something differs; nothing before the first result. */
export function describeScope({ result, steps, changes }: CompareSession): string {
  if (!result) return '';
  const total = number(steps.length);
  return changes === 0
    ? t('compare.scope.none', { total })
    : t('compare.scope', { total, n: number(changes) });
}
