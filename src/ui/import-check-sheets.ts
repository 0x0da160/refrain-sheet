// SPDX-License-Identifier: MIT
/**
 * The check sheet part of the Check Import panel (`import-check-panel.ts`):
 * which check sheet the open file is checked against, chosen from those
 * kept on this device (`src/app/saved-csv-checks.ts`) or opened from a
 * file, and the actions on it: open a check sheet file, make one from this
 * file (`src/core/csv/learn-check.ts`), make one by hand or edit the chosen
 * one in a form, keep it on this device, save it as a file, delete it from
 * this device. None of them changes the open file.
 */
import {
  pickCsvCheckSheet,
  saveCsvCheckFile,
  type PickedCheckSheet,
  type SavedCheckFile,
} from '../app/csv-check-file';
import { LARGE_OP_CELLS, pct } from '../app/commands/shared';
import { t } from '../app/i18n';
import {
  deleteSavedCsvCheck,
  getSavedCsvChecks,
  SAVED_CSV_CHECKS_MAX,
  saveCsvCheck,
  savedCsvChecksPersist,
} from '../app/saved-csv-checks';
import type { AppState } from '../app/state';
import type { CsvCheckSheet } from '../core/csv/check';
import { CheckLearner } from '../core/csv/learn-check';
import type { LosslessDocument } from '../core/csv/lossless-document';
import { isDelimitedFile } from '../core/editor-document';
import { columnLabel } from '../core/formula';
import { forEachIndexSliced } from '../core/scheduler';
import {
  chooseLearnedCheck,
  confirmDeleteCheck,
  type LearnCheckChoice,
  type LearnCheckInput,
} from './dialogs/csv/check-learn';
import { editCheckSheet, type CheckFormChoice, type CheckFormInput } from './dialogs/csv/check-form';
import { formField, formSection } from './dialogs/form-layout';
import { chooseAfterFailedSave } from './dialogs/save-failed';
import { helpDetails } from './dialogs/shared';
import { el } from './dom';
import { oneAtATime, textButton } from './components/button';

/** What the check sheet part asks of the browser and the user; tests replace it. */
export interface CheckSheetIo {
  pick: () => Promise<PickedCheckSheet | null>;
  chooseLearned: (input: LearnCheckInput) => Promise<LearnCheckChoice | null>;
  saveFile: (sheet: CsvCheckSheet) => Promise<SavedCheckFile>;
  confirmDelete: (name: string) => Promise<boolean>;
  editSheet: (input: CheckFormInput) => Promise<CheckFormChoice | null>;
}

const BROWSER_IO: CheckSheetIo = {
  pick: () => pickCsvCheckSheet(document),
  chooseLearned: chooseLearnedCheck,
  saveFile: (sheet) => saveCsvCheckFile({ dom: document, ui: { chooseAfterFailedSave } }, sheet),
  confirmDelete: confirmDeleteCheck,
  editSheet: editCheckSheet,
};

/** The value of the option for the check sheet opened from a file. */
const FROM_FILE = 'file';
/** The prefix of the value of an option for a check sheet kept on this device. */
const ON_DEVICE = 'device:';

function button(text: string, onClick: () => void): HTMLButtonElement {
  const element = textButton({ label: text });
  element.addEventListener('click', onClick);
  return element;
}

export class CheckSheetChooser {
  readonly element: HTMLElement;
  readonly select: HTMLSelectElement;
  readonly openButton: HTMLButtonElement;
  readonly learnButton: HTMLButtonElement;
  readonly newButton: HTMLButtonElement;
  readonly editButton: HTMLButtonElement;
  readonly keepButton: HTMLButtonElement;
  readonly saveButton: HTMLButtonElement;
  readonly deleteButton: HTMLButtonElement;
  /** What the last action on a check sheet did, or why it did not. */
  readonly status: HTMLElement;
  private readonly selectField: HTMLElement;
  private help: HTMLDetailsElement;
  private readonly io: CheckSheetIo;
  private kept: CsvCheckSheet[] = [];
  private fromFile: { sheet: CsvCheckSheet; fileName: string } | null = null;
  private current: { sheet: CsvCheckSheet; onDevice: boolean } | null = null;
  private learning = false;

