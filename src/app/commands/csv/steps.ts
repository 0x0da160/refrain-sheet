// SPDX-License-Identifier: MIT
/**
 * Saved steps on an open CSV file (knowledge/formats/csv-steps.md): Data >
 * Clean Up Values > Save as Steps… and Run Steps….
 *
 * Saving picks from the steps done to the file (`../../csv-step-log.ts`) and
 * keeps them on this device (`../../saved-csv-steps.ts`) or writes a steps
 * file. A steps file read back is untrusted data: anything it holds that
 * this version does not know refuses the whole file, and nothing in it runs
 * until the user has seen every step and matched every column.
 *
 * Running plans the steps first, without touching the document
 * (`src/core/csv/steps-plan.ts`), and then applies them as one history
 * entry: the cell changes, then the row deletion. One Undo undoes the whole
 * run, a step the file refuses leaves the file as it was, and a save
 * rewrites only the changed fields and drops only the deleted rows, as when
 * the tools run one by one.
 *
 * A run is refused while a filter or a sort is on: the tools leave the rows
 * a filter hides alone, so the same steps would not do the same thing as
 * last time.
 *
 * Steps saved with the file's headings, a check sheet or save settings are a
 * routine (knowledge/formats/csv-check-sheets.md, decision 9): Run Steps shows
 * first the routine whose headings the file has, and what differs from last
 * time; after the run it offers to save in the routine's settings and opens
 * Check Import with its check sheet.
 */
import type { CsvCheckSheet } from '../../../core/csv/check';
import {
  routineDifferences,
  routineFor,
  routineHeadings,
  saveOptionsFor,
  saveSettingsOf,
  type RoutineFile,
} from '../../../core/csv/routine';
import type { SaveOptions } from '../../../core/csv/serializer';
import { planCsvSteps } from '../../../core/csv/steps-plan';
import {
  CSV_STEPS_MAX_COLUMNS,
  joinSteps,
  lookUpColumns,
  removesLeadingNotes,
  resolveCsvSteps,
  type CsvStep,
  type CsvSteps,
  type ResolvedCsvStep,
} from '../../../core/csv/steps';
import {
  CSV_STEPS_FILE_MAX_BYTES,
  parseCsvStepsFile,
  serializeCsvSteps,
  type CsvStepsFileProblem,
} from '../../../core/csv/steps-file';
import type { LosslessDocument } from '../../../core/csv/lossless-document';
import { isDelimitedFile } from '../../../core/editor-document';
import { columnLabel } from '../../../core/formula';
import type { Operation } from '../../../core/workbook/history';
import { loggedSteps, logStep } from '../../csv-step-log';
import { pickFiles, requestSaveHandle, saveBytes } from '../../file-access';
import { t } from '../../i18n';
import { getSavedCsvChecks } from '../../saved-csv-checks';
import {
  deleteSavedCsvSteps,
  getSavedCsvSteps,
  SAVED_CSV_STEPS_MAX,
  saveCsvSteps,
  savedCsvStepsPersist,
} from '../../saved-csv-steps';
import type { AppState, Tab } from '../../state';
import type {
  CsvStepsRoutineChoice,
  CsvStepsRoutineOptions,
  CsvStepsSaveItem,
  CsvStepsSelection,
  NotifyPort,
  RangeDialogsPort,
} from '../../ports/ui-port';
import { refusesCsvRowDeletion } from './row-deletion';
import { headingsOf, LARGE_OP_CELLS, pct, warnProtectedAndOfferUnlock, withBusyIfLarge } from '../shared';

/** The ending of a steps file's name; it is JSON. */
const CSV_STEPS_FILE_SUFFIX = '.steps.json';

/** A steps file's name for steps called `name`: the characters file systems refuse replaced. */
export function csvStepsFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  return `${base || 'steps'}${CSV_STEPS_FILE_SUFFIX}`;
}

/** `steps` as a steps file would read them back, or null when no steps file holds them. */
function asFileReads(steps: CsvSteps): CsvSteps | null {
  const read = parseCsvStepsFile(serializeCsvSteps(steps));
  return 'steps' in read ? read.steps : null;
}

/** A step's tool, as its menu names it. */
export function stepTitle(step: CsvStep): string {
  switch (step.tool) {
    case 'removeDuplicateRows':
      return t('removeDuplicates.title');
    case 'removeLeadingNotes':
      return t('leadingNotes.title');
    default:
      return t(`cleanUp.${step.tool}.title`);
  }
}

/**
 * The headings `steps` name columns by in `doc`: row 1, or when the steps
 * start with Remove Notes Above Table, the first row after the notes, which
 * is row 1 once that step has run.
 */
