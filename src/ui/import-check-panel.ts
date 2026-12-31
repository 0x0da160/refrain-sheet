// SPDX-License-Identifier: MIT
import { ClipboardCheck } from 'lucide';
import type { ImportFixRequest } from '../app/commands/import-fix';
import { LARGE_OP_CELLS, pct } from '../app/commands/shared';
import { t } from '../app/i18n';
import type { AppState, Tab } from '../app/state';
import { lookUpCheckColumns, type CsvCheckSheet } from '../core/csv/check';
import type { ChangeRecordCheck } from '../core/csv/change-record';
import type { ColumnLookup, StepColumn } from '../core/csv/steps';
import type { DelimiterId } from '../core/csv/byte-csv-parser';
import {
  ImportCheckScan,
  MAX_IMPORT_CHECK_CELLS,
  type ImportCheckCell,
  type ImportCheckFailure,
  type ImportCheckFileFinding,
  type ImportCheckResult,
} from '../core/csv/import-check';
import { fixTools } from '../core/csv/import-fix';
import type { LosslessDocument } from '../core/csv/lossless-document';
import { isDelimitedFile } from '../core/editor-document';
import { cellLabel, columnLabel } from '../core/formula';
import { forEachIndexSliced } from '../core/scheduler';
import {
  buildSidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
  type SidePanelChrome,
} from './dialogs/side-panel';
import type { ImportCheckStatus } from './dialogs/csv/changes';
import { formatText } from './dialogs/csv/check-learn';
import { formField, formSection } from './dialogs/form-layout';
import { CheckSheetChooser, type CheckSheetIo } from './import-check-sheets';
import { clearChildren, el } from './dom';
import type { Grid } from './grid';
import { oneAtATime, textButton } from './components/button';
import { resultRow } from './components/result-row';

/** The longest part of a value an entry shows before cutting off with "…". */
const MAX_SHOWN_VALUE = 40;
/** The most rows a field-count finding names; the count covers them all. */
const MAX_SHOWN_ROWS = 5;
/** The value of the rule filter that shows every failing rule. */
const ALL_RULES = 'all';

/** What a document is checked against: a check sheet, and the columns its rules are checked in. */
interface CheckRules {
  sheet: CsvCheckSheet;
  columnAt: Map<string, number>;
  columnsKey: string;
}

/** A finished check of one state of a document. */
interface FinishedCheck extends CheckRules {
  revision: number;
  result: ImportCheckResult;
}

/** The finished check on the screen, and the document it is of. */
interface ShownCheck extends FinishedCheck {
  doc: LosslessDocument;
}

/** A long check that is still running. */
interface RunningCheck extends CheckRules {
  doc: LosslessDocument;
}

/** Fix Cells for one failing rule of the active tab (`fixImportCells`); true when cells changed. */
export type FixCells = (tab: Tab, request: ImportFixRequest) => Promise<boolean>;

/** A column the check sheet names that the lookup did not find, with the field to choose it by hand. */
interface ColumnChoice {
  lookup: ColumnLookup;
  select: HTMLSelectElement;
}

/**
 * Data > Validation > Check Import…: the open CSV file checked against a
 * check sheet (`src/core/csv/import-check.ts`), the rules another system
 * sets for the files it imports. A dockable side panel like Check
 * Characters, created once and opened and closed, closed only from its
 * header ×. It only reads the file, so it works on a protected file too.
 *
 * Open Check Sheet… reads a check sheet file; it stays chosen for every CSV
 * tab until another one is opened. A column the check sheet names that the
 * file has no single match for is chosen here by hand, or left out and
 * reported as missing. File rules the file breaks are listed first, then
 * the failing cells, filtered by rule; choosing a cell selects and reveals
 * it, a view change only. With one rule shown, Fix Cells fixes its cells
 * with Clean Up Values tools where a tool can help, after a confirmation. A file of up to `LARGE_OP_CELLS` cells is checked
 * again whenever it changes; a larger one keeps its last result, marked as
 * out of date, until Check Again is pressed.
 */