  constructor(
    private readonly state: AppState,
    private readonly onChange: () => void,
    io: Partial<CheckSheetIo> = {},
  ) {
    this.io = { ...BROWSER_IO, ...io };
    this.select = el('select', { className: 'import-check-sheet' }) as HTMLSelectElement;
    this.select.addEventListener('change', () => this.choose(this.select.value));
    this.selectField = formField(t('panel.checkImport.sheetChoice'), this.select);
    this.openButton = button(
      t('panel.checkImport.open'),
      oneAtATime(() => this.openFile()),
    );
    this.learnButton = button(t('panel.checkImport.learn'), () => void this.learn());
    this.newButton = button(
      t('panel.checkImport.newSheet'),
      oneAtATime(() => this.edit(null)),
    );
    this.editButton = button(
      t('panel.checkImport.edit'),
      oneAtATime(() => this.edit(this.current)),
    );
    this.keepButton = button(t('panel.checkImport.keep'), () => this.keepCurrent());
    this.saveButton = button(
      t('panel.checkImport.saveFile'),
      oneAtATime(() => this.saveCurrent()),
    );
    this.deleteButton = button(
      t('panel.checkImport.delete'),
      oneAtATime(() => this.deleteCurrent()),
    );
    this.status = el('p', { className: 'dialog-note', attrs: { role: 'status' } });
    this.help = helpDetails(t('panel.checkImport.sheetHint'));
    this.element = formSection(t('panel.checkImport.sheet'), [
      this.selectField,
      el('div', { className: 'button-row import-check-actions' }, [
        this.openButton,
        this.learnButton,
        this.newButton,
      ]),
      el('div', { className: 'button-row import-check-actions' }, [
        this.editButton,
        this.keepButton,
        this.saveButton,
        this.deleteButton,
      ]),
      this.status,
      this.help,
    ]);
  }

  /** The check sheet the file is checked against, or null when none is chosen. */
  get sheet(): CsvCheckSheet | null {
    return this.current?.sheet ?? null;
  }

  /**
   * Check against `sheet`, which came with other steps (a routine's check
   * sheet, after its run): listed as from them, as a file read once is.
   */
  useSheet(sheet: CsvCheckSheet, source: string): void {
    this.status.textContent = '';
    this.fromFile = { sheet, fileName: source };
    this.setCurrent({ sheet, onDevice: false });
  }

  /** Read the check sheets kept on this device again (the panel opens). */
  reload(): void {
    this.kept = getSavedCsvChecks();
    if (this.current?.onDevice && !this.kept.some((sheet) => sheet.name === this.current!.sheet.name)) {
      this.current = null;
    }
  }

  /** Show the check sheets to choose from and the actions the chosen one has. */
  render(): void {
    const options: HTMLOptionElement[] = [];
    if (!this.current) {
      options.push(option('', t('panel.checkImport.noSheet')));
    }
    for (const sheet of this.kept) {
      options.push(option(`${ON_DEVICE}${sheet.name}`, sheet.name));
    }
    if (this.fromFile) {
      options.push(
        option(
          FROM_FILE,
          t('panel.checkImport.sheetName', { name: this.fromFile.sheet.name, file: this.fromFile.fileName }),
        ),
      );
    }
    this.select.replaceChildren(...options);
    this.select.value = !this.current
      ? ''
      : this.current.onDevice
        ? `${ON_DEVICE}${this.current.sheet.name}`
        : FROM_FILE;
    this.selectField.hidden = this.kept.length === 0 && !this.fromFile;
    this.keepButton.hidden = !this.current || this.current.onDevice;
    this.editButton.hidden = !this.current;
    this.saveButton.hidden = !this.current;
    this.deleteButton.hidden = !this.current?.onDevice;
    this.keepButton.parentElement!.hidden = !this.current;
    const tab = this.state.activeTab;
    this.learnButton.disabled = this.learning || !tab || !isDelimitedFile(tab.doc);
  }

