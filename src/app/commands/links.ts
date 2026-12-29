// SPDX-License-Identifier: MIT
/**
 * Links of cells and objects: giving the active cell one, following it, and
 * taking the links of the selected cells off. While objects are picked, all of
 * it is for them instead. What a link leads to is read by
 * `src/core/link-target.ts`; what copying, moving and emptying cells does to
 * links is in `src/app/state/links.ts`.
 *
 * Nothing is opened but by a person who asked for it, and then only an
 * address on the web or for mail, or a place in this file.
 */
import type { CellRange } from '../../core/clipboard';
import { cellLabel, columnLabel } from '../../core/formula';
import { isWorkbook } from '../../core/editor-document';
import {
  linkPlace,
  type LinkPlace,
  openableAddress,
  shownTarget,
  typedAddress,
} from '../../core/link-target';
import type { Operation } from '../../core/workbook/history';
import type { RsfDocument } from '../../core/rsf/document';
import { type LinkGoal, sameGoal, withLinks } from '../../core/workbook/sheet/links';
import { t } from '../i18n';
import type { AppState, Tab } from '../state';
import { goalAt, linkAt, linkOps, linksOf, linksOutside } from '../state/links';
import { mergesOf, shownCell } from '../state/merged-cells';
import type { NotifyPort, RangeDialogsPort } from '../ports/ui-port';
import type { ConvertReason } from '../commands';
import type { LinkDialogInput, LinkDialogResult } from '../ports/link-port';
import type { SheetObject } from '../../core/workbook/sheet/objects';
import type { ObjectCommands } from './objects';
import type { GridActionsPort } from '../ports/grid-actions-port';

/** Follow `address` in a tab of its own, which learns nothing of this one. */
function openAddress(dom: Document, address: string): void {
  const link = dom.createElement('a');
  link.href = address;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.click();
}

