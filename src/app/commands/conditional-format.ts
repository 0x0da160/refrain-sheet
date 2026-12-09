// SPDX-License-Identifier: MIT
import type { NotifyPort, RangeDialogsPort } from '../ui-port';
import {
  conditionalFormatRangesEqual,
  validateConditionalFormat,
  MAX_CONDITIONAL_FORMAT_RULES,
} from '../../core/workbook/conditional-format';
import { cellLabel } from '../../core/formula';
import type { CellRange } from '../../core/clipboard';
import type { RsfDocument } from '../../core/workbook/rsf-document';
import type { AppState, Tab } from '../state';
import { t } from '../i18n';
import type { ConditionalFormatDialogInput, ConditionalFormatDialogResult, ConvertReason } from '../commands';
import { applyWhileOpen } from './shared';

/**
 * Conditional-formatting commands for RSF spreadsheet documents: the dialog
 * flow for applying or clearing a rule on the selected range. Extracted from
 * `Commands` as a cohesive slice, mirroring `ValidationCommands`
 * (`src/app/commands/data-validation.ts`) — `Commands` still exposes the same
 * public methods, delegating to an instance of this class. This is the
 * `Commands`-layer dispatch code, distinct from (and a consumer of) the pure
 * logic in `src/core/workbook/conditional-format.ts`.
 *
 * Like data validation, a worksheet's rules are session-only view state (see
 * `Worksheet.conditionalFormats`): applying or clearing one is a direct state
 * change, not a `HistoryEntry` — never undoable and never marks the document
 * dirty.
 */
export class ConditionalFormatCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
  ) {}

  /**
   * Format > Conditional Formatting…: open the dialog for the selected range
   * and apply the result as one (non-undoable) view-state change.
   *
   * RSF-only: on a plain CSV document the explicit-conversion dialog explains
   * that conditional formatting requires converting to RSF and offers to do
   * so right there (`ensureRsf`, same pattern as paste/fill); declining
   * leaves the document unchanged. The range is the current selection (1x1 when nothing is
   * dragged out); when a rule already covers that exact range, the dialog
   * preloads it for editing and offers a Clear button. The panel also lists
   * every rule on the sheet, live, each with a button that removes it.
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
    const label = (r: CellRange): string => `${cellLabel(r.top, r.left)}:${cellLabel(r.bottom, r.right)}`;

    const input: ConditionalFormatDialogInput = {
      rangeLabel: label(range),
      existing: existing?.rule ?? null,
      rules: {
        entries: () =>
          sheet.conditionalFormats.map((cf) => ({
            rangeLabel: label(cf),
            rule: cf.rule,
            current: conditionalFormatRangesEqual(cf, range),
          })),
        // Only while the panel's sheet is still the one shown: clearing acts on the active sheet.
        remove: (index) => {
          const cf = sheet.conditionalFormats[index];
          if (cf && tab.doc === doc && doc.activeSheet === sheet) {
            this.state.clearConditionalFormat(tab, cf);
          }
        },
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
      async (result) => {
        if (tab.doc !== doc || this.state.activeTab !== tab || doc.activeSheet !== sheet) {
          return false; // replaced document, or the user switched away: nothing changes
        }
        if (result.action === 'clear') {
          const applied = this.state.clearConditionalFormat(tab, range);
          if (applied) {
            this.ui.notify(t('notify.conditionalFormatCleared'), 'info');
          }
          return applied;
        }

        const candidate = validateConditionalFormat(
          { ...range, rule: result.rule },
          doc.rowCount,
          doc.columnCount,
        );
        if (!candidate) {
          await this.ui.showMessage(
            t('dialog.conditionalFormat.title'),
            t('dialog.conditionalFormat.invalid'),
          );
          return false;
        }
        const replacingExisting = doc.conditionalFormats.some((cf) =>
          conditionalFormatRangesEqual(cf, range),
        );
        if (!replacingExisting && doc.conditionalFormats.length >= MAX_CONDITIONAL_FORMAT_RULES) {
          await this.ui.showMessage(
            t('dialog.conditionalFormat.title'),
            t('dialog.conditionalFormat.tooMany'),
          );
          return false;
        }
        const applied = this.state.setConditionalFormat(tab, candidate);
        if (applied) {
          this.ui.notify(t('notify.conditionalFormatApplied'), 'info');
        }
        return applied;
      },
    );
  }
}