  /** Re-translate labels (locale change). */
  refresh(): void {
    this.element.querySelector('.form-section-title')!.textContent = t('panel.checkImport.sheet');
    this.selectField.querySelector('label')!.textContent = t('panel.checkImport.sheetChoice');
    this.openButton.textContent = t('panel.checkImport.open');
    this.learnButton.textContent = t('panel.checkImport.learn');
    this.newButton.textContent = t('panel.checkImport.newSheet');
    this.editButton.textContent = t('panel.checkImport.edit');
    this.keepButton.textContent = t('panel.checkImport.keep');
    this.saveButton.textContent = t('panel.checkImport.saveFile');
    this.deleteButton.textContent = t('panel.checkImport.delete');
    const help = helpDetails(t('panel.checkImport.sheetHint'));
    help.open = this.help.open;
    this.help.replaceWith(help);
    this.help = help;
    this.render();
  }

  private setCurrent(current: { sheet: CsvCheckSheet; onDevice: boolean } | null): void {
    this.current = current;
    this.render();
    this.onChange();
  }

  private choose(value: string): void {
    if (value === FROM_FILE && this.fromFile) {
      this.setCurrent({ sheet: this.fromFile.sheet, onDevice: false });
    } else if (value.startsWith(ON_DEVICE)) {
      const sheet = this.kept.find((kept) => kept.name === value.slice(ON_DEVICE.length));
      this.setCurrent(sheet ? { sheet, onDevice: true } : null);
    }
  }

  /** Open Check Sheet…: read a check sheet file and check the open file against it. */
  private async openFile(): Promise<void> {
    let picked: PickedCheckSheet | null;
    try {
      picked = await this.io.pick();
    } catch (err) {
      picked = {
        error: t('panel.checkImport.openFailed', { error: err instanceof Error ? err.message : String(err) }),
      };
    }
    if (!picked) {
      return;
    }
    if ('error' in picked) {
      this.status.textContent = picked.error;
      return;
    }
    this.status.textContent = '';
    this.fromFile = { sheet: picked.sheet, fileName: picked.fileName };
    this.setCurrent({ sheet: picked.sheet, onDevice: false });
  }

  /** Make from This File…: read the open file, let the user choose its rules, and keep them. */
  private async learn(): Promise<void> {
    const tab = this.state.activeTab;
    if (!tab || !isDelimitedFile(tab.doc) || this.learning) {
      return;
    }
    const doc = tab.doc;
    this.learning = true;
    this.render();
    try {
      const learner = await this.read(doc);
      if (!learner) {
        this.status.textContent = t('panel.checkImport.learnChanged');
        return;
      }
      this.status.textContent = '';
      const fields = doc.rowCount > 0 ? doc.fieldCount(0) : 0;
      const choice = await this.io.chooseLearned({
        draft: (headerRow) => learner.draft(headerRow),
        columnLabel: (col, headerRow) => {
          const heading = headerRow && col < fields ? doc.getValue(0, col) : '';
          return heading.trim() === ''
            ? columnLabel(col)
            : t('removeDuplicates.column', { letter: columnLabel(col), heading });
        },
        defaultName: tab.name.replace(/\.[^.]*$/, ''),
        savedNames: this.kept.map((sheet) => sheet.name),
        keptOnDevice: savedCsvChecksPersist(),
      });
      if (!choice) {
        return;
      }
      if (choice.to === 'device') {
        this.keep(choice.sheet);
      } else {
        await this.saveAsFile(choice.sheet);
      }
    } finally {
      this.learning = false;
      this.render();
    }
  }

  /** Every row of `doc` read for a draft, a slice at a time for a large file; null when it changed meanwhile. */
  private async read(doc: LosslessDocument): Promise<CheckLearner | null> {
    const learner = new CheckLearner(doc);
    if (doc.rowCount * doc.columnCount <= LARGE_OP_CELLS) {
      for (let row = 0; row < doc.rowCount; row++) {
        learner.scanRow(row);
      }
      return learner;
    }
    const revision = doc.revisionCounter;
    this.status.textContent = t('panel.checkImport.reading', { pct: 0 });
    const done = await forEachIndexSliced(doc.rowCount, (row) => learner.scanRow(row), {
      onProgress: (n, total) => {
        this.status.textContent = t('panel.checkImport.reading', { pct: pct(n, total) });
      },
      shouldStop: () => doc.revisionCounter !== revision,
    });
    return done && doc.revisionCounter === revision ? learner : null;
  }

