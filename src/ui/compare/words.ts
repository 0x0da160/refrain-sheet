// SPDX-License-Identifier: MIT
/** What a comparison says in words: the result, one change, and remarks about the files. */
import { writtenAs } from '../../app/commands/compare/content';
import { getLocale, t } from '../../app/i18n';
import { joinList, withNote } from '../../app/list-text';
import { aroundDifference } from '../../core/compare/lines';
import { numericChange, withSpacesShown } from '../../core/compare/loose';
import type { ComparedColumn, Step, StepKind, TableComparison } from '../../core/compare/tables';
import { columnLabel } from '../../core/formula/refs';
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

export const number = (n: number): string => n.toLocaleString(getLocale());

/** Both files' names, for the tab of a comparison. */
export const comparisonName = ({ left, right }: Comparison): string =>
  t('compare.tab', { left: comparedName(left), right: comparedName(right) });

export const kindName = (kind: StepKind): string => t(`compare.kind.${kind}`);

/** The heading of a column, or its letter when it has none. */
export function columnTitle(column: ComparedColumn): string {
  if (column.name !== '') return column.name;
  return t('compare.columnNoName', { col: columnLabel(Math.max(column.left, column.right)) });
}

/** The columns in one line, the heading of each in quotation marks. */
const titles = (columns: readonly ComparedColumn[]): string =>
  joinList(
    columns.map((column) =>
      column.name === '' ? columnTitle(column) : t('list.name', { name: column.name }),
    ),
  );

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

function changedCellText(table: TableComparison, step: Step, { column, difference }: ChangedCell): string {
  const left = table.value(step, column, 'left');
  const right = table.value(step, column, 'right');
  const change = changeOf(left, right);
  const near = left.length + right.length > LONG_VALUES ? aroundDifference(left, right) : { left, right };
  const parts = {
    column: columnTitle(column),
    left: shownValue(near.left),
    right: shownValue(near.right),
  };
  if (difference !== 'value') return t('compare.cell.style', parts);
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
    return t('compare.change', { place, what: kindName(step.kind) });
  }
  const told = cells.slice(0, CELLS_TOLD).map((cell) => changedCellText(table, step, cell));
  if (cells.length > CELLS_TOLD) {
    told.push(t('compare.moreColumns', { n: number(cells.length - CELLS_TOLD) }));
  }
  return t('compare.change', { place, what: joinList(told) });
}

/** Differences of the files as a whole, which no row shows. */
export function fileDifferences({ comparison, result }: CompareSession): string[] {
  const out: string[] = [];
  const tell = (key: string, params: Record<string, string>): void => {
    out.push(t(`compare.file.${key}`, params));
  };
  if (result?.as === 'table') {
    const { columns, changedNotes } = result.table;
    const added = columns.filter((column) => column.left < 0);
    const removed = columns.filter((column) => column.right < 0);
    if (added.length > 0) tell('columnsAdded', { names: titles(added) });
    if (removed.length > 0) tell('columnsRemoved', { names: titles(removed) });
    for (const { formerName, name } of columns) {
      if (formerName !== undefined) tell('columnRenamed', { left: formerName, right: name });
    }
    if (columns.some((column) => column.moved)) tell('columnsMoved', {});
    if (changedNotes > 0) tell('notes', { n: number(changedNotes) });
  }
  const left = writtenAs(comparison.left);
  const right = writtenAs(comparison.right);
  if (left && right) {
    const encoding = ({ encoding, bom }: typeof left): string =>
      bom ? withNote(t(`encoding.${encoding}`), t('compare.withBom')) : t(`encoding.${encoding}`);
    if (encoding(left) !== encoding(right)) {
      tell('encoding', { left: encoding(left), right: encoding(right) });
    }
    if (left.lineEndings !== right.lineEndings) {
      const ending = (ends: string): string => t(`compare.lineEndings.${ends}`);
      tell('lineEndings', { left: ending(left.lineEndings), right: ending(right.lineEndings) });
    }
  }
  return out;
}

/** The columns left out of the comparison, by name. */
function skippedColumns({ result }: CompareSession): string {
  return result?.as === 'table' ? titles(result.table.columns.filter((column) => column.skipped)) : '';
}