function headingsFor(doc: LosslessDocument, steps: CsvSteps): string[] {
  return headingsOf(doc, removesLeadingNotes(steps) ? doc.leadingNoteRows : 0);
}

/** The longest heading a routine keeps (as the steps file reads it). */
const ROUTINE_HEADING_MAX = 1024;

/** `doc` as a routine compares it: its headings as `steps` name them, and how it is saved. */
function routineFile(doc: LosslessDocument, steps: CsvSteps): RoutineFile {
  return {
    headings: headingsFor(doc, steps),
    encoding: doc.encoding,
    hasBom: doc.hasBom,
    lineEndings: doc.lineEndings,
  };
}

/**
 * Row 1's headings as the file was opened (the values before any edit),
 * for a routine to offer itself to the next file with them; null when there
 * are none, or more or longer ones than a steps file holds. Once Remove
 * Notes Above Table has run, row 1 is the row after the notes, as Run Steps
 * reads it on the next file when the steps start with that step.
 */
function openedHeadings(doc: LosslessDocument): string[] | null {
  const fields = doc.rowCount > 0 ? doc.fieldCount(0) : 0;
  const headings = routineHeadings(Array.from({ length: fields }, (_, col) => doc.getOriginalValue(0, col)));
  return headings.length === 0 ||
    headings.length > CSV_STEPS_MAX_COLUMNS ||
    headings.some((heading) => heading.length > ROUTINE_HEADING_MAX)
    ? null
    : headings;
}

/** Why the steps file `name` was not read, for a notice. */
function fileProblemText(problem: CsvStepsFileProblem, name: string): string {
  switch (problem.kind) {
    case 'too-large':
      return t('csvSteps.file.tooLarge', { name });
    case 'not-json':
    case 'not-steps':
      return t('csvSteps.file.notSteps', { name });
    case 'newer-version':
      return t('csvSteps.file.newer', { name });
    case 'invalid':
      return problem.step === null
        ? t('csvSteps.file.invalid', { name })
        : t('csvSteps.file.invalidStep', { name, n: problem.step + 1 });
  }
}

/** What a run did, or why it did nothing. */
export type CsvStepsRunOutcome =
  /** Applied as one history entry; per step, the cells changed or the rows deleted. */
  | { ok: true; counts: number[] }
  | {
      ok: false;
      /**
       * `not-csv`: the tab is not a CSV file. `filtered`, `sorted`: a filter or
       * a sort is on. `unsaved`: rows cannot be deleted from a file never
       * saved this way. `protected`: the user kept the file protected.
       * `refused`: the file cannot delete the rows `step` would (the notice
       * says why). `too-slow`: the pattern of `step` takes too long to match
       * some value. `nothing`: no step changes anything. `stopped`: the file
       * changed while the steps were planned. `not-applied`: a write guard
       * turned the result down.
       */
      reason:
        | 'not-csv'
        | 'filtered'
        | 'sorted'
        | 'unsaved'
        | 'protected'
        | 'refused'
        | 'too-slow'
        | 'nothing'
        | 'stopped'
        | 'not-applied';
      step?: number;
    };

/** What a routine does after a run on an open file, bound by the command catalog. */
export interface CsvStepsFollowUp {
  /** Save the tab with these options, as File > Save with Options… saves. */
  save(tab: Tab, options: SaveOptions): Promise<boolean>;
  /** Open Check Import with this check sheet. */
  check(sheet: CsvCheckSheet): void;
}

/** Read a steps file the user picks: its steps, or null (cancelled, or not read, with a notice saying why). */
export async function readStepsFile(dom: Document, ui: NotifyPort): Promise<CsvSteps | null> {
  let files;
  try {
    files = await pickFiles(dom, CSV_STEPS_FILE_MAX_BYTES, '.json,application/json');
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
  const file = files[0];
  if (!file) {
    return null;
  }
  let text: string | null = null;
  if (!file.tooLarge) {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
    } catch {
      text = null;
    }
  }
  const read: ReturnType<typeof parseCsvStepsFile> = file.tooLarge
    ? { problem: { kind: 'too-large' } }
    : text === null
      ? { problem: { kind: 'not-steps' } }
      : parseCsvStepsFile(text);
  if ('problem' in read) {
    ui.notify(fileProblemText(read.problem, file.name), 'error');
    return null;
  }
  return read.steps;
}

