// SPDX-License-Identifier: MIT
/** The side panel with how two files are shown and compared. It stays open while the comparison changes. */
import { Download, SlidersHorizontal } from 'lucide';
import { t } from '../../app/i18n';
import { joinList } from '../../app/list-text';
import {
  COMPARE_LEVELS,
  COMPARE_PALETTES,
  type CompareLevel,
  type ComparePalette,
  type ComparePreferences,
} from '../../app/prefs/compare';
import { comparedDocument, type CompareSide } from '../../app/state/comparisons';
import { comparedSheet } from '../../app/commands/compare/content';
import { MAX_KEY_COLUMNS, type ComparedColumn, type TableComparison } from '../../core/compare/tables';
import { isWorkbook } from '../../core/editor-document';
import { textButton } from '../components/button';
import { checkBox, choiceOf, formCheck, formField, formSection, formSegments } from '../dialogs/form-layout';
import { buildSidePanelChrome, setDockedPanelShown, type SidePanelChrome } from '../dialogs/side-panel';
import { clearChildren, el } from '../dom';
import { CompareChoices, layoutOf, type CompareActions } from './controls';
import type { CompareSession } from './session';
import { columnTitle, number } from './words';

export interface SettingsActions extends CompareActions {
  setChangedColumnsOnly(on: boolean): void;
  setSheet(side: CompareSide, id: string): void;
  /** Change how the rows are matched, then compare again. */
  setMatching(changes: Partial<Pick<CompareSession, 'match' | 'header'>>): void;
  setCompared(column: ComparedColumn, compared: boolean): void;
  exportCsv(): void;
}

const onOff = ['no', 'yes'] as const;

export class CompareSettingsPanel {
  readonly element: HTMLElement;
  private readonly chrome: SidePanelChrome;
  private readonly body = el('div', { className: 'dialog-body form-layout' });
  private readonly buttons = el('div', { className: 'dialog-buttons-actions' });

