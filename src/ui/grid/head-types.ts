// SPDX-License-Identifier: MIT
/**
 * The icon of a column's type in its header while View > Color by Type is on,
 * with a + where the column holds other types too; the tooltip counts them.
 * Columns are looked at when their header is on screen, in slices, and again
 * once the typing pauses; until then a header keeps what it said before.
 */
import { t } from '../../app/i18n';
import type { Tab } from '../../app/state';
import { showsTypeColors } from '../../app/state/view-layers';
import { isWorkbook } from '../../core/editor-document';
import { columnLabel } from '../../core/formula';
import { forEachIndexSliced } from '../../core/scheduler';
import { type ColumnTypes, columnTypeCounter } from '../../core/workbook/column-types';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import { CELL_TYPE_ICONS, cellTypeName } from '../cell/type-icons';
import { el } from '../dom';
import { createIcon } from '../icon';
import { setTooltip } from '../tooltip';
import type { GridCore } from './core';

/** How long the file stays as it is before its columns are looked at again. */
const PAUSE_MS = 400;
/** The narrowest header, at 100% zoom, with room for the icon beside the letter. */
const MIN_WIDTH = 48;

interface Known {
  revision: number;
  types: ColumnTypes | null;
}

/** The tooltip of a column's header. */
export const columnTooltip = (col: number, pinned: boolean): string =>
  pinned
    ? t('grid.stickyColTitle', { letter: columnLabel(col) })
    : t('grid.colTitle', { letter: columnLabel(col), n: col + 1 });

export class HeadTypes {
  private known = new Map<number, Known>();
  private knownFor: Worksheet | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The columns being looked at now, as one text; null between two looks. */
  private looking: string | null = null;

  constructor(private readonly core: GridCore) {}

  /** Bring the headers on screen up to date with the colors of the cells. */
  render(tab: Tab): void {
    const doc = showsTypeColors(tab.doc) && isWorkbook(tab.doc) ? tab.doc : null;
    if (doc?.activeSheet !== this.knownFor) {
      this.known.clear();
      this.knownFor = doc?.activeSheet ?? null;
    }
    const missing: number[] = [];
    for (const head of this.core.headerEl.querySelectorAll<HTMLElement>('[data-colhead]')) {
      const col = Number(head.dataset.colhead);
      const known = this.known.get(col);
      const hasRoom = this.core.metrics.colWidth(tab, col) >= (MIN_WIDTH * tab.zoom) / 100;
      paintHead(head, col, known?.types ?? null, hasRoom);
      if (doc && known?.revision !== doc.revisionCounter) {
        missing.push(col);
      }
    }
    if (doc && missing.length > 0) {
      this.plan(tab, doc, missing);
    }
  }

  /** Look at `cols` soon: at once the first time, after a pause in the changes from then on. */
  private plan(tab: Tab, doc: RsfDocument, cols: readonly number[]): void {
    const wanted = `${doc.revisionCounter}:${cols.join()}`;
    if (this.looking === wanted) {
      return;
    }
    this.looking = wanted;
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    const isNew = cols.some((col) => !this.known.has(col));
    this.timer = setTimeout(() => void this.look(tab, doc, cols, wanted), isNew ? 0 : PAUSE_MS);
  }

  private async look(tab: Tab, doc: RsfDocument, cols: readonly number[], wanted: string): Promise<void> {
    const { revisionCounter: revision, activeSheet: sheet } = doc;
    const isPast = (): boolean =>
      this.looking !== wanted ||
      doc.revisionCounter !== revision ||
      this.knownFor !== sheet ||
      doc.activeSheet !== sheet;
    for (const col of cols) {
      const counter = columnTypeCounter(doc, col);
      if (isPast() || !(await forEachIndexSliced(sheet.rowCount, counter.look, { shouldStop: isPast }))) {
        break;
      }
      this.known.set(col, { revision, types: counter.result() });
    }
    if (this.looking === wanted) {
      this.looking = null;
    }
    if (typeof document !== 'undefined' && this.core.state.activeTab === tab && tab.doc === doc) {
      this.render(tab);
    }
  }
}

/** What a header shows now, so that drawing it again for the same does nothing. */
const painted = new WeakMap<HTMLElement, { types: ColumnTypes; hasRoom: boolean }>();

function paintHead(head: HTMLElement, col: number, types: ColumnTypes | null, hasRoom: boolean): void {
  const last = painted.get(head);
  if ((last?.types ?? null) === types && (!last || last.hasRoom === hasRoom)) {
    return;
  }
  head.querySelector('.head-type')?.remove();
  const about = columnTooltip(col, head.classList.contains('pinned'));
  if (!types) {
    painted.delete(head);
    setTooltip(head, about);
    return;
  }
  painted.set(head, { types, hasRoom });
  const counts = types.counts.map(({ type, count }) =>
    t('grid.colTypes.count', { type: cellTypeName(type), n: count.toLocaleString('en-US') }),
  );
  const key = types.hasHeading ? 'grid.colTypes.belowHeading' : 'grid.colTypes';
  setTooltip(head, `${about}\n${t(key, { types: counts.join(t('grid.colTypes.separator')) })}`);
  // The filter button has the same place, and tells more.
  if (hasRoom && !head.querySelector('.filter-indicator')) {
    const [{ type: main }] = types.counts;
    const icon = createIcon(CELL_TYPE_ICONS[main], 'cell-type-icon', 12);
    const mark = types.counts.length > 1 ? [el('span', { text: '+' })] : [];
    head.append(
      el('span', { className: 'head-type', attrs: { 'data-celltype': main, 'aria-hidden': 'true' } }, [
        icon,
        ...mark,
      ]),
    );
  }
}
