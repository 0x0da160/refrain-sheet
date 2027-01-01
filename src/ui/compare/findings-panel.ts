// SPDX-License-Identifier: MIT
/**
 * What a comparison found, beside the comparison itself: the result in a
 * sentence, how the rows were matched, and everything that differs as a list.
 * A press on one of them shows its rows alone. What the result is handed on
 * with (the change record, the text, the CSV) stands at the end. In a narrow
 * window the panel is above the comparison, folded under the result.
 */
import {
  ChevronDown,
  CircleCheck,
  ClipboardCopy,
  Download,
  Eye,
  EyeOff,
  FileCheck,
  FileDiff,
  Info,
  TriangleAlert,
  type IconNode,
} from 'lucide';
import {
  groupFindings,
  matchingTexts,
  number,
  sentences,
  verdictOf,
  wordsFor,
  type FindingGroup,
  type VerdictTone,
} from '../../app/commands/compare/wording';
import { t } from '../../app/i18n';
import { displayShortcut, isMacPlatform } from '../../app/shortcuts';
import { comparedName } from '../../app/state/comparisons';
import type { ComparedColumn } from '../../core/compare/columns';
import type { Finding, FindingKind } from '../../core/compare/findings';
import type { StepKind } from '../../core/compare/tables';
import { barButton, iconButton, linkButton, textButton } from '../components/button';
import { findingRow } from '../components/finding-row';
import { el } from '../dom';
import { createIcon } from '../icon';
import { kindSign } from './cells';
import type { CompareSession } from './session';
import { kindName } from './words';

export interface FindingsActions {
  /** Show the rows of one finding alone, or with null all changes again. */
  focusOn(finding: Finding | null): void;
  /** Bring a column into view that no changed row leads to. */
  showColumn(column: ComparedColumn): void;
  toggleKind(kind: StepKind): void;
  setCompared(column: ComparedColumn, compared: boolean): void;
  compareAll(): void;
  setMatching(changes: Partial<Pick<CompareSession, 'match' | 'header'>>): void;
  openSettings(): void;
  swap(): void;
  toggleFindings(): void;
  makeRecord(): void;
  copyAsText(): void;
  exportCsv(): void;
}

const TONES: Record<VerdictTone, IconNode> = {
  same: CircleCheck,
  style: Info,
  changed: FileDiff,
  harmful: TriangleAlert,
};

/** The sign that the rows of a finding have in the comparison. */
const SIGNS: Partial<Record<FindingKind, StepKind>> = {
  elsewhere: 'changed',
  zeros: 'changed',
  values: 'changed',
  added: 'added',
  removed: 'removed',
  moved: 'moved',
  notes: 'changed',
  columnAdded: 'added',
  columnRemoved: 'removed',
  columnRenamed: 'changed',
  columnsMoved: 'moved',
  style: 'style',
  writing: 'style',
};

const LIST_ID = 'compare-findings-list';

const note = (text: string): HTMLElement => el('p', { text });

/** The result, with the button that opens the list where that is folded. */
function verdictBox(session: CompareSession, isOpen: boolean, actions: FindingsActions): HTMLElement {
  const { tone, text, limits } = verdictOf(session.result!);
  const toggle = barButton({
    label: t('compare.findings.more'),
    icon: ChevronDown,
    className: 'compare-findings-toggle',
    attrs: { id: 'compare-findings-toggle', 'aria-expanded': String(isOpen), 'aria-controls': LIST_ID },
    onClick: () => actions.toggleFindings(),
  });
  return el('div', { className: `compare-verdict ${tone}` }, [
    createIcon(TONES[tone], 'compare-verdict-icon', 20),
    el('div', { className: 'compare-verdict-words' }, [
      el('h2', { text }),
      ...limits.map(note),
      ...(session.result!.findings.length > 0 || session.as === 'table' ? [toggle] : []),
    ]),
  ]);
}

/**
 * What the app decided by itself, which everything in the list rests on: how
 * the rows were matched, and which file is the earlier one. Each with the way
 * to change it.
 */
function decisionsBox(session: CompareSession, actions: FindingsActions): HTMLElement[] {
  const { result, comparison } = session;
  const link = (id: string, key: string, onClick: () => void): HTMLElement =>
    linkButton({ label: t(key), attrs: { id }, onClick });
  const parts: HTMLElement[] = [];
  if (result?.as === 'table' && !result.identical) {
    parts.push(note(sentences(matchingTexts(result))));
    if (!result.table.hasHeader && session.header === 'auto') {
      parts.push(
        link('compare-use-headings', 'compare.useHeadings', () => actions.setMatching({ header: 'yes' })),
      );
    }
    parts.push(link('compare-match-settings', 'compare.matchSettings', () => actions.openSettings()));
  }
  if (comparison.orderedBy && !result?.identical) {
    const reason = t(`compare.order.${comparison.orderedBy}`);
    parts.push(
      note(t('compare.orderedBy', { reason, name: comparedName(comparison.left) })),
      link('compare-swap-order', 'compare.swap', () => actions.swap()),
    );
  }
  return parts.length > 0 ? [el('div', { className: 'compare-decisions' }, parts)] : [];
}

