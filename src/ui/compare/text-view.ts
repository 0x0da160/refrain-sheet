// SPDX-License-Identifier: MIT
/** Two texts side by side, in one text, or one over the other. Long lines wrap, so rows differ in height. */
import { t } from '../../app/i18n';
import type { CompareLayout } from '../../app/prefs/compare';
import type { CompareSide } from '../../app/state/comparisons';
import type { LineComparison } from '../../core/compare/lines';
import { withInvisibleShown } from '../../core/compare/loose';
import type { Step } from '../../core/compare/tables';
import { el } from '../dom';
import { foldButton, rowNumber, scrollRegion, type BodyContext, type CompareBody } from './body';
import { kindSign, lineNodes, stepSign } from './cells';
import { ChunkedList } from './chunked-list';
import type { ShownRow } from './session';

/** More of one line than this is not drawn: a file can be one line of many megabytes. */
const MAX_LINE_TEXT = 20_000;

export class TextView implements CompareBody {
  readonly element: HTMLElement;
  private readonly rows: readonly ShownRow[];
  private readonly list: ChunkedList;

  constructor(
    private readonly context: BodyContext,
    private readonly text: LineComparison,
    private readonly cells: boolean,
    private readonly layout: Exclude<CompareLayout, 'list'>,
  ) {
    this.rows = context.session.rows(context.preferences.range);
    this.element = scrollRegion(`compare-text ${layout}`, t('compare.result'));
    const digits = Math.max(3, String(Math.max(text.left.length, text.right.length)).length);
    this.element.style.setProperty('--number-width', `${digits * 0.6 + 1}em`);
    this.list = new ChunkedList(this.element, this.rows.length, (i) => this.item(i), 24);
    this.element.addEventListener('click', (event) => {
      const row = (event.target as Element).closest<HTMLElement>('.compare-row');
      // Text that is being selected is not a press on the row.
      if (row?.dataset.at && getSelection()?.isCollapsed !== false) context.onPick(Number(row.dataset.at));
    });
  }

  private line(step: Step, side: CompareSide): HTMLElement {
    if (step[side] < 0) {
      const box = el('div', { className: 'compare-text-line void' });
      if (this.layout === 'flip') {
        box.append(el('span', { className: 'compare-void-note', text: t(`compare.rowMissing.${side}`) }));
      }
      return box;
    }
    const cut = (text: string): string => text.slice(0, MAX_LINE_TEXT);
    const value = cut(this.text[side][step[side]]);
    const paired = step.left >= 0 && step.right >= 0;
    const marks = paired && step.kind !== 'same' && this.context.preferences.level === 'text';
    const left = marks ? cut(this.text.left[step.left]) : '';
    const right = marks ? cut(this.text.right[step.right]) : '';
    return el(
      'div',
      { className: `compare-text-line ${side}` },
      marks ? lineNodes(left, right, side, this.cells) : [withInvisibleShown(value)],
    );
  }

  private item(index: number): Node[] {
    const { session } = this.context;
    const shown = this.rows[index];
    if (typeof shown !== 'number') {
      return [el('div', { className: 'compare-row folded' }, [foldButton(this.context, shown)])];
    }
    const step = session.steps[shown];
    const kind = session.shownKind(step);
    const number = (side: CompareSide): HTMLElement => rowNumber(step[side] < 0 ? null : step[side]);
    const row = (name: string, children: HTMLElement[]): HTMLElement => {
      const attrs: Record<string, string> = { 'data-index': String(index) };
      if (kind !== 'same') attrs['data-at'] = String(shown);
      const at = shown === session.at ? ' at' : '';
      return el('div', { className: `compare-row ${name}${at}`, attrs }, children);
    };
    const sign = (): HTMLElement => stepSign(session, step);
    switch (this.layout) {
      case 'side':
        return [
          row(kind, [
            number('left'),
            this.line(step, 'left'),
            sign(),
            number('right'),
            this.line(step, 'right'),
          ]),
        ];
      case 'flip':
        return [row(kind, [number(session.front), sign(), this.line(step, session.front)])];
      case 'one':
        if (kind === 'changed' || kind === 'style') {
          // The earlier line above the later one, as one row that was removed and one that was added.
          return [
            row('removed', [number('left'), rowNumber(null), kindSign('removed'), this.line(step, 'left')]),
            row('added', [rowNumber(null), number('right'), kindSign('added'), this.line(step, 'right')]),
          ];
        }
        return [
          row(kind, [
            number('left'),
            number('right'),
            sign(),
            this.line(step, step.right < 0 ? 'left' : 'right'),
          ]),
        ];
    }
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
    for (const node of this.element.querySelectorAll('.compare-row.at')) node.classList.remove('at');
    this.list.reveal(this.rows.indexOf(at));
    for (const node of this.element.querySelectorAll(`[data-at="${at}"]`)) node.classList.add('at');
  }
}