export class ImportCheckPanel {
  readonly element: HTMLElement;
  /** Which check sheet, and the actions on it. */
  readonly sheets: CheckSheetChooser;
  readonly ruleSelect: HTMLSelectElement;
  readonly message: HTMLElement;
  readonly findings: HTMLElement;
  readonly list: HTMLElement;
  readonly recheckButton: HTMLButtonElement;
  readonly fixButton: HTMLButtonElement;
  readonly fixHint: HTMLElement;
  /** Set by the shell: Fix Cells, bound to the app's UI port. Without it the panel offers no fix. */
  fixCells: FixCells | null = null;
  private readonly chrome: SidePanelChrome;
  private readonly columnsSection: HTMLElement;
  private readonly ruleField: HTMLElement;
  private readonly truncatedNote: HTMLElement;
  private readonly staleBox: HTMLElement;
  private readonly staleNote: HTMLElement;
  private choices: ColumnChoice[] = [];
  /** The tab and check sheet the column choices belong to. */
  private choicesFor: { tab: Tab; sheet: CsvCheckSheet } | null = null;
  private shown: ShownCheck | null = null;
  private running: RunningCheck | null = null;
  /** The last finished check of each document. A save gives its tab a new document. */
  private readonly finished = new WeakMap<LosslessDocument, FinishedCheck>();
  /** The check sheet each tab's file was last checked against. */
  private readonly checkedAgainst = new WeakMap<Tab, CsvCheckSheet>();
  private token = 0;

