// SPDX-License-Identifier: MIT
import { joinList } from '../list-text';
import type { NotifyPort, RangeDialogsPort } from '../ports/ui-port';
import { validateConditionalFormat } from '../../core/workbook/conditional/check';
import {
  type CellConditionalFormat,
  isStyled,
  MAX_CONDITIONAL_FORMAT_RULES,
} from '../../core/workbook/conditional/rule';
import { areasOf, isOnRange } from '../../core/workbook/rules/area';
import { isEmptyStyle } from '../../core/workbook/conditional/style';
import { cellLabel } from '../../core/formula';
import type { CellRange } from '../../core/clipboard';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import type { AppState, Tab } from '../state';
import { t } from '../i18n';
import type { ConditionalFormatDialogInput, ConditionalFormatDialogResult, ConvertReason } from '../commands';
import { applyWhileOpen } from './shared';

/**
 * Conditional-formatting commands for RSF spreadsheet documents: the dialog
 * flow for applying, changing and clearing rules. This is the
 * `Commands`-layer dispatch code, distinct from (and a consumer of) the pure
 * logic in `src/core/workbook/conditional/`.
 *
 * Like data validation, a worksheet's rules are saved with the file (see
 * `Worksheet.conditionalFormats`): applying or clearing one is one undoable
 * `HistoryEntry` and marks the document dirty.
 */
export class ConditionalFormatCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
  ) {}

  /**
   * Format > Conditional Formatting…: open the dialog for the selected range
   * and apply each result as one undoable change.
   *
   * RSF-only: on a plain CSV document the explicit-conversion dialog explains
   * that conditional formatting requires converting to RSF and offers to do
   * so right there (`ensureRsf`, same pattern as paste/fill); declining
   * leaves the document unchanged. The range is the current selection (1x1
   * when nothing is dragged out); when a rule already covers that exact
   * range, the dialog preloads it for editing. The panel also lists every
   * rule on the sheet, live, to change, reorder and remove.
   */
  async conditionalFormatDialog(tab: Tab): Promise<boolean> {
    if (!tab.selection) {
      return false;
    }
    const doc = await this.ensureRsf(tab, 'conditionalFormat');
    if (!doc) {
      return false;
    }
    const range = this.state.selectedRange(tab);
    if (!range) {
      return false;
    }
    const existing = this.state.conditionalFormatForRange(tab, range);
    const sheet = doc.activeSheet;
    /** Only while the panel's sheet is still the one shown: a change is made to the active sheet. */
    const isShown = (): boolean => tab.doc === doc && doc.activeSheet === sheet;
    const change = (index: number, how: (cf: CellConditionalFormat) => void): void => {
      const cf = sheet.conditionalFormats[index];
      if (cf && isShown()) how(cf);
    };

    const input: ConditionalFormatDialogInput = {
      rangeLabel: labelOf(range),
      existing: existing?.rule ?? null,
      stop: existing?.stop,
      rules: {
        entries: () =>
          sheet.conditionalFormats.map((cf) => ({
            rangeLabel: joinList(areasOf(cf).map(labelOf)),
            rule: cf.rule,
            stop: cf.stop,
            current: isOnRange(cf, range),
          })),
        remove: (index) => change(index, (cf) => this.state.removeConditionalFormat(tab, cf)),
        move: (index, by) => change(index, (cf) => this.state.moveConditionalFormat(tab, cf, by)),
        onChange: (listener) =>
          this.state.subscribe((event) => {
            if (event === 'doc') {
              listener();
            }
          }),
      },
    };
    return applyWhileOpen<ConditionalFormatDialogResult>(
      (onApply) => this.ui.chooseConditionalFormat(input, onApply),
      async (result) =>
        // Replaced document, or the user switched away: nothing changes.
        isShown() && this.state.activeTab === tab ? this.takeResult(tab, sheet, range, result) : false,
    );
  }

  private async takeResult(
    tab: Tab,
    sheet: Worksheet,
    range: CellRange,
    result: ConditionalFormatDialogResult,
  ): Promise<boolean> {
    const rules = sheet.conditionalFormats;
    if (result.action === 'clear') {
      const own = result.of === undefined ? undefined : rules[result.of];
      const cleared = own
        ? this.state.removeConditionalFormat(tab, own)
        : this.state.clearConditionalFormat(tab, range);
      if (cleared) {
        this.ui.notify(t('notify.conditionalFormatCleared'), 'info');
      }
      return cleared;
    }
    const { rule, stop, to } = result;
    const old =
      to === 'new'
        ? null
        : ((to === undefined ? this.state.conditionalFormatForRange(tab, range) : rules[to]) ?? null);
    const changesNothing = isStyled(rule) && isEmptyStyle(rule.style) && !stop;
    const format = validateConditionalFormat(
      { ...(old ?? range), rule, stop: stop ? true : undefined },
      sheet.rowCount,
      sheet.columnCount,
    );
    if (!format || changesNothing) {
      return this.refuse('dialog.conditionalFormat.invalid');
    }
    if (!old && rules.length >= MAX_CONDITIONAL_FORMAT_RULES) {
      return this.refuse('dialog.conditionalFormat.tooMany');
    }
    const applied = this.state.setConditionalFormat(tab, format, old);
    if (applied) {
      this.ui.notify(t('notify.conditionalFormatApplied'), 'info');
    }
    return applied;
  }

  private async refuse(reason: string): Promise<false> {
    await this.ui.showMessage(t('dialog.conditionalFormat.title'), t(reason));
    return false;
  }
}

const labelOf = ({ top, left, bottom, right }: CellRange): string =>
  `${cellLabel(top, left)}:${cellLabel(bottom, right)}`;
