// SPDX-License-Identifier: MIT
import { type EditorDocument, isWorkbook } from '../../core/editor-document';
import { cellLabel, columnLabel } from '../../core/formula';
import type { PrintArea } from '../../core/print-layout';
import type { RsfDocument } from '../../core/rsf/document';
import { printAreaToText } from '../../core/workbook/print-area';
import { areasOf, isOnRange, outside } from '../../core/workbook/rules/area';
import { validateValidation } from '../../core/workbook/validation/check';
import type { Choice } from '../../core/workbook/validation/engine';
import {
  type CellValidation,
  findColumnValidation,
  hasChoices,
  MAX_VALIDATION_RULES,
  settingsOf,
  validationPlaces,
  type ValidationSettings,
} from '../../core/workbook/validation/rule';
import type { ConvertReason, DataValidationDialogInput, DataValidationDialogResult } from '../commands';
import { t } from '../i18n';
import { joinList } from '../list-text';
import type { NotifyPort, RangeDialogsPort, ValidationScope } from '../ports/ui-port';
import type { AppState, Tab } from '../state';
import { applyWhileOpen } from './shared';

/** Most ranges of a rule that the panel names one by one. */
const MAX_NAMED_AREAS = 3;

const namesOf = (areas: readonly PrintArea[]): string =>
  joinList(
    areas.slice(0, MAX_NAMED_AREAS).map((area) => printAreaToText(area)),
    areas.length,
  );

/** The columns of `range` as their headers name them: `B`, or `B–D`. */
const columnsOf = ({ left, right }: PrintArea): string =>
  left === right ? columnLabel(left) : t('list.range', { from: columnLabel(left), to: columnLabel(right) });

/**
 * Data-validation commands for spreadsheet documents: the panel that sets a
 * rule for the selected range, and what the grid shows of the rule for a
 * cell. Whether a value keeps to its rule is worked out in
 * `src/core/workbook/validation/engine.ts`, and what is entered is checked in
 * `src/app/state/validations.ts`.
 */
export class ValidationCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
  ) {}

  /** The rule applying to one cell on the active worksheet, or null. */
  validationAt(tab: Tab, row: number, col: number): CellValidation | null {
    return this.state.validationAt(tab, row, col);
  }

  /** The values a cell can be given from its list, or null when its rule offers none. */
  choicesAt(tab: Tab, row: number, col: number): Choice[] | null {
    const { doc }: { doc: EditorDocument } = tab;
    const own = this.state.validationAt(tab, row, col);
    return own && !own.hidesList && hasChoices(own.rule) && isWorkbook(doc)
      ? doc.validationChoices(own, row, col)
      : null;
  }

  /**
   * Data > Data Validation…: open the panel for the selected range and apply
   * the result as one undoable change. On a CSV document the conversion
   * dialog is offered first (`ensureRsf`).
   */
  async validationDialog(tab: Tab): Promise<boolean> {
    if (!tab.selection) {
      return false;
    }
    const doc = await this.ensureRsf(tab, 'validation');
    const range = doc && this.state.selectedRange(tab);
    if (!doc || !range) {
      return false;
    }
    const sheet = doc.activeSheet;
    const place = this.placeOf(tab, doc, range);
    return applyWhileOpen<DataValidationDialogResult>(
      (onApply) => this.ui.chooseDataValidation(place.input, onApply),
      async (result) => {
        if (tab.doc !== doc || this.state.activeTab !== tab || doc.activeSheet !== sheet) {
          return false; // replaced document, or the user switched away: nothing changes
        }
        return result.action === 'clear'
          ? this.clear(tab, result.scope, place)
          : this.apply(tab, doc, result, place);
      },
    );
  }

  /** The rule the panel is about: the one for exactly `range`, or its columns, or else for the active cell. */
  private placeOf(tab: Tab, doc: RsfDocument, range: PrintArea): RulePlace {
    const { row, col } = tab.selection!;
    const exact =
      [...doc.validations].reverse().find((own) => !own.toEnd && isOnRange(own, range)) ??
      findColumnValidation(doc.validations, range.left, range.right);
    const existing = exact ?? this.state.validationAt(tab, row, col);
    const areas = existing ? areasOf(existing) : [];
    const isWhole = range.top === 0 && range.bottom === doc.rowCount - 1;
    const isColumns = exact?.toEnd === true;
    const asShown = existing && validationPlaces.onAreas(existing, [range]);
    return {
      range,
      existing,
      isExact: exact !== null,
      input: {
        rangeLabel: printAreaToText(range),
        firstCell: cellLabel(range.top, range.left),
        existing: asShown && settingsOf(asShown),
        ...(existing && !exact
          ? { all: { label: namesOf(areas), checked: areas.reduce(outside, [range]).length === 0 } }
          : {}),
        columns: {
          label: columnsOf(range),
          checked: existing ? isColumns : isWhole,
          headerRow: isColumns ? exact.top > 0 : true,
        },
      },
    };
  }

  private clear(tab: Tab, scope: ValidationScope, { existing, isExact, range }: RulePlace): boolean {
    const areas = existing && (isExact || scope === 'all') ? areasOf(existing) : [range];
    const applied = this.state.clearValidation(tab, areas);
    if (applied) {
      this.ui.notify(t('notify.validationCleared'), 'info');
    }
    return applied;
  }

  private async apply(
    tab: Tab,
    doc: RsfDocument,
    { settings, scope }: { settings: ValidationSettings; scope: ValidationScope },
    place: RulePlace,
  ): Promise<boolean> {
    const { existing, isExact } = place;
    const instead = existing && (isExact || scope === 'all') ? existing : undefined;
    const placed = ruleFor(settings, scope, place, doc.rowCount);
    const candidate = placed && validateValidation(placed, doc.rowCount, doc.columnCount);
    if (!candidate) {
      await this.ui.showMessage(t('dialog.dataValidation.title'), t('dialog.dataValidation.invalid'));
      return false;
    }
    if (!instead && doc.validations.length >= MAX_VALIDATION_RULES) {
      await this.ui.showMessage(t('dialog.dataValidation.title'), t('dialog.dataValidation.tooMany'));
      return false;
    }
    const applied = this.state.setValidation(tab, candidate, instead);
    if (applied) {
      this.ui.notify(t('notify.validationApplied'), 'info');
    }
    return applied;
  }
}

interface RulePlace {
  range: PrintArea;
  existing: CellValidation | null;
  /** The rule is for exactly the range, or for its columns. */
  isExact: boolean;
  input: DataValidationDialogInput;
}

/** `settings`, whose formulas are the ones for the first cell of the range, for the cells of `scope`. */
function ruleFor(
  settings: ValidationSettings,
  scope: ValidationScope,
  { range, existing }: RulePlace,
  rowCount: number,
): CellValidation | null {
  const own: CellValidation = { ...range, ...settings };
  if (scope === 'range') {
    return own;
  }
  if (scope === 'all') {
    const placed = existing && validationPlaces.onAreas(own, areasOf(existing));
    return placed && { ...placed, ...(existing.toEnd ? { toEnd: true } : {}) };
  }
  const columns = { ...range, top: scope.headerRow ? 1 : 0, bottom: rowCount - 1 };
  const placed = validationPlaces.onAreas(own, [columns]);
  return placed && { ...placed, toEnd: true };
}
