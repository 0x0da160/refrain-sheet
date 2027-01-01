// SPDX-License-Identifier: MIT
/**
 * What a comparison found, in words. The list beside the comparison, the text
 * for a message and the change record all take theirs from here, so a reader
 * of one finds the same things said the same way in the others.
 */
import type { ComparedColumn } from '../../../core/compare/columns';
import type { Finding, FindingKind } from '../../../core/compare/findings';
import type { WritingDifference, WritingKind } from '../../../core/compare/writing';
import type { DelimiterId } from '../../../core/csv/byte-csv-parser';
import type { ChangeRecordChanges, ChangeRecordColumn } from '../../../core/csv/change-record';
import { columnLabel } from '../../../core/formula/refs';
import { getLocale, t } from '../../i18n';
import { joinList, withNote } from '../../list-text';
import { comparedName, type Comparison } from '../../state/comparisons';
import { delimiterName } from '../../table-format';
import type { ComparedTables, CompareResult } from './run';

/** Findings that are told together. */
export type FindingGroup = 'elsewhere' | 'values' | 'rows' | 'columns' | 'writing' | 'skipped';

/** The groups in the order they are told, the ones that harm most first. */
const GROUP_KINDS: ReadonlyArray<readonly [FindingGroup, readonly FindingKind[]]> = [
  ['elsewhere', ['elsewhere']],
  ['values', ['zeros', 'values']],
  ['rows', ['added', 'removed', 'moved']],
  ['columns', ['columnAdded', 'columnRemoved', 'columnRenamed', 'columnsMoved', 'notes']],
  ['writing', ['style', 'writing']],
  ['skipped', ['skipped']],
];

/** `findings` by group, without the groups that have none. */
export function groupFindings(findings: readonly Finding[]): Array<[FindingGroup, Finding[]]> {
  return GROUP_KINDS.map(([group, kinds]): [FindingGroup, Finding[]] => [
    group,
    findings.filter(({ kind }) => kinds.includes(kind)),
  ]).filter(([, found]) => found.length > 0);
}

/** A finding with its group, for the line that says that only it is shown. */
export function findingTitle(finding: Finding): string {
  const group = GROUP_KINDS.find(([, kinds]) => kinds.includes(finding.kind))?.[0] ?? 'values';
  return t('compare.findings.only', { group: t(`compare.group.${group}`), name: wordsFor(finding).name });
}

export const number = (n: number): string => n.toLocaleString(getLocale());

/** The heading of a column, or its letter when it has none. */
export function columnTitle(column: Pick<ComparedColumn, 'name' | 'left' | 'right'>): string {
  if (column.name !== '') return column.name;
  return t('compare.columnNoName', { col: columnLabel(Math.max(column.left, column.right)) });
}

/** The columns in one line, the heading of each in quotation marks. */
const columnTitles = (columns: readonly ComparedColumn[]): string => joinList(columns.map(quotedTitle));

const quotedTitle = (column: Pick<ComparedColumn, 'name' | 'left' | 'right'>): string =>
  column.name === '' ? columnTitle(column) : t('list.name', { name: column.name });

/** One finding in words. */
export interface FindingWords {
  /** What it is about: a column, or something of the rows or the files. */
  name: string;
  /** What is so about it where its group does not say it all, or empty. */
  detail: string;
  /** How many cells, rows or columns, or empty where there is one thing only. */
  amount: string;
  /** What often brings it about, for those that do harm; else empty. */
  cause: string;
}

const cells = (n: number): string => t('compare.cells', { n: number(n) });
const rows = (n: number): string => t('compare.rows', { n: number(n) });

/** The ways of writing that are counted by rows, not by cells. */
const OF_ROWS: ReadonlySet<WritingKind> = new Set(['missingCells', 'lineEndings']);

