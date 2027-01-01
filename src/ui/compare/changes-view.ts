// SPDX-License-Identifier: MIT
/**
 * The changes of two tables without the rest: a list with a line for each
 * changed value, or at a phone's width a card for each changed row.
 */
import { columnTitle } from '../../app/commands/compare/wording';
import { t } from '../../app/i18n';
import type { ComparedColumn, Step, TableComparison } from '../../core/compare/tables';
import { disclosure } from '../components/disclosure';
import { emptyState } from '../components/empty-state';
import { el } from '../dom';
import { scrollRegion, type BodyContext, type CompareBody } from './body';
import { cellNodes, stepSign } from './cells';
import { ChunkedList } from './chunked-list';
import type { ChangedCell } from './session';
import { changeOf, kindName, placeOf, rowName, shownValue } from './words';

/** How many columns the card of an added or removed row shows before the rest is folded. */
const OPEN_COLUMNS = 12;

const cell = (className: string, children: Array<Node | string>): HTMLElement =>
  el('div', { className: `compare-item ${className}`, attrs: { role: 'cell' } }, children);

abstract class ChangesView implements CompareBody {
  readonly element: HTMLElement;
  protected readonly changes: number[];
  private readonly list: ChunkedList;

  constructor(
    protected readonly context: BodyContext,
    protected readonly table: TableComparison,
    className: string,
    guess: number,
    head?: HTMLElement,
  ) {
    this.changes = context.session.changedSteps();
    this.element = scrollRegion(className, t('compare.changes'));
    if (head) this.element.append(head);
    if (this.changes.length === 0) this.element.append(emptyState(t('compare.noneShown')));
    this.list = new ChunkedList(this.element, this.changes.length, (i) => this.item(i), guess);
  }

  protected abstract item(index: number): Node[];

  /** The two values of a changed cell, each with its difference marked. */
  protected values(step: Step, { column, difference }: ChangedCell): { left: Node[]; right: Node[] } {
    const { session, preferences } = this.context;
    const [left, right] = session.values(this.table, step, column);
    const { level } = preferences;
    const nodes = (side: 'left' | 'right'): Node[] =>
      (side === 'left' ? left : right) === ''
        ? [el('span', { className: 'compare-quiet', text: t('compare.empty') })]
        : cellNodes(left, right, side, difference !== 'style', level);
    const change = changeOf(left, right);
    return {
      left: nodes('left'),
      right: [
        ...nodes('right'),
        ...(change ? [el('span', { className: 'compare-delta', text: change })] : []),
      ],
    };
  }

  get scroll(): { top: number; left: number } {
    return { top: this.element.scrollTop, left: this.element.scrollLeft };
  }

  set scroll({ top, left }: { top: number; left: number }) {
    this.element.scrollTop = top;
    this.element.scrollLeft = left;
    this.list.paint();
  }

  resize(): void {
    this.list.resize();
  }

  goTo(at: number): void {
    this.element.querySelector('.compare-change.at')?.classList.remove('at');
    this.list.reveal(this.changes.indexOf(at));
    for (const node of this.element.querySelectorAll(`[data-at="${at}"]`)) node.classList.add('at');
  }
}

/** A line for each changed value: what changed, in which row and column, before and after. */
export class ListView extends ChangesView {
  constructor(context: BodyContext, table: TableComparison) {
    const names = context.session.nameColumns(table).map(columnTitle).join(' ');
    const titles = [t('compare.list.kind'), t('compare.list.row'), names, t('compare.list.column')];
    const head = el(
      'div',
      { className: 'compare-line head', attrs: { role: 'row' } },
      [...titles, t('compare.left'), t('compare.right')].map((text) =>
        el('div', { className: 'compare-item', text, attrs: { role: 'columnheader' } }),
      ),
    );
    super(context, table, 'compare-list', 30, head);
    this.element.addEventListener('click', (event) => {
      const line = (event.target as Element).closest<HTMLElement>('.compare-change');
      if (line) context.onOpen(Number(line.dataset.at));
    });
  }