export class CsvStepsCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly dom: Document,
    private readonly followUp: CsvStepsFollowUp | null = null,
  ) {}

  /**
   * Save as Steps…: pick from the steps done to `tab`'s CSV file and keep
   * them on this device or save them as a steps file. Resolves true when
   * they were kept or written.
   */
  async save(tab: Tab): Promise<boolean> {
    if (!isDelimitedFile(tab.doc)) {
      return false;
    }
    const logged = loggedSteps(tab);
    if (logged.length === 0) {
      this.ui.notify(t('csvSteps.save.nothing'), 'info');
      return false;
    }
    const items: CsvStepsSaveItem[] = logged.map(({ step, headerRow, unsavable }) => ({
      step,
      headerRow,
      unsavable: unsavable ?? (asFileReads({ name: 'steps', headerRow, steps: [step] }) ? null : 'tooLarge'),
    }));
    const doc = tab.doc;
    const routine: CsvStepsRoutineOptions = {
      headings: openedHeadings(doc),
      checkSheets: getSavedCsvChecks().map((sheet) => sheet.name),
      save: saveSettingsOf(routineFile(doc, { name: '', headerRow: true, steps: [] })),
    };
    const choice = await this.ui.chooseCsvStepsToSave({
      items,
      defaultName: tab.name.replace(/\.[^.]*$/, ''),
      savedNames: getSavedCsvSteps().map((set) => set.name),
      keptOnDevice: savedCsvStepsPersist(),
      routine,
    });
    if (!choice) {
      return false;
    }
    const picked = choice.picks.map((index) => items[index]);
    if (picked.some((item) => item === undefined || item.unsavable !== null)) {
      return false;
    }
    const joined = joinSteps(picked);
    if ('problem' in joined) {
      return false;
    }
    const { headerRow } = joined;
    const parts = choice.routine ? this.routineParts(choice.routine, routine, choice.name, headerRow) : {};
    if (!parts) {
      return false;
    }
    const steps = asFileReads({
      name: choice.name,
      headerRow,
      steps: picked.map((item) => item.step),
      ...parts,
    });
    if (!steps) {
      this.ui.notify(t('csvSteps.save.tooLarge'), 'error');
      return false;
    }
    return choice.to === 'device' ? this.keep(steps) : this.saveToFile(steps);
  }

  /**
   * What the user chose to keep with the steps, as the parts of a routine,
   * or null after saying why it cannot be kept: the check sheet is gone from
   * this device, or reads row 1 differently from the steps.
   */
  private routineParts(
    choice: CsvStepsRoutineChoice,
    options: CsvStepsRoutineOptions,
    name: string,
    headerRow: boolean,
  ): Pick<CsvSteps, 'match' | 'check' | 'save'> | null {
    const parts: Pick<CsvSteps, 'match' | 'check' | 'save'> = {};
    // Headings name row 1, so steps that treat row 1 as values keep none.
    if (choice.match && headerRow && options.headings) {
      parts.match = { headings: options.headings };
    }
    if (choice.check !== null) {
      const sheet = getSavedCsvChecks().find((kept) => kept.name === choice.check);
      if (!sheet) {
        this.ui.notify(t('csvSteps.save.checkGone', { name: choice.check }), 'error');
        return null;
      }
      if (sheet.headerRow !== headerRow) {
        this.ui.notify(t('csvSteps.save.checkFirstRow', { name: sheet.name }), 'error');
        return null;
      }
      // The steps file holds the rules: the check sheet is named as the routine.
      parts.check = { ...sheet, name };
    }
    if (choice.save) {
      parts.save = choice.save;
    }
    return parts;
  }

  /**
   * Run Steps…: choose a set kept on this device or read from a steps file,
   * see it in full, match its columns to `tab`'s file, and run it. Resolves
   * with what the run did, or null when nothing was run.
   */
  async open(tab: Tab): Promise<CsvStepsRunOutcome | null> {
    const doc = tab.doc;
    if (!isDelimitedFile(doc)) {
      return null;
    }
    // Asked before the dialog, so no one matches columns for a run that cannot happen.
    if (doc.filter !== null || doc.sort !== null) {
      this.explain({ ok: false, reason: doc.filter !== null ? 'filtered' : 'sorted' });
      return null;
    }
    if (tab.readOnly && !(await warnProtectedAndOfferUnlock(this.ui, this.state, tab, 'book'))) {
      return null;
    }
    let fromFile: CsvSteps | null = null;
    // The routine whose headings the file has is shown first.
    const offered = routineFor(getSavedCsvSteps(), (steps) => headingsFor(doc, steps));
    let selected: CsvStepsSelection | null = offered ? { source: 'device', name: offered.name } : null;
    for (;;) {
      const choice = await this.ui.chooseCsvStepsToRun({
        saved: getSavedCsvSteps(),
        fromFile,
        selected,
        columns: (steps) =>
          headingsFor(doc, steps).map((heading, col) => ({ letter: columnLabel(col), heading })),
        keptOnDevice: savedCsvStepsPersist(),
        lookUp: (steps) => lookUpColumns(steps, headingsFor(doc, steps)),
        differences: (steps) => routineDifferences(steps, routineFile(doc, steps)),
      });
      if (!choice || tab.doc !== doc) {
        return null;
      }
      switch (choice.action) {
        case 'openFile': {
          const read = await this.readStepsFile();
          if (read) {
            fromFile = read;
          }
          selected = read ? { source: 'file' } : choice.selected;
          break;
        }
        case 'saveToFile':
          await this.saveToFile(choice.steps);
          selected = choice.selected;
          break;
        case 'keepOnDevice':
          if (this.keep(choice.steps)) {
            fromFile = null;
            selected = { source: 'device', name: choice.steps.name };
          } else {
            selected = { source: 'file' };
          }
          break;
        case 'delete':
          await this.deleteSaved(choice.name);
          selected = null;
          break;
        case 'run': {
          const resolved = resolveCsvSteps(choice.steps, choice.columns);
          if (!resolved) {
            return null;
          }
          const outcome = await this.run(tab, choice.steps, resolved);
          if (outcome.ok) {
            await this.finish(tab, choice.steps, outcome.counts);
          } else {
            this.explain(outcome, choice.steps);
          }
          return outcome;
        }
      }
    }
  }

  /**
   * After a run: what it did, then for a routine, the save in its settings
   * when the user chooses it and Check Import with its check sheet.
   */
  private async finish(tab: Tab, steps: CsvSteps, counts: number[]): Promise<void> {
    const followUp = this.followUp;
    const save = followUp && steps.save ? steps.save : null;
    const check = followUp && steps.check ? steps.check : null;
    const saveNow = await this.ui.showCsvStepsResult({
      name: steps.name,
      steps: steps.steps,
      counts,
      save,
      check: check !== null,
    });
    if (saveNow && save && followUp) {
      await followUp.save(tab, saveOptionsFor(save));
    }
    if (check && followUp) {
      followUp.check(check);
    }
  }

  /** Keep `steps` on this device and say so. True when they were kept. */
  private keep(steps: CsvSteps): boolean {
    const result = saveCsvSteps(steps);
    if (result === 'full') {
      this.ui.notify(t('csvSteps.keep.full', { max: SAVED_CSV_STEPS_MAX }), 'warn');
      return false;
    }
    if (result === 'failed') {
      this.ui.notify(t('csvSteps.keep.failed', { name: steps.name }), 'error');
      return false;
    }
    this.ui.notify(
      t(result === 'replaced' ? 'csvSteps.keep.replaced' : 'csvSteps.keep.saved', { name: steps.name }),
      'info',
    );
    return true;
  }

  /** Save `steps` as a steps file, where the user picks (or as a download). True when written. */
  private async saveToFile(steps: CsvSteps): Promise<boolean> {
    const name = csvStepsFileName(steps.name);
    const bytes = new TextEncoder().encode(serializeCsvSteps(steps));
    try {
      // Asked for at once: the save picker needs the click that chose to save.
      const handle = await requestSaveHandle(name, 'json');
      const outcome = await saveBytes(this.dom, name, bytes, handle, 'application/json');
      this.ui.notify(
        outcome.mode === 'download'
          ? t('csvSteps.file.downloaded', { name })
          : t('csvSteps.file.saved', { name: outcome.handle?.name ?? name }),
        'info',
      );
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return false;
      }
      this.ui.notify(
        t('csvSteps.file.saveFailed', { name, error: err instanceof Error ? err.message : String(err) }),
        'error',
      );
      return false;
    }
  }

  /** Read a steps file the user picks: its steps, or null (cancelled, or not read, with a notice saying why). */
  private readStepsFile(): Promise<CsvSteps | null> {
    return readStepsFile(this.dom, this.ui);
  }

  /** Remove the set `name` from this device once the user confirms. */
  private async deleteSaved(name: string): Promise<void> {
    const confirmed = await this.ui.confirm(
      t('csvSteps.delete.title', { name }),
      t('csvSteps.delete.message'),
      t('csvSteps.delete.ok'),
      t('csvSteps.delete.cancel'),
    );
    if (!confirmed) {
      return;
    }
    if (deleteSavedCsvSteps(name)) {
      this.ui.notify(t('csvSteps.delete.done', { name }), 'info');
    } else {
      this.ui.notify(t('csvSteps.delete.failed', { name }), 'error');
    }
  }

  /** Say why a run did nothing, when the user did not choose that themselves. */
  private explain(outcome: CsvStepsRunOutcome, steps?: CsvSteps): void {
    if (outcome.ok) {
      return;
    }
    const step = outcome.step !== undefined ? steps?.steps[outcome.step] : undefined;
    const n = (outcome.step ?? 0) + 1;
    switch (outcome.reason) {
      case 'filtered':
        this.ui.notify(t('csvSteps.run.filtered'), 'warn');
        break;
      case 'sorted':
        this.ui.notify(t('csvSteps.run.sorted'), 'warn');
        break;
      case 'unsaved':
        this.ui.notify(t('csvSteps.run.unsaved', { n }), 'warn');
        break;
      case 'refused':
        if (step) {
          this.ui.notify(t('csvSteps.run.refused', { n, step: stepTitle(step) }), 'error');
        }
        break;
      case 'too-slow':
        if (step) {
          this.ui.notify(t('csvSteps.run.tooSlow', { n, step: stepTitle(step) }), 'error');
        }
        break;
      case 'nothing':
        this.ui.notify(t('csvSteps.run.nothing', { name: steps?.name ?? '' }), 'info');
        break;
      case 'stopped':
        this.ui.notify(t('csvSteps.run.stopped'), 'warn');
        break;
      case 'not-csv':
      case 'protected':
      case 'not-applied':
        break;
    }
  }

  /**
   * Run `steps` on `tab`'s CSV file, their columns at the positions
   * `resolved` gives (`resolveCsvSteps`, one per step, in order).
   */
  async run(tab: Tab, steps: CsvSteps, resolved: readonly ResolvedCsvStep[]): Promise<CsvStepsRunOutcome> {
    if (resolved.length !== steps.steps.length) {
      throw new Error('every step needs its columns');
    }
    const doc = tab.doc;
    if (!isDelimitedFile(doc)) {
      return { ok: false, reason: 'not-csv' };
    }
    if (doc.filter !== null) {
      return { ok: false, reason: 'filtered' };
    }
    if (doc.sort !== null) {
      return { ok: false, reason: 'sorted' };
    }
    const firstDeletion = resolved.findIndex((step) => step.kind !== 'cleanUp');
    if (firstDeletion >= 0) {
      // A file never saved rebuilds itself to delete rows, which one entry cannot hold with the edits.
      if (tab.neverSaved) {
        return { ok: false, reason: 'unsaved', step: firstDeletion };
      }
      if (refusesCsvRowDeletion(this.ui, doc, [])) {
        return { ok: false, reason: 'refused', step: firstDeletion };
      }
    }
    // A protected file asks to start editing before the work, not after it.
    if (tab.readOnly && !(await warnProtectedAndOfferUnlock(this.ui, this.state, tab, 'book'))) {
      return { ok: false, reason: 'protected' };
    }
    const revision = doc.revisionCounter;
    const unchanged = (): boolean => tab.doc === doc && doc.revisionCounter === revision;
    const columns = resolved.reduce((sum, step) => sum + ('columns' in step ? step.columns.length : 0), 0);
    const large = doc.rowCount * columns > LARGE_OP_CELLS;
    const label = t('loading.cleanUp');
    const planned = await withBusyIfLarge(large, this.ui, label, () =>
      planCsvSteps(doc, resolved, {
        headerRow: steps.headerRow,
        shouldStop: () => !unchanged(),
        onProgress: large
          ? (done, total) => this.ui.setBusy(`${label} (${pct(done, total)}%)`, pct(done, total))
          : undefined,
      }),
    );
    if (!planned || !unchanged()) {
      return { ok: false, reason: 'stopped' };
    }
    if ('refused' in planned) {
      refusesCsvRowDeletion(this.ui, doc, planned.refused.rows);
      return { ok: false, reason: 'refused', step: planned.refused.step };
    }
    if ('tooSlow' in planned) {
      return { ok: false, reason: 'too-slow', step: planned.tooSlow };
    }
    const { changes, deletion, counts } = planned.plan;
    const ops: Operation[] = [];
    if (changes.length > 0) {
      ops.push({ type: 'cells', changes });
    }
    if (deletion) {
      ops.push({ type: 'csvRows', action: 'delete', records: deletion.records });
    }
    if (ops.length === 0) {
      return { ok: false, reason: 'nothing' };
    }
    const entry = { label: 'history.runSteps', ops };
    if (!this.state.pushEntry(tab, entry)) {
      return { ok: false, reason: 'not-applied' };
    }
    for (const step of steps.steps) {
      logStep(tab, entry, { step, headerRow: steps.headerRow, unsavable: null });
    }
    return { ok: true, counts };
  }
}