/** How one file is written, in the words of the one thing that differs. */
function writingValue(kind: WritingKind, value: string | number): string {
  if (typeof value === 'number') return OF_ROWS.has(kind) ? rows(value) : cells(value);
  if (kind === 'encoding') return t(`encoding.${value}`);
  if (kind === 'delimiter') return delimiterName(value as DelimiterId);
  if (kind === 'lineEndings') {
    return value === 'mixed' ? t('changeRecord.lineEndingsMixed') : value.toUpperCase();
  }
  return t(value === 'yes' ? 'changeRecord.bomYes' : 'changeRecord.bomNo');
}

function writingWords({ kind, left, right, count, at }: WritingDifference): Omit<FindingWords, 'cause'> {
  const name = t(`compare.writing.${kind}`);
  const amount = count === 0 ? '' : OF_ROWS.has(kind) ? rows(count) : cells(count);
  if (kind === 'bytes') {
    return { name, detail: t('compare.writing.bytesFrom', { n: number((at ?? 0) + 1) }), amount };
  }
  // The same number on both sides says nothing but the amount.
  if (count > 0 && left === right) return { name, detail: '', amount };
  const sides = { left: writingValue(kind, left), right: writingValue(kind, right) };
  return { name, detail: t('compare.fromTo', sides), amount };
}

/** How far the values of a column went, which tells what was done to them. */
function wentTo(offset: number | null | undefined): string {
  if (!offset) return t('compare.find.scattered');
  return t(offset > 0 ? 'compare.find.up' : 'compare.find.down', { n: number(Math.abs(offset)) });
}

export function wordsFor(finding: Finding): FindingWords {
  const { kind, column, count, offset, isUndecided, writing } = finding;
  const name = column ? columnTitle(column) : '';
  const say = (words: Partial<FindingWords>): FindingWords => ({
    ...{ name, detail: '', amount: '', cause: '' },
    ...words,
  });
  const amount = column ? cells(count) : rows(count);
  switch (kind) {
    case 'elsewhere': {
      const cause = t(offset ? 'compare.find.shifted.cause' : 'compare.find.sorted.cause');
      return say({ detail: wentTo(offset), amount, cause });
    }
    case 'zeros':
      return say({ detail: t('compare.find.zeros'), amount, cause: t('compare.find.zeros.cause') });
    case 'values':
      if (!column) return say({ name: t('compare.find.lines'), amount });
      return isUndecided
        ? say({ detail: t('compare.find.undecided'), amount, cause: t('compare.find.undecided.cause') })
        : say({ amount });
    case 'added':
    case 'removed':
    case 'moved':
      return say({ name: t(`compare.find.${kind}`), amount });
    case 'notes':
      return say({ name: t('compare.find.notes'), amount });
    case 'style': {
      if (!column) return say({ name: t('compare.find.lines'), amount });
      const reasons = Array.from(column.reasons.keys(), (reason) => t(`compare.reason.${reason}`));
      return say({ detail: joinList(reasons), amount });
    }
    case 'writing':
      return writing ? say(writingWords(writing)) : say({});
    case 'columnAdded':
      return say({ detail: t('compare.column.added') });
    case 'columnRemoved':
      return say({ detail: t('compare.column.removed') });
    case 'columnRenamed':
      return say({ detail: t('compare.find.columnRenamed', { former: column?.formerName ?? '' }) });
    case 'columnsMoved':
      return say({
        name: t('compare.find.columnsMoved'),
        amount: t('compare.columnCount', { n: number(count) }),
      });
    case 'skipped':
      return say({});
  }
}

/** A finding within a sentence: `"Address" 194 cells (one row up)`. */
function inText(finding: Finding): string {
  const { name, detail, amount } = wordsFor(finding);
  const subject = finding.column ? quotedTitle(finding.column) : name;
  // Without an amount the detail is what there is to say: `Encoding Shift_JIS → UTF-8`.
  const [first, note] = amount === '' && !finding.column ? [detail, ''] : [amount, detail];
  const text = first === '' ? subject : t('compare.text.item', { name: subject, amount: first });
  return note === '' ? text : withNote(text, note);
}