  constructor(
    private readonly state: AppState,
    private readonly grid: Grid,
    io: Partial<CheckSheetIo> = {},
  ) {
    this.sheets = new CheckSheetChooser(
      state,
      () => {
        this.choicesFor = null;
        this.ruleSelect.value = ALL_RULES;
        this.render();
      },
      io,
    );
    this.columnsSection = formSection(t('panel.checkImport.columns'), []);
    this.columnsSection.classList.add('import-check-columns');
    this.columnsSection.hidden = true;
    this.ruleSelect = el('select', { className: 'import-check-rule' }) as HTMLSelectElement;
    this.ruleSelect.addEventListener('change', () => this.render());
    this.ruleField = formField(t('panel.checkImport.rule'), this.ruleSelect);
    this.ruleField.hidden = true;
    this.fixButton = button(
      t('panel.checkImport.fix'),
      oneAtATime(() => this.fixChosen()),
    );
    this.fixButton.hidden = true;
    this.fixHint = el('p', { className: 'dialog-note', text: t('panel.checkImport.fixHint') });
    this.fixHint.hidden = true;
    this.message = el('p', { className: 'empty-state', attrs: { role: 'status' } });
    this.findings = el('ul', { className: 'import-check-findings' });
    this.truncatedNote = el('p', { className: 'dialog-note' });
    this.truncatedNote.hidden = true;
    this.staleNote = el('p', { className: 'dialog-note', text: t('panel.checkImport.stale') });
    this.recheckButton = button(t('panel.checkImport.recheck'), () => this.recheck());
    this.staleBox = el('div', { className: 'form-section' }, [this.staleNote, this.recheckButton]);
    this.staleBox.hidden = true;
    this.list = el('ul', { className: 'result-list' });
    this.element = el('div', {
      className: 'side-panel comments-panel import-check-panel',
      attrs: { role: 'complementary', 'aria-label': t('panel.checkImport.title') },
    });
    this.chrome = buildSidePanelChrome(this.element, {
      icon: ClipboardCheck,
      title: t('panel.checkImport.title'),
      closeLabel: t('panel.checkImport.close'),
      onClose: () => this.close(),
    });
    const controls = el('div', { className: 'form-layout' }, [
      this.sheets.element,
      this.columnsSection,
      this.message,
      this.findings,
      this.ruleField,
      this.fixButton,
      this.fixHint,
      this.truncatedNote,
      this.staleBox,
    ]);
    const body = el('div', { className: 'dialog-body dialog-body-flush' }, [controls, this.list]);
    this.element.append(this.chrome.heading, body, this.chrome.resizeHandle);
    this.element.hidden = true;
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /**
   * Open the panel; with a check sheet (a routine's, after its run), check against it. `again` checks a
   * large file that has changed since its check, too, which otherwise waits for Check Again.
   */
  open(how?: CsvCheckSheet | 'again'): void {
    if (!this.isOpen) {
      showDockedPanel(this.element);
      this.sheets.reload();
    }
    if (how !== undefined && how !== 'again') {
      this.sheets.useSheet(how, t('panel.checkImport.fromSteps'));
    }
    this.render();
    if (how === 'again' && !this.staleBox.hidden) {
      this.recheck();
    }
  }

  close(): void {
    hideDockedPanel(this.element);
    this.stop();
    this.shown = null; // a large file saved from now on is not kept in memory for its old result
  }

  /** Re-translate labels (locale change) and show the result again. */
  refresh(): void {
    this.chrome.relabel(t('panel.checkImport.title'), t('panel.checkImport.close'));
    this.element.setAttribute('aria-label', t('panel.checkImport.title'));
    this.sheets.refresh();
    this.columnsSection.querySelector('.form-section-title')!.textContent = t('panel.checkImport.columns');
    this.ruleField.querySelector('label')!.textContent = t('panel.checkImport.rule');
    this.staleNote.textContent = t('panel.checkImport.stale');
    this.recheckButton.textContent = t('panel.checkImport.recheck');
    this.fixButton.textContent = t('panel.checkImport.fix');
    this.fixHint.textContent = t('panel.checkImport.fixHint');
    this.choicesFor = null; // the column choices are rebuilt with their labels
    this.render();
  }

  /** Show the check of the active tab as it is now, checking it again when that is needed. */
  render(): void {
    if (!this.isOpen) {
      return;
    }
    this.sheets.render();
    const sheet = this.sheets.sheet;
    const tab = this.state.activeTab;
    const doc = tab && isDelimitedFile(tab.doc) ? tab.doc : null;
    if (!tab || !doc) {
      this.stop();
      this.shown = null;
      this.showMessage(t('panel.checkImport.csvOnly'));
      return;
    }
    if (!sheet) {
      this.showMessage(t('panel.checkImport.chooseSheet'));
      return;
    }
    const rules = this.rulesFor(tab, doc, sheet);
    const finished = this.finished.get(doc);
    const isChecked = finished !== undefined && isSameRules(finished, rules);
    if (isChecked && finished.revision === doc.revisionCounter) {
      this.showResult({ doc, ...finished }, false);
      return;
    }
    if (this.running?.doc === doc && isSameRules(this.running, rules)) {
      return;
    }
    if (isChecked && isLarge(doc)) {
      this.showResult({ doc, ...finished }, true);
      return;
    }
    void this.check(tab, doc, rules);
  }

  /** What `doc` is checked against: `sheet`, in the columns the lookup found or the user chose. */
  private rulesFor(tab: Tab, doc: LosslessDocument, sheet: CsvCheckSheet): CheckRules {
    this.renderChoices(tab, doc, sheet);
    const columnAt = this.columnAt();
    return { sheet, columnAt, columnsKey: [...columnAt].join(';') };
  }

  /** The fields for the columns the lookup did not find, kept while the tab and check sheet stay the same. */
  private renderChoices(tab: Tab, doc: LosslessDocument, sheet: CsvCheckSheet): void {
    if (this.choicesFor?.tab === tab && this.choicesFor.sheet === sheet) {
      return;
    }
    this.choicesFor = { tab, sheet };
    const headings = headingsOf(doc, sheet.headerRow);
    this.choices = lookUpCheckColumns(sheet, headings).map((lookup) => {
      const select = el('select', {}, [
        el('option', { text: t('panel.checkImport.noColumn'), attrs: { value: '' } }),
        ...headings.map((heading, index) =>
          el('option', {
            text:
              sheet.headerRow && heading.trim() !== ''
                ? t('removeDuplicates.column', { letter: columnLabel(index), heading })
                : columnLabel(index),
            attrs: { value: String(index) },
          }),
        ),
      ]) as HTMLSelectElement;
      select.value = lookup.status === 'found' ? String(lookup.index) : '';
      select.addEventListener('change', () => this.render());
      return { lookup, select };
    });
    const title = this.columnsSection.querySelector('.form-section-title');
    clearChildren(this.columnsSection);
    if (title) {
      this.columnsSection.append(title);
    }
    const unmatched = this.choices.filter(({ lookup }) => lookup.status !== 'found');
    for (const { lookup, select } of unmatched) {
      this.columnsSection.append(formField(columnName(lookup.column), select, lookupHint(lookup)));
    }
    this.columnsSection.hidden = unmatched.length === 0;
  }

  /** Each column's key and the column it is checked in: found by the lookup or chosen here. */
  private columnAt(): Map<string, number> {
    const map = new Map<string, number>();
    for (const { lookup, select } of this.choices) {
      if (select.value !== '') {
        map.set(lookup.key, Number(select.value));
      }
    }
    return map;
  }

  /** Check Again: the large file's result is out of date. */
  private recheck(): void {
    const tab = this.state.activeTab;
    const sheet = this.sheets.sheet;
    if (tab && isDelimitedFile(tab.doc) && sheet) {
      void this.check(tab, tab.doc, this.rulesFor(tab, tab.doc, sheet));
    }
  }

  /** Stop a running check; it shows nothing more. */
  private stop(): void {
    this.token += 1;
    this.running = null;
  }

  /** Check a file that takes no time. */
  private checkAtOnce(tab: Tab, doc: LosslessDocument, rules: CheckRules): FinishedCheck {
    const scan = new ImportCheckScan(doc, rules.sheet, rules.columnAt);
    for (let row = 0; row < doc.rowCount; row++) {
      scan.scanRow(row);
    }
    return this.finish(tab, doc, { ...rules, revision: doc.revisionCounter, result: scan.result() });
  }

  private finish(tab: Tab, doc: LosslessDocument, check: FinishedCheck): FinishedCheck {
    this.finished.set(doc, check);
    this.checkedAgainst.set(tab, check.sheet);
    return check;
  }

  private async check(tab: Tab, doc: LosslessDocument, rules: CheckRules): Promise<void> {
    this.stop();
    if (takesNoTime(doc, rules.sheet)) {
      this.showResult({ doc, ...this.checkAtOnce(tab, doc, rules) }, false);
      return;
    }
    const token = this.token;
    const revision = doc.revisionCounter;
    const scan = new ImportCheckScan(doc, rules.sheet, rules.columnAt);
    this.running = { doc, ...rules };
    this.showMessage(t('panel.checkImport.checking', { pct: 0 }));
    const done = await forEachIndexSliced(doc.rowCount, (row) => scan.scanRow(row), {
      onProgress: (n, total) => {
        if (token === this.token) {
          this.message.textContent = t('panel.checkImport.checking', { pct: pct(n, total) });
        }
      },
      // A change while checking makes the rows read so far describe no one state of the file.
      shouldStop: () => token !== this.token || doc.revisionCounter !== revision,
    });
    if (token !== this.token) {
      return;
    }
    this.running = null;
    if (done) {
      this.finish(tab, doc, { ...rules, revision, result: scan.result() });
    }
    this.render();
  }

  /** A message with no result: the panel cannot check this tab, has no check sheet, or is checking. */
  private showMessage(text: string): void {
    this.message.textContent = text;
    clearChildren(this.findings);
    clearChildren(this.list);
    this.ruleField.hidden = true;
    this.fixButton.hidden = true;
    this.fixHint.hidden = true;
    this.truncatedNote.hidden = true;
    this.staleBox.hidden = true;
    if (!this.sheets.sheet) {
      this.columnsSection.hidden = true;
    }
  }

  /**
   * What is known of `tab`'s file, whether or not the panel is open, for the list of its edited cells; null
   * while no check sheet is chosen. A file that was checked before and takes no time is checked again here,
   * as the open panel does whenever it changes.
   */
  statusFor(tab: Tab): ImportCheckStatus | null {
    const { sheet } = this.sheets;
    const { doc } = tab;
    if (!sheet || !isDelimitedFile(doc)) {
      return null;
    }
    if (this.checkedAgainst.get(tab) !== sheet) {
      return { state: 'unchecked', sheet: sheet.name };
    }
    const last = this.finished.get(doc);
    const isCurrent = last?.sheet === sheet && last.revision === doc.revisionCounter;
    if (!isCurrent && !takesNoTime(doc, sheet)) {
      return { state: 'changed', sheet: sheet.name };
    }
    const { result } = isCurrent ? last : this.checkAtOnce(tab, doc, this.rulesFor(tab, doc, sheet));
    return { state: 'checked', sheet: sheet.name, ...countsOf(result) };
  }

  /** What a change record of `tab` says of the check: its result for the file as it is now, or null. */
  summaryFor(tab: Tab): ChangeRecordCheck | null {
    const status = this.statusFor(tab);
    return status?.state === 'checked'
      ? { sheet: status.sheet, rules: status.rules, cells: status.cells }
      : null;
  }

  private showResult(shown: ShownCheck, stale: boolean): void {
    this.shown = shown;
    const { sheet, result } = shown;
    const { rules, cells } = countsOf(result);
    this.message.textContent =
      rules === 0
        ? t('panel.checkImport.passed')
        : t(cells === 0 ? 'panel.checkImport.failed' : 'panel.checkImport.failedCells', { rules, cells });
    clearChildren(this.findings);
    for (const finding of result.file) {
      this.findings.append(el('li', { className: 'import-check-finding', text: findingText(finding) }));
    }
    for (const index of result.stoppedRegex) {
      const name = columnName(sheet.columns[index].column);
      this.findings.append(
        el('li', {
          className: 'import-check-finding',
          text: t('panel.checkImport.regexStopped', { column: name }),
        }),
      );
    }
    this.fillRuleSelect(result.failures, sheet);
    const chosen = this.ruleSelect.value;
    const failures = chosen === ALL_RULES ? result.failures : [result.failures[Number(chosen)]];
    const fixable = this.fixCells ? failures.filter((failure) => canFix(failure, sheet)) : [];
    this.fixButton.hidden = chosen === ALL_RULES || fixable.length === 0;
    this.fixHint.hidden = chosen !== ALL_RULES || fixable.length === 0;
    const entries = failures
      .flatMap((failure) => failure.cells.map((cell) => ({ failure, cell })))
      .sort((a, b) => a.cell.row - b.cell.row || a.cell.col - b.cell.col)
      .slice(0, MAX_IMPORT_CHECK_CELLS);
    const total = failures.reduce((n, failure) => n + failure.count, 0);
    clearChildren(this.list);
    for (const { failure, cell } of entries) {
      this.list.append(this.entry(failure, cell, sheet));
    }
    this.truncatedNote.hidden = total <= entries.length;
    this.truncatedNote.textContent =
      total > entries.length ? t('panel.checkImport.truncated', { n: entries.length }) : '';
    this.staleBox.hidden = !stale;
  }

  /** The rule filter: every failing rule, and the failing rule chosen before when it still fails. */
  private fillRuleSelect(failures: readonly ImportCheckFailure[], sheet: CsvCheckSheet): void {
    const before = this.ruleSelect.value;
    const beforeLabel = this.ruleSelect.selectedOptions[0]?.dataset.rule;
    clearChildren(this.ruleSelect);
    this.ruleSelect.append(
      el('option', { text: t('panel.checkImport.allRules'), attrs: { value: ALL_RULES } }),
    );
    failures.forEach((failure, index) => {
      const option = el('option', {
        text: t('panel.checkImport.ruleCount', { rule: ruleLabel(failure, sheet), n: failure.count }),
        attrs: { value: String(index) },
      }) as HTMLOptionElement;
      option.dataset.rule = `${failure.columnRule}:${failure.kind}`;
      this.ruleSelect.append(option);
    });
    const again = [...this.ruleSelect.options].find((option) => option.dataset.rule === beforeLabel);
    this.ruleSelect.value = before !== ALL_RULES && again ? again.value : ALL_RULES;
    this.ruleField.hidden = failures.length === 0;
  }

  /** Fix Cells on the rule chosen under Show, then show the check again. */
  private async fixChosen(): Promise<void> {
    const tab = this.state.activeTab;
    const shown = this.shown;
    const failure = shown?.result.failures[Number(this.ruleSelect.value)];
    const fixCells = this.fixCells;
    if (!fixCells || !tab || !shown || tab.doc !== shown.doc || !failure || failure.columnRule === null) {
      return;
    }
    await fixCells(tab, {
      sheet: shown.sheet,
      columnRule: failure.columnRule,
      kind: failure.kind,
      col: failure.col,
      rule: ruleLabel(failure, shown.sheet),
    });
    this.render();
  }

  /** One entry: the cell reference and rule over why it fails and its value. */
  private entry(failure: ImportCheckFailure, cell: ImportCheckCell, sheet: CsvCheckSheet): HTMLElement {
    const ref = cellLabel(cell.row, cell.col);
    const rule = ruleLabel(failure, sheet);
    const doc = this.shown?.doc;
    const value = doc && cell.col < doc.fieldCount(cell.row) ? doc.getValue(cell.row, cell.col) : '';
    const lines = [detailText(failure, cell, sheet)];
    if (value.trim() !== '') {
      lines.push(t('panel.checkImport.value', { value: shortened(value) }));
    }
    return resultRow({
      ref,
      place: rule,
      content: lines.join('\n'),
      label: t('panel.checkImport.jumpTo', { cell: ref, rule }),
      onOpen: (isPressed) => {
        if (this.state.activeTab?.doc === this.shown?.doc) {
          this.grid.reveal(cell.row, cell.col);
          // What is typed next goes into the cell. After a key, the keyboard stays on the list instead.
          if (isPressed) {
            this.grid.focusGridSilently();
          }
        }
      },
    });
  }
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const element = textButton({ label: text });
  element.addEventListener('click', onClick);
  return element;
}

/** More cells than a check runs through at once without yielding to the browser. */
function isLarge(doc: LosslessDocument): boolean {
  return doc.rowCount * doc.columnCount > LARGE_OP_CELLS;
}

/** Whether a check can run through at once. A pattern can take long on a few cells, so it never can. */
function takesNoTime(doc: LosslessDocument, sheet: CsvCheckSheet): boolean {
  return !isLarge(doc) && !sheet.columns.some((rule) => rule.regex !== undefined);
}

function isSameRules(a: CheckRules, b: CheckRules): boolean {
  return a.sheet === b.sheet && a.columnsKey === b.columnsKey;
}

/** How many rules are not met, and how many cells fail one. */
function countsOf({ file, failures }: ImportCheckResult): { rules: number; cells: number } {
  return {
    rules: file.length + failures.length,
    cells: failures.reduce((n, failure) => n + failure.count, 0),
  };
}

/** Row 1 as headings, one per column of the file; empty ones without a header row, so only positions match. */
function headingsOf(doc: LosslessDocument, headerRow: boolean): string[] {
  const fields = doc.rowCount > 0 ? doc.fieldCount(0) : 0;
  return Array.from({ length: doc.columnCount }, (_, col) =>
    headerRow && col < fields ? doc.getValue(0, col) : '',
  );
}

/** A column as the check sheet names it: its heading, or its letter. */
function columnName(column: StepColumn): string {
  return 'heading' in column ? column.heading : columnLabel(column.index);
}

/** What the user must do about a column the lookup did not find. */
function lookupHint(lookup: ColumnLookup): string {
  if (lookup.status === 'ambiguous') {
    return t('panel.checkImport.columnTwice', {
      letters: lookup.candidates.map(columnLabel).join(t('panel.checkImport.listSeparator')),
    });
  }
  return t('panel.checkImport.columnMissing');
}

/** Whether a Clean Up Values tool may fix some cells of a failing rule. */
function canFix(failure: ImportCheckFailure, sheet: CsvCheckSheet): boolean {
  const rule = failure.columnRule === null ? undefined : sheet.columns[failure.columnRule];
  return rule !== undefined && fixTools(rule, failure.kind) !== null;
}

/** A failing rule in words: the column, then the rule. */
function ruleLabel(failure: ImportCheckFailure, sheet: CsvCheckSheet): string {
  if (failure.columnRule === null) {
    const columns = (sheet.key ?? []).map(columnName).join(t('panel.checkImport.listSeparator'));
    return t('panel.checkImport.keyRule', { columns });
  }
  const column = columnName(sheet.columns[failure.columnRule].column);
  return t('panel.checkImport.columnRule', { column, rule: t(`panel.checkImport.ruleKind.${failure.kind}`) });
}

/** Why one cell fails its rule, in a sentence. */
function detailText(failure: ImportCheckFailure, cell: ImportCheckCell, sheet: CsvCheckSheet): string {
  const detail = cell.detail;
  switch (detail.kind) {
    case 'key':
      return t('panel.checkImport.detail.key', { row: detail.firstRow + 1 });
    case 'unique':
      return t('panel.checkImport.detail.unique', { row: detail.firstRow + 1 });
    case 'maxChars':
    case 'maxWidth':
    case 'maxBytes':
      return t(`panel.checkImport.detail.${detail.kind}`, { count: detail.count, max: detail.max });
    case 'refuse':
      return detail.groups
        .map((group) =>
          t('panel.checkChars.group', {
            kind: t(`panel.checkChars.kind.${group.kind}`),
            chars: group.chars
              .slice(0, 10)
              .map((ch) => (/^[\p{C}\p{M}\p{Z}]$/u.test(ch) ? codePoint(ch) : ch))
              .join(' '),
          }),
        )
        .join('\n');
    case 'format': {
      const format = failure.columnRule === null ? undefined : sheet.columns[failure.columnRule].format;
      return format ? t('panel.checkImport.detail.format', { format: formatText(format) }) : '';
    }
    case 'required':
    case 'allowed':
    case 'regex':
      return t(`panel.checkImport.detail.${detail.kind}`);
  }
}

function codePoint(ch: string): string {
  return `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

const DELIMITER_NAMES: Record<DelimiterId, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab' };

/** A file rule the file breaks, in a sentence. */
function findingText(finding: ImportCheckFileFinding): string {
  const separator = t('panel.checkImport.listSeparator');
  switch (finding.kind) {
    case 'encoding':
      return t('panel.checkImport.finding.encoding', {
        expected: t(`encoding.${finding.expected}`),
        actual: t(`encoding.${finding.actual}`),
      });
    case 'bom':
      return t(
        finding.expected ? 'panel.checkImport.finding.bomMissing' : 'panel.checkImport.finding.bomPresent',
      );
    case 'lineEndings':
      return t('panel.checkImport.finding.lineEndings', {
        expected: finding.expected.toUpperCase(),
        n: finding.others,
      });
    case 'delimiter':
      return t('panel.checkImport.finding.delimiter', {
        expected: t(`status.delimiter.${DELIMITER_NAMES[finding.expected]}`),
        actual: t(`status.delimiter.${DELIMITER_NAMES[finding.actual]}`),
      });
    case 'headings': {
      const named = (list: string[]) =>
        list
          .map((heading) => (heading === '' ? t('panel.checkImport.emptyHeading') : heading))
          .join(separator);
      const parts: [string[], string][] = [
        [finding.missing, 'headingsMissing'],
        [finding.unknown, 'headingsUnknown'],
        [finding.repeated, 'headingsRepeated'],
      ];
      const lines = parts
        .filter(([list]) => list.length > 0)
        .map(([list, key]) => t(`panel.checkImport.finding.${key}`, { names: named(list) }));
      if (finding.outOfOrder) {
        lines.push(t('panel.checkImport.finding.headingsOrder'));
      }
      return lines.join('\n');
    }
    case 'columnCount': {
      const rows = finding.rows.slice(0, MAX_SHOWN_ROWS).map((row) => String(row + 1));
      return t('panel.checkImport.finding.columnCount', {
        expected: finding.expected,
        n: finding.count,
        rows: finding.count > rows.length ? `${rows.join(separator)}…` : rows.join(separator),
      });
    }
    case 'rows':
      return finding.min !== undefined && finding.max !== undefined
        ? t('panel.checkImport.finding.rowsBetween', { n: finding.count, min: finding.min, max: finding.max })
        : finding.min !== undefined
          ? t('panel.checkImport.finding.rowsMin', { n: finding.count, min: finding.min })
          : t('panel.checkImport.finding.rowsMax', { n: finding.count, max: finding.max ?? 0 });
    case 'column':
      return t('panel.checkImport.finding.column', { column: columnName(finding.column) });
  }
}

/** A value as an entry shows it: its first characters on one line. */
function shortened(value: string): string {
  const oneLine = value.replace(/[\r\n]+/g, ' ');
  const chars = [...oneLine];
  return chars.length > MAX_SHOWN_VALUE ? `${chars.slice(0, MAX_SHOWN_VALUE).join('')}…` : oneLine;
}