/** The button that shows or hides a kind there may be very much of. */
function eyeButton(session: CompareSession, kind: 'style' | 'moved', actions: FindingsActions): HTMLElement {
  const isShown = !session.hidden.has(kind);
  return iconButton({
    label: t(isShown ? 'compare.hideKind' : 'compare.showKind', { kind: kindName(kind) }),
    icon: isShown ? Eye : EyeOff,
    small: true,
    attrs: { id: `compare-kind-${kind}`, 'aria-pressed': String(isShown) },
    onClick: () => actions.toggleKind(kind),
  });
}

/** What is under a pressed finding: what brings it about, and what to do about it. */
function moreOf(session: CompareSession, finding: Finding, cause: string, actions: FindingsActions): Node[] {
  const { column, writing } = finding;
  const more: Node[] = cause === '' ? [] : [note(cause)];
  if (writing && writing.count > writing.places.length) {
    more.push(note(t('compare.findings.first', { n: number(writing.places.length) })));
  }
  if (session.changeStops().length > 1) {
    const key = displayShortcut('Alt+↓', isMacPlatform());
    more.push(el('p', { className: 'compare-step-key', text: t('compare.findings.step', { key }) }));
  }
  const isKey =
    session.result?.as === 'table' && column !== null && session.result.table.keys.includes(column);
  if (column && !isKey) {
    more.push(
      linkButton({
        label: t('compare.skipColumn'),
        attrs: { id: 'compare-skip-column' },
        onClick: () => actions.setCompared(column, false),
      }),
    );
  }
  return more;
}

function rowOf(session: CompareSession, finding: Finding, actions: FindingsActions): HTMLLIElement {
  const { kind, id, column, at } = finding;
  const { name, detail, amount, cause } = wordsFor(finding);
  const isPressed = session.focus === finding;
  const sign = SIGNS[kind];
  return findingRow({
    ...{ name, detail, amount, isPressed },
    id: `compare-finding ${id}`,
    sign: sign ? kindSign(sign) : null,
    onPress:
      at >= 0
        ? () => actions.focusOn(isPressed ? null : finding)
        : column
          ? () => actions.showColumn(column)
          : null,
    tool: kind === 'moved' ? eyeButton(session, 'moved', actions) : null,
    more: isPressed ? moreOf(session, finding, cause, actions) : [],
  });
}

function groupBox(
  session: CompareSession,
  group: FindingGroup,
  findings: readonly Finding[],
  actions: FindingsActions,
): HTMLElement {
  const title = t(`compare.group.${group}`);
  const tool =
    group === 'skipped'
      ? linkButton({
          label: t('compare.compareAll'),
          attrs: { id: 'compare-all-columns' },
          onClick: () => actions.compareAll(),
        })
      : findings.some(({ kind }) => kind === 'style')
        ? eyeButton(session, 'style', actions)
        : null;
  return el('section', { className: `compare-group ${group}`, attrs: { 'aria-label': title } }, [
    el('div', { className: 'compare-group-head' }, [el('h3', { text: title }), ...(tool ? [tool] : [])]),
    el(
      'ul',
      { className: 'result-list' },
      findings.map((finding) => rowOf(session, finding, actions)),
    ),
  ]);
}

/** What to take the result along with. */
function handOver(session: CompareSession, actions: FindingsActions): HTMLElement {
  const button = (id: string, key: string, icon: IconNode, onClick: () => void): HTMLElement =>
    barButton({ label: t(key), icon, attrs: { id }, onClick });
  return el('div', { className: 'compare-hand-over' }, [
    ...(session.as === 'table'
      ? [
          textButton({
            label: t('compare.makeRecord'),
            icon: FileCheck,
            primary: true,
            attrs: { id: 'compare-make-record' },
            onClick: () => actions.makeRecord(),
          }),
        ]
      : []),
    button('compare-copy-text', 'compare.copyText', ClipboardCopy, () => actions.copyAsText()),
    ...(session.changes > 0
      ? [button('compare-export', 'compare.export', Download, () => actions.exportCsv())]
      : []),
  ]);
}

/** The panel, or null before the first result. `isOpen` is whether its list shows in a narrow window. */
export function findingsPanel(
  session: CompareSession,
  isOpen: boolean,
  actions: FindingsActions,
): HTMLElement | null {
  const { result } = session;
  if (!result) return null;
  const list = el('div', { className: 'compare-findings-list', attrs: { id: LIST_ID } }, [
    ...decisionsBox(session, actions),
    ...groupFindings(result.findings).map(([group, found]) => groupBox(session, group, found, actions)),
  ]);
  return el(
    'aside',
    {
      className: `compare-findings${isOpen ? ' open' : ''}`,
      attrs: { 'aria-label': t('compare.findings') },
    },
    [verdictBox(session, isOpen, actions), list, handOver(session, actions)],
  );
}