export class LinkCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly dom: Document,
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
    private readonly grid: () => GridActionsPort | null,
    private readonly objects: ObjectCommands,
  ) {}

  /** Whether a link can be set: for a cell, or for the one object that is picked. */
  canEdit(tab: Tab): boolean {
    return tab.selection !== null && this.state.objectSelection.selected(tab).length <= 1;
  }

  /** Where the active cell leads, by a link of its own or by its formula, or null. */
  activeGoal(tab: Tab): LinkGoal | null {
    const picked = this.objects.selected(tab);
    if (picked.length > 0) {
      return (picked.length === 1 && picked[0].link) || null;
    }
    return tab.selection && goalAt(tab, tab.selection.row, tab.selection.col);
  }

  /** Ask where the link of the active cell or the picked object leads, and set, change or remove it. */
  async edit(tab: Tab): Promise<boolean> {
    const [object] = this.objects.selected(tab);
    if (object && isWorkbook(tab.doc)) {
      return this.editOf(tab, tab.doc, object);
    }
    if (!tab.selection) {
      return false;
    }
    const doc = await this.ensureRsf(tab, 'link');
    if (!doc) {
      return false;
    }
    const at = shownCell(tab, tab.selection);
    const sheet = doc.activeSheet;
    const link = linkAt(tab, at.row, at.col);
    const result = await this.choose(doc, {
      owner: cellLabel(at.row, at.col),
      link,
      suggested: link ? '' : (typedAddress(doc.getDisplayValue(at.row, at.col)) ?? ''),
    });
    if (!result || tab.doc !== doc || doc.activeSheet !== sheet) {
      return false; // closed, or the cell is no longer the one it was opened for
    }
    return result.action === 'remove'
      ? this.removeAt(tab, doc, { top: at.row, left: at.col, bottom: at.row, right: at.col })
      : this.set(tab, doc, at, result.goal);
  }

  private choose(
    { sheets, activeSheet }: RsfDocument,
    asked: Pick<LinkDialogInput, 'owner' | 'link' | 'suggested'>,
  ): Promise<LinkDialogResult | null> {
    return this.ui.chooseLink({
      ...asked,
      sheets: sheets
        .filter(({ kind }) => kind === 'grid')
        .map(({ name, rowCount: rows, columnCount: cols }) => ({ name, rows, cols })),
      sheet: activeSheet.name,
    });
  }

  /** The same for the object `own`. */
  private async editOf(tab: Tab, doc: RsfDocument, own: SheetObject): Promise<boolean> {
    const sheet = doc.activeSheet;
    const asked = { owner: own.name, link: own.link ?? null, suggested: '' };
    const result = await this.choose(doc, asked);
    const now = sheet.objects.find(({ id }) => id === own.id);
    if (!result || !now || tab.doc !== doc || doc.activeSheet !== sheet) {
      return false;
    }
    return result.action === 'remove'
      ? this.removeOf(tab, [now])
      : this.objects.update(tab, [{ ...now, link: result.goal }], 'history.setLink');
  }

  private removeOf(tab: Tab, objects: readonly SheetObject[]): boolean {
    const without = objects.map((own) => {
      const next = { ...own };
      delete next.link;
      return next;
    });
    return this.objects.update(tab, without, 'history.removeLink');
  }

  /** Give the cell shown at `at` the link `goal`; one without text shows where it leads. */
  private set(tab: Tab, doc: RsfDocument, at: { row: number; col: number }, goal: LinkGoal): boolean {
    const { row, col } = at;
    const sheetId = doc.activeSheetId;
    const now = linkAt(tab, row, col);
    if (now && sameGoal(now, goal)) {
      return false;
    }
    const block = mergesOf(tab).at(row, col) ?? { top: row, left: col, bottom: row, right: col };
    const { top, left, bottom, right } = block;
    const before = doc.getValue(row, col);
    const text = shownTarget(goal.target);
    const ops: Operation[] =
      before === '' ? [{ type: 'cells', changes: [{ row, col, before, after: text }], sheetId }] : [];
    const after = withLinks(doc.activeSheet.links, [{ top, left, bottom, right, ...goal }]);
    return this.state.pushEntry(tab, {
      label: 'history.setLink',
      sheetId,
      ops: [...ops, ...linkOps(doc.activeSheet, after)],
    });
  }

  /** Whether any selected cell, or picked object, has a link. */
  hasSelected(tab: Tab): boolean {
    const picked = this.objects.selected(tab);
    if (picked.length > 0) {
      return picked.some(({ link }) => link);
    }
    const range = this.state.selectedRange(tab);
    return range !== null && linksOf(tab).touching(range).length > 0;
  }

  /** Take the links of the selected cells or picked objects off; these stay. */
  remove(tab: Tab): boolean {
    const picked = this.objects.selected(tab);
    if (picked.length > 0) {
      return this.removeOf(tab, picked);
    }
    const range = this.state.selectedRange(tab);
    return range !== null && isWorkbook(tab.doc) && this.removeAt(tab, tab.doc, range);
  }

  private removeAt(tab: Tab, doc: RsfDocument, range: CellRange): boolean {
    const after = linksOutside(doc.activeSheet.links, range, this.state.hiddenRows(tab));
    return this.state.pushEntry(tab, {
      label: 'history.removeLink',
      sheetId: doc.activeSheetId,
      ops: linkOps(doc.activeSheet, after),
    });
  }

  /** Follow the link of the active cell or the picked object. */
  open(tab: Tab): boolean {
    const link = this.activeGoal(tab);
    if (!link || !isWorkbook(tab.doc)) {
      return false;
    }
    const place = linkPlace(link.target);
    if (place) {
      return this.goTo(tab, tab.doc, place);
    }
    const address = openableAddress(link.target);
    if (address === null) {
      this.ui.notify(t('notify.linkNotOpened', { target: link.target }), 'warn');
      return false;
    }
    openAddress(this.dom, address);
    return true;
  }

  /** Select the cells of `place`, on the worksheet it names. */
  goTo(tab: Tab, doc: RsfDocument, { sheet: name, range }: LinkPlace): boolean {
    const sheet = name === null ? doc.activeSheet : doc.sheetByName(name);
    if (!sheet) {
      this.ui.notify(t('notify.linkSheetGone', { name: name ?? '' }), 'warn');
      return false;
    }
    if (sheet.kind === 'grid' && (range.top >= sheet.rowCount || range.left >= sheet.columnCount)) {
      const [rows, cols] = [sheet.rowCount, columnLabel(sheet.columnCount - 1)];
      this.ui.notify(t('notify.linkOutside', { name: sheet.name, cols, rows }), 'warn');
      return false;
    }
    // The cells it leads to are what is picked now, and no longer the object that led there.
    this.state.objectSelection.select(tab, []);
    this.state.setActiveSheet(tab, sheet.id);
    if (sheet.kind !== 'grid') {
      return true;
    }
    const { top: row, left: col } = range;
    this.grid()?.goToCell(row, col);
    const end = {
      row: Math.min(range.bottom, sheet.rowCount - 1),
      col: Math.min(range.right, sheet.columnCount - 1),
    };
    if (end.row > row || end.col > col) {
      this.state.setSelection(tab, { row, col }, end);
    }
    return true;
  }
}