/** The findings of a group that are told in its line; the rest are counted. */
const MAX_IN_LINE = 20;

const line = (group: FindingGroup, items: readonly string[]): string =>
  t('compare.text.line', {
    group: t(`compare.group.${group}`),
    items: joinList(items.slice(0, MAX_IN_LINE), items.length),
  });

/** One line for each group of findings. */
export const findingLines = (findings: readonly Finding[]): string[] =>
  groupFindings(findings).map(([group, found]) => line(group, found.map(inText)));

/** The edits that a save writes, in the lines and words of a comparison. */
export function editLines({ counts, columns }: Pick<ChangeRecordChanges, 'counts' | 'columns'>): string[] {
  const named = ({ heading, col }: ChangeRecordColumn): string =>
    quotedTitle({ name: heading, left: -1, right: col });
  const rowsOf = (kind: 'added' | 'removed', n: number): string[] =>
    n === 0 ? [] : [t('compare.text.item', { name: t(`compare.find.${kind}`), amount: rows(n) })];
  const groups: Array<[FindingGroup, string[]]> = [
    ['values', counts.cells > 0 ? [cells(counts.cells)] : []],
    ['rows', [...rowsOf('added', counts.addedRows), ...rowsOf('removed', counts.deletedRows)]],
    [
      'columns',
      [
        ...columns.added.map((column) => withNote(named(column), t('compare.column.added'))),
        ...columns.deleted.map((column) => withNote(named(column), t('compare.column.removed'))),
      ],
    ],
  ];
  return groups.filter(([, items]) => items.length > 0).map(([group, items]) => line(group, items));
}

/** Sentences after one another. */
export const sentences = ([first = '', ...rest]: readonly string[]): string =>
  rest.reduce((text, next) => t('compare.text.sequence', { text, next }), first);

/** How the rows of two tables were matched, a sentence for each thing to know of it. */
export function matchingTexts({ table, isInOrder }: ComparedTables): string[] {
  const { keys, repeatedKeys, noteRows, hasHeader, right } = table;
  const names = columnTitles(keys);
  const texts = [
    isInOrder
      ? t('compare.matched.order')
      : keys.length === 0
        ? t('compare.matched.content')
        : t('compare.matched.columns', { names }),
  ];
  if (repeatedKeys > 0) texts.push(t('compare.matched.repeated', { names, n: number(repeatedKeys) }));
  if (!hasHeader) texts.push(t('compare.matched.noHeadings'));
  else if (noteRows > 0) texts.push(t('compare.matched.headings', { n: number(right.offset) }));
  return texts;
}

/** How a comparison ended, for the sign beside its words. */
export type VerdictTone = 'same' | 'style' | 'changed' | 'harmful';

export interface Verdict {
  tone: VerdictTone;
  text: string;
  /** What limits it, a sentence for each: what was not read, and what was not compared. */
  limits: string[];
}

const totalOf = (findings: readonly Finding[], ...kinds: FindingKind[]): number =>
  findings.reduce((sum, { kind, count }) => sum + (kinds.includes(kind) ? count : 0), 0);

/** The columns that the findings of `kind` are about. */
const columnsIn = (findings: readonly Finding[], kind: FindingKind): ComparedColumn[] =>
  findings.flatMap((finding) => (finding.kind === kind && finding.column ? [finding.column] : []));