  /**
   * Make by Hand… (`current` null) or Edit…: the check sheet in a form, kept
   * on this device or saved as a file. A kept check sheet given another
   * name is renamed: the one under its old name goes.
   */
  private async edit(current: { sheet: CsvCheckSheet; onDevice: boolean } | null): Promise<void> {
    const tab = this.state.activeTab;
    const doc = tab && isDelimitedFile(tab.doc) ? tab.doc : null;
    const fields = doc && doc.rowCount > 0 ? doc.fieldCount(0) : 0;
    const choice = await this.io.editSheet({
      sheet: current?.sheet ?? null,
      headings: Array.from({ length: fields }, (_, col) => doc!.getValue(0, col)),
      defaultName: tab ? tab.name.replace(/\.[^.]*$/, '') : '',
      savedNames: this.kept.map((sheet) => sheet.name),
      keptOnDevice: savedCsvChecksPersist(),
    });
    if (!choice) {
      return;
    }
    if (choice.to === 'file') {
      await this.saveAsFile(choice.sheet);
      return;
    }
    const oldName = current?.onDevice ? current.sheet.name : null;
    if (this.keep(choice.sheet) && oldName !== null && oldName !== choice.sheet.name) {
      if (deleteSavedCsvCheck(oldName)) {
        this.status.textContent = t('checkImport.keep.renamed', { old: oldName, name: choice.sheet.name });
      }
      this.kept = getSavedCsvChecks();
      this.render();
    }
  }

  /** Save `sheet` as a file, say how it went, and choose it once it is saved. */
  private async saveAsFile(sheet: CsvCheckSheet): Promise<void> {
    const saved = await this.io.saveFile(sheet);
    if (saved) {
      this.status.textContent = saved.message;
      this.fromFile = { sheet, fileName: saved.fileName };
      this.setCurrent({ sheet, onDevice: false });
    }
  }

  /** Keep `sheet` on this device, choose it, and say so. */
  private keep(sheet: CsvCheckSheet): boolean {
    const result = saveCsvCheck(sheet);
    if (result === 'full') {
      this.status.textContent = t('checkImport.keep.full', { max: SAVED_CSV_CHECKS_MAX });
      return false;
    }
    if (result === 'failed') {
      this.status.textContent = t('checkImport.keep.failed', { name: sheet.name });
      return false;
    }
    this.status.textContent = t(
      result === 'replaced' ? 'checkImport.keep.replaced' : 'checkImport.keep.saved',
      {
        name: sheet.name,
      },
    );
    this.kept = getSavedCsvChecks();
    if (this.fromFile?.sheet === sheet) {
      this.fromFile = null;
    }
    this.setCurrent({ sheet, onDevice: true });
    return true;
  }

  /** Keep on This Device: keep the check sheet opened from a file. */
  private keepCurrent(): void {
    if (this.current && !this.current.onDevice) {
      this.keep(this.current.sheet);
    }
  }

  /** Save as File…: save the chosen check sheet as a file, where the user picks. */
  private async saveCurrent(): Promise<void> {
    if (!this.current) {
      return;
    }
    const saved = await this.io.saveFile(this.current.sheet);
    if (saved) {
      this.status.textContent = saved.message;
    }
  }

  /** Delete from This Device…: remove the chosen kept check sheet once the user confirms. */
  private async deleteCurrent(): Promise<void> {
    const current = this.current;
    if (!current?.onDevice || !(await this.io.confirmDelete(current.sheet.name))) {
      return;
    }
    const name = current.sheet.name;
    if (!deleteSavedCsvCheck(name)) {
      this.status.textContent = t('checkImport.delete.failed', { name });
      return;
    }
    this.status.textContent = t('checkImport.delete.done', { name });
    this.kept = getSavedCsvChecks();
    this.setCurrent(this.current === current ? null : this.current);
  }
}

function option(value: string, text: string): HTMLOptionElement {
  return el('option', { text, attrs: { value } }) as HTMLOptionElement;
}