  constructor(
    private readonly actions: SettingsActions,
    /** The panel came or went, and the comparison has another size. */
    private readonly onShown: () => void,
  ) {
    this.element = el('div', { className: 'side-panel', attrs: { role: 'dialog', 'aria-modal': 'false' } });
    this.element.hidden = true;
    this.chrome = buildSidePanelChrome(this.element, {
      icon: SlidersHorizontal,
      title: t('compare.settings'),
      closeLabel: t('dialog.sidePanel.close'),
      onClose: () => this.close(),
    });
    this.element.setAttribute('aria-labelledby', this.chrome.titleId);
    this.element.append(
      this.chrome.heading,
      this.body,
      el('div', { className: 'dialog-buttons' }, [this.buttons]),
      this.chrome.resizeHandle,
    );
    this.element.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.close();
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(): void {
    setDockedPanelShown(this.element, true);
    this.element.tabIndex = -1;
    this.element.focus();
    this.onShown();
  }

  close(): void {
    if (!this.isOpen) return;
    const hadFocus = this.element.contains(document.activeElement);
    setDockedPanelShown(this.element, false);
    if (hadFocus) {
      (
        document.getElementById('compare-settings') ?? document.getElementById('compare-phone-settings')
      )?.focus();
    }
    this.onShown();
  }

  render(session: CompareSession, preferences: ComparePreferences, narrow: boolean): void {
    this.chrome.relabel(t('compare.settings'), t('dialog.sidePanel.close'));
    const scrolled = this.body.scrollTop;
    clearChildren(this.body);
    clearChildren(this.buttons);
    this.body.append(
      formSection(t('compare.settings.look'), this.lookFields(session, preferences, narrow)),
      formSection(t('compare.settings.how'), this.matchFields(session, preferences)),
    );
    if (session.result?.as === 'table') {
      this.body.append(this.columnSection(session, session.result.table));
    }
    this.buttons.append(
      textButton({
        label: t('compare.export'),
        icon: Download,
        attrs: { id: 'compare-export' },
        onClick: () => this.actions.exportCsv(),
      }),
    );
    this.body.scrollTop = scrolled;
  }

  private lookFields(session: CompareSession, preferences: ComparePreferences, narrow: boolean): Node[] {
    const { actions } = this;
    const layout = layoutOf(session, preferences, narrow);
    const fields: Node[] = [];
    if (narrow) {
      // The bar with these has no room on a phone.
      const choices = new CompareChoices(session, preferences, true, actions, 'panel');
      const as = choices.as();
      if (as) fields.push(this.labelled(t('compare.as'), as));
      fields.push(this.labelled(t('compare.layout'), choices.layout()));
      if (layout !== 'list') fields.push(this.labelled(t('compare.range'), choices.range()));
    }
    if (session.as === 'table' && layout !== 'list') {
      const only = checkBox('compare-changed-columns');
      only.checked = session.changedColumnsOnly;
      only.addEventListener('change', () => actions.setChangedColumnsOnly(only.checked));
      fields.push(formCheck(only, t('compare.changedColumns')));
    }
    const levels = COMPARE_LEVELS.filter((level) => level !== 'cell' || session.as === 'table');
    const level = levels.includes(preferences.level) ? preferences.level : 'text';
    fields.push(
      this.labelled(
        t('compare.level'),
        formSegments<CompareLevel>(
          t('compare.level'),
          'compare-level',
          levels.map((value) => [value, t(`compare.level.${value}`)] as const),
          level,
          (value) => actions.setPreferences({ level: value }),
        ),
      ),
      this.labelled(
        t('compare.palette'),
        formSegments<ComparePalette>(
          t('compare.palette'),
          'compare-palette',
          COMPARE_PALETTES.map((value) => [value, t(`compare.palette.${value}`)] as const),
          preferences.palette,
          (value) => actions.setPreferences({ palette: value }),
        ),
      ),
    );
    return fields;
  }

  /** A group of segments under its name, as a field is under its label. */
  private labelled(name: string, control: HTMLElement, hint?: string): HTMLElement {
    return el('div', { className: 'form-field' }, [
      el('span', { className: 'form-field-label', text: name, attrs: { 'aria-hidden': 'true' } }),
      control,
      ...(hint ? [el('p', { className: 'dialog-note form-field-hint', text: hint })] : []),
    ]);
  }

  private matchFields(session: CompareSession, preferences: ComparePreferences): Node[] {
    const { actions } = this;
    const fields: Node[] = [];
    for (const side of ['left', 'right'] as const) {
      const file = session.comparison[side];
      const doc = comparedDocument(file);
      if (!isWorkbook(doc) || doc.sheets.length < 2) continue;
      const names = new Map(doc.sheets.map((sheet) => [sheet.id, sheet.name]));
      const select = choiceOf(`compare-sheet-${side}`, [...names.keys()], (id) => names.get(id) ?? '');
      select.value = comparedSheet(file)?.id ?? '';
      select.addEventListener('change', () => actions.setSheet(side, select.value));
      fields.push(formField(t(`compare.sheet.${side}`), select));
    }
    fields.push(
      this.labelled(
        t('compare.style'),
        formSegments(
          t('compare.style'),
          'compare-style',
          onOff.map((value) => [value, t(`compare.style.${value}`)] as const),
          preferences.ignoreStyle ? 'yes' : 'no',
          (value) => actions.setPreferences({ ignoreStyle: value === 'yes' }),
        ),
        t(session.as === 'table' ? 'compare.style.tableHint' : 'compare.style.textHint'),
      ),
    );
    if (session.result?.as === 'table') {
      const { table } = session.result;
      fields.push(...this.rowFields(session, table));
    }
    return fields;
  }

  /** How rows are matched: by columns that were found, by columns picked here, or by their order. */
  private rowFields(session: CompareSession, table: TableComparison): Node[] {
    const { actions } = this;
    const both = table.columns.filter((column) => column.left >= 0 && column.right >= 0);
    const names = (ids: readonly string[]): string =>
      ids
        .flatMap((id) => {
          const column = table.columns.find((candidate) => candidate.id === id);
          return column ? [columnTitle(column)] : [];
        })
        .join(' + ');
    const picked = typeof session.match === 'object' ? session.match.columns : null;
    const suggested = table.suggestions.map((ids) => JSON.stringify(ids));
    const auto = table.suggestions[0];
    const labels = new Map<string, string>([
      ['auto', t('compare.match.auto', { by: auto ? names(auto) : t('compare.match.content') })],
      ...table.suggestions.map((ids, i): [string, string] => [
        suggested[i],
        t('compare.match.columns', { names: names(ids) }),
      ]),
      ['pick', t('compare.match.pick')],
      ['order', t('compare.match.order')],
    ]);
    const select = choiceOf('compare-match', [...labels.keys()], (value) => labels.get(value) ?? '');
    const current = picked === null ? String(session.match) : JSON.stringify(picked);
    select.value = labels.has(current) ? current : 'pick';
    select.addEventListener('change', () => {
      const { value } = select;
      if (value === 'auto' || value === 'order') actions.setMatching({ match: value });
      else if (value === 'pick') {
        const start = table.keys.length > 0 ? table.keys : both.slice(0, 1);
        this.picking = true;
        actions.setMatching({ match: { columns: start.map((column) => column.id) } });
      } else {
        this.picking = false;
        actions.setMatching({ match: { columns: JSON.parse(value) as string[] } });
      }
    });
    if (picked === null) this.picking = false;
    else if (this.picking) select.value = 'pick';
    const fields: Node[] = [formField(t('compare.match'), select, t('compare.match.hint'))];
    if (picked !== null && select.value === 'pick') fields.push(this.keyPicker(both, picked));
    const header = formSegments(
      t('compare.header'),
      'compare-header',
      (['auto', 'yes', 'no'] as const).map((value) => {
        const found = t(table.hasHeader ? 'compare.header.yes' : 'compare.header.no');
        return [
          value,
          value === 'auto' ? t('compare.header.auto', { found }) : t(`compare.header.${value}`),
        ] as const;
      }),
      session.header,
      (value) => actions.setMatching({ header: value }),
    );
    fields.push(this.labelled(t('compare.header'), header));
    return fields;
  }

  /** The user is ticking columns, also while they tick the ones that were suggested. */
  private picking = false;

  private keyPicker(columns: readonly ComparedColumn[], picked: readonly string[]): HTMLElement {
    const checks = columns.map((column, i) => {
      const box = checkBox(`compare-key-${i}`);
      box.checked = picked.includes(column.id);
      // One column at least decides, and a longer key makes nothing clearer.
      box.disabled = box.checked ? picked.length === 1 : picked.length >= MAX_KEY_COLUMNS;
      box.addEventListener('change', () => {
        const ids = columns
          .map(({ id }) => id)
          .filter((id) => (id === column.id ? box.checked : picked.includes(id)));
        this.actions.setMatching({ match: { columns: ids } });
      });
      return formCheck(box, columnTitle(column));
    });
    return el(
      'div',
      { className: 'form-choices', attrs: { role: 'group', 'aria-label': t('compare.match.pick') } },
      checks,
    );
  }

  /** Which columns are compared, each with how many of its values differ. */
  private columnSection(session: CompareSession, table: TableComparison): HTMLElement {
    const lines = table.columns.map((column, i) => {
      const oneSided = column.left < 0 || column.right < 0;
      const isKey = table.keys.includes(column);
      const box = checkBox(`compare-column-${i}`);
      box.checked = !oneSided && !column.skipped;
      box.disabled = oneSided || isKey;
      box.addEventListener('change', () => this.actions.setCompared(column, box.checked));
      return el('div', { className: 'compare-column' }, [
        formCheck(box, columnTitle(column)),
        el('span', { className: 'dialog-note', text: columnState(column, isKey) }),
      ]);
    });
    return formSection(
      t('compare.columns', { n: table.columns.length - session.skip.size, total: table.columns.length }),
      [
        el('p', { className: 'dialog-note', text: t('compare.columns.hint') }),
        el('div', { className: 'form-choices' }, lines),
      ],
    );
  }
}

function columnState(column: ComparedColumn, isKey: boolean): string {
  if (column.left < 0) return t('compare.column.added');
  if (column.right < 0) return t('compare.column.removed');
  if (isKey) return t('compare.column.key');
  if (column.skipped) return t('compare.column.skipped');
  const parts: string[] = [];
  if (column.changed > 0) parts.push(t('compare.column.changed', { n: number(column.changed) }));
  if (column.restyled > 0) parts.push(t('compare.column.restyled', { n: number(column.restyled) }));
  return parts.length > 0 ? joinList(parts) : t('compare.column.same');
}