  protected item(index: number): Node[] {
    const { session } = this.context;
    const { table } = this;
    const at = this.changes[index];
    const step = session.steps[at];
    const line = (column: string, left: Array<Node | string>, right: Array<Node | string>): HTMLElement =>
      el(
        'div',
        {
          className: `compare-line compare-change ${step.kind}${at === session.at ? ' at' : ''}`,
          attrs: { role: 'row', 'data-at': String(at), 'data-index': String(index) },
        },
        [
          cell('kind', [stepSign(session, step), kindName(step.kind)]),
          cell('place', [placeOf(session, step)]),
          cell('name', [rowName(session, table, step).join(' ')]),
          cell('column', [column]),
          cell('left', left),
          cell('right', right),
        ],
      );
    if (step.left < 0 || step.right < 0) {
      const side = step.right < 0 ? 'left' : 'right';
      const names = session.nameColumns(table);
      const values = table.columns
        .filter((column) => !names.includes(column))
        .map((column) => table.value(step, column, side))
        .filter((value) => value !== '')
        .join(', ');
      return [
        line(t('compare.list.wholeRow'), side === 'left' ? [values] : [], side === 'left' ? [] : [values]),
      ];
    }
    // Each line is one value, so of a finding only its own.
    const cells = session.changedCells(table, step).filter(({ column }) => session.isInFocus(step, column));
    if (cells.length === 0) {
      const place = (side: 'left' | 'right'): string =>
        t('compare.row.right', { n: (session.fileRow(step, side) ?? 0) + 1 });
      return [line(t('compare.list.place'), [place('left')], [place('right')])];
    }
    return cells.map((changed) => {
      const { left, right } = this.values(step, changed);
      return line(columnTitle(changed.column), left, right);
    });
  }
}

/** A card for each changed row, with only its changed columns: before above after, so nothing is cut off. */
export class CardsView extends ChangesView {
  constructor(context: BodyContext, table: TableComparison) {
    super(context, table, 'compare-cards', 130);
    this.element.addEventListener('click', (event) => {
      const target = event.target as Element;
      const card = target.closest<HTMLElement>('.compare-change');
      if (card && !target.closest('details')) context.onPick(Number(card.dataset.at));
    });
  }

  protected item(index: number): Node[] {
    const { session } = this.context;
    const { table } = this;
    const at = this.changes[index];
    const step = session.steps[at];
    const [first = '', ...others] = rowName(session, table, step);
    const card = el(
      'article',
      {
        className: `compare-card compare-change ${step.kind}${at === session.at ? ' at' : ''}`,
        attrs: { 'data-at': String(at), 'data-index': String(index) },
      },
      [
        el('h3', { className: 'compare-card-title' }, [
          stepSign(session, step),
          el('span', { className: 'compare-card-name', text: first }),
          el('span', { className: 'compare-card-more', text: others.join(' ') }),
          el('span', { className: 'compare-quiet', text: placeOf(session, step) }),
        ]),
      ],
    );
    if (step.moved && !session.hidden.has('moved')) {
      const place = (side: 'left' | 'right'): number => (session.fileRow(step, side) ?? 0) + 1;
      const text = t('compare.card.moved', { left: place('left'), right: place('right') });
      card.append(el('p', { className: 'compare-card-note', text }));
    }
    const changed = session.changedCells(table, step);
    for (const one of changed) card.append(this.changedValue(step, one));
    card.append(...this.otherValues(step, changed));
    return [card];
  }

  private changedValue(step: Step, changed: ChangedCell): HTMLElement {
    const { left, right } = this.values(step, changed);
    const title = columnTitle(changed.column);
    const name = changed.difference === 'style' ? t('compare.card.style', { column: title }) : title;
    return el('div', { className: 'compare-field' }, [
      el('div', { className: 'compare-field-name', text: name }),
      el('div', { className: 'compare-value left' }, left),
      el('div', { className: 'compare-value right' }, right),
    ]);
  }

  /** The columns that did not change: folded, but open for a row only one file has. */
  private otherValues(step: Step, changed: readonly ChangedCell[]): Node[] {
    const { session } = this.context;
    const side = step.right < 0 ? 'left' : 'right';
    const told = [...session.nameColumns(this.table), ...changed.map(({ column }) => column)];
    const rest = this.table.columns.filter(
      (column) => !told.includes(column) && this.table.value(step, column, side) !== '',
    );
    if (rest.length === 0) return [];
    const values = (columns: readonly ComparedColumn[]): HTMLElement =>
      el(
        'dl',
        { className: 'compare-values' },
        columns.flatMap((column) => [
          el('dt', { text: columnTitle(column) }),
          el('dd', { text: shownValue(this.table.value(step, column, side)) }),
        ]),
      );
    const oneSided = step.kind === 'added' || step.kind === 'removed';
    // Folding a single column away would save nothing.
    const open = !oneSided ? 0 : rest.length > OPEN_COLUMNS + 1 ? OPEN_COLUMNS : rest.length;
    const folded = rest.slice(open);
    return [
      ...(open > 0 ? [values(rest.slice(0, open))] : []),
      ...(folded.length > 0
        ? [disclosure(t('compare.card.others', { n: folded.length }), { children: [values(folded)] }).element]
        : []),
    ];
  }
}