/**
 * The result in one line. It says the files are the same only when every byte
 * is known to be; anything not compared is named with it.
 */
export function verdict(session: CompareSession): string {
  const { result, counts, changes } = session;
  if (!result) return '';
  if (result.identical) return t('compare.verdict.identical');
  const skipped = skippedColumns(session);
  const told = (text: string): string =>
    skipped === '' ? text : withNote(text, t('compare.verdict.skipped', { names: skipped }));
  if (changes > 0) {
    const parts = [t('compare.verdict.changes', { n: number(changes - counts.style) })];
    if (counts.style > 0) parts.push(t('compare.verdict.style', { n: number(counts.style) }));
    parts.push(t('compare.verdict.same', { n: number(counts.same) }));
    if (result.as === 'table' && result.table.keys.length > 0) {
      parts.push(t('compare.verdict.keys', { names: titles(result.table.keys) }));
    }
    return told(parts.join(' · '));
  }
  if (result.as === 'text') return t('compare.verdict.linesSame');
  const { columns, changedNotes } = result.table;
  const columnsDiffer = columns.some(
    ({ left, right, formerName, moved }) => left < 0 || right < 0 || formerName !== undefined || moved,
  );
  if (columnsDiffer) return told(t('compare.verdict.columns'));
  if (changedNotes > 0) return told(t('compare.verdict.notes'));
  return told(t(session.ways.includes('text') ? 'compare.verdict.valuesSame' : 'compare.verdict.cellsSame'));
}

/** Something about the files that changes how to read the result, with what to do about it. */
export interface Remark {
  text: string;
  action?: { label: string; run: 'skip' | 'unskip' | 'style' | 'moved' | 'header' };
  /** The columns `skip` leaves out. */
  columns?: readonly ComparedColumn[];
}

/** Whether to show or hide a kind of change that there is much of. */
function kindRemark(session: CompareSession, kind: 'style' | 'moved', count: number): Remark {
  const state = session.hidden.has(kind) ? 'hidden' : 'shown';
  return {
    text: t(`compare.remark.${kind}.${state}`, { n: number(count) }),
    action: { label: t(state === 'hidden' ? 'compare.remark.show' : 'compare.remark.hide'), run: kind },
  };
}

/** The remarks about two tables, the ones that matter most first. */
export function remarksOn(session: CompareSession): Remark[] {
  const { result } = session;
  if (result?.as !== 'table') return [];
  const { table } = result;
  const remarks: Remark[] = [];
  for (const side of ['left', 'right'] as const) {
    const { rows, cutFrom } = result[side];
    if (cutFrom !== null) {
      const counts = { n: number(rows.length), total: number(cutFrom) };
      remarks.push({ text: t(`compare.remark.cut.${side}`, counts) });
    }
  }
  const [noisy] = table.noisy;
  if (noisy) {
    const counts = { name: columnTitle(noisy), n: number(noisy.changed), total: number(table.paired) };
    remarks.push({
      text: t('compare.remark.noisy', counts),
      action: { label: t('compare.remark.skip'), run: 'skip' },
      columns: [noisy],
    });
  }
  const skipped = skippedColumns(session);
  if (skipped !== '') {
    remarks.push({
      text: t('compare.remark.skipped', { names: skipped }),
      action: { label: t('compare.remark.unskip'), run: 'unskip' },
    });
  }
  const zeros = table.reasons.get('zeros');
  if (zeros) remarks.push({ text: t('compare.remark.zeros', { n: number(zeros) }) });
  if (session.manyRestyled) remarks.push(kindRemark(session, 'style', table.counts.style));
  if (table.reordered) remarks.push(kindRemark(session, 'moved', table.counts.moved));
  if (table.repeatedKeys > 0) {
    const counts = { names: titles(table.keys), n: number(table.repeatedKeys) };
    remarks.push({ text: t('compare.remark.repeated', counts) });
  }
  if (table.noteRows > 0 && table.hasHeader) {
    remarks.push({ text: t('compare.remark.header', { n: number(table.right.offset) }) });
  }
  if (!table.hasHeader && session.header === 'auto') {
    remarks.push({
      text: t('compare.remark.noHeader'),
      action: { label: t('compare.remark.useHeader'), run: 'header' },
    });
  }
  return remarks;
}