/** Other values, or rows that only one of the files has; null when there are none. */
function changesOutcome({ findings, as }: CompareResult): Pick<Verdict, 'tone' | 'text'> | null {
  const elsewhere = columnsIn(findings, 'elsewhere');
  if (elsewhere.length > 0) {
    return { tone: 'harmful', text: t('compare.verdict.elsewhere', { names: columnTitles(elsewhere) }) };
  }
  const zeros = totalOf(findings, 'zeros');
  if (zeros > 0) return { tone: 'harmful', text: t('compare.verdict.zeros', { n: cells(zeros) }) };
  const inLines = totalOf(findings, 'values', 'added', 'removed');
  if (inLines === 0) return null;
  if (as === 'text') return { tone: 'changed', text: t('compare.verdict.lines', { n: rows(inLines) }) };
  const parts = (['values', 'added', 'removed', 'moved'] as const).flatMap((kind) => {
    const n = totalOf(findings, kind);
    return n === 0 ? [] : [t(`compare.verdict.part.${kind}`, { n: kind === 'values' ? cells(n) : rows(n) })];
  });
  return { tone: 'changed', text: t('compare.verdict.changes', { parts: joinList(parts) }) };
}

/** What is so of all that was compared, where no value changed and both files have every row. */
function sameOutcome({ findings, as }: CompareResult): Pick<Verdict, 'tone' | 'text'> {
  const has = (...kinds: FindingKind[]): boolean => findings.some(({ kind }) => kinds.includes(kind));
  // With a column left out, "all" would say too much.
  const scope = as === 'text' ? 'lines' : has('skipped') ? 'some' : 'all';
  const same = t(`compare.verdict.same.${scope}`);
  const moved = totalOf(findings, 'moved');
  const say = (tone: VerdictTone, ...texts: string[]): Pick<Verdict, 'tone' | 'text'> =>
    moved === 0
      ? { tone, text: sentences(texts) }
      : { tone: 'changed', text: sentences([t('compare.verdict.moved', { n: rows(moved) }), ...texts]) };
  if (has('columnAdded', 'columnRemoved', 'columnRenamed', 'columnsMoved')) {
    return say('changed', same, t('compare.verdict.columns'));
  }
  if (has('notes')) return say('changed', same, t('compare.verdict.notes'));
  const restyled = totalOf(findings, 'style');
  if (restyled > 0) {
    const n = as === 'text' ? rows(restyled) : cells(restyled);
    return say('style', t(`compare.verdict.style.${scope}`, { n }));
  }
  if (has('writing') && moved === 0) return say('style', same, t('compare.verdict.writing'));
  return say('same', same);
}

/**
 * The result in one sentence. It says the files are the same only when every
 * byte is known to be; what was not compared is named with it.
 */
export function verdictOf(result: CompareResult): Verdict {
  if (result.identical) return { tone: 'same', text: t('compare.verdict.identical'), limits: [] };
  const limits = cutTexts(result);
  const skipped = columnsIn(result.findings, 'skipped');
  if (skipped.length > 0) limits.push(t('compare.verdict.skipped', { names: columnTitles(skipped) }));
  if (!result.isWritingCompared) limits.push(t(`compare.verdict.only.${result.as}`));
  return { ...(changesOutcome(result) ?? sameOutcome(result)), limits };
}

/** What was not read of the files: a comparison of a part must not pass for one of the whole. */
function cutTexts(result: CompareResult): string[] {
  if (result.as === 'text') return [];
  return (['left', 'right'] as const).flatMap((side) => {
    const { rows: read, cutFrom } = result[side];
    if (cutFrom === null) return [];
    return [t(`compare.cut.${side}`, { n: number(read.length), total: number(cutFrom) })];
  });
}

/** The whole comparison as plain text for a mail or a chat. It has no value of the files in it. */
export function comparisonText({ left, right }: Comparison, result: CompareResult): string {
  const { text, limits } = verdictOf(result);
  const names = { left: comparedName(left), right: comparedName(right) };
  const lines = [t('compare.text.title', names), sentences([text, ...limits])];
  const found = findingLines(result.findings).map((found) => t('compare.text.bullet', { line: found }));
  if (found.length > 0) lines.push('', ...found);
  if (result.as === 'table') lines.push('', sentences(matchingTexts(result)));
  return lines.join('\n');
}
