// SPDX-License-Identifier: MIT
/**
 * What File > Check Before Sending… says of a file: one thing to look at
 * after another, each with how it stands and what opens it. The panel that
 * shows them is `check-panel.ts`.
 */
import type { CommandId } from '../app/commands';
import { t } from '../app/i18n';
import { headingOf } from '../app/state/heading-row';
import type { Tab } from '../app/state';
import { CHAR_ISSUE_KINDS } from '../core/csv/char-check';
import type { LosslessDocument } from '../core/csv/lossless-document';
import { lookThroughCsv, type CsvOverview } from '../core/csv/overview';
import { validateDocument } from '../core/csv/validation';
import { VALUE_CHANGE_KINDS, type ValueChangeKind } from '../core/csv/value-changes';
import { isCsv, isDelimitedFile, type EditorDocument } from '../core/editor-document';
import type { PacedWork } from '../core/paced-work';
import { lookThroughWorkbook, type WorkbookOverview } from '../core/workbook/overview';
import type { Worksheet } from '../core/workbook/worksheet';
import type { ImportCheckStatus } from './dialogs/csv/changes';
import { editsText } from './status-bar/items';

/**
 * How a thing stands: nothing to look at, something that is worth a look,
 * something to know, or something that only the user can start.
 */
export type CheckTone = 'clear' | 'found' | 'note' | 'open';

export interface CheckFinding {
  id: string;
  /** Null while it is being looked at. */
  tone: CheckTone | null;
  name: string;
  amount: string;
  detail: string;
  /** Opens what it is about. */
  open: (() => void) | null;
}

/** What one look through a file found. Empty until then. */
export interface Seen {
  csv?: CsvOverview;
  book?: WorkbookOverview;
}

/** What the findings lead to. */
export interface CheckLinks {
  canRun(id: CommandId): boolean;
  run(id: CommandId): void;
  /** What Check Import knows of the file, or null while no check sheet is chosen. */
  importStatus(): ImportCheckStatus | null;
  showProblems(): void;
  nextUnreadable(): void;
  showBrokenCells(): void;
  showComments(): void;
  showNotCarried(): void;
  goToHidden(sheet: Worksheet): void;
}

/** Look through all of `doc`. */
export function* lookThrough(doc: EditorDocument): PacedWork<Seen> {
  return isCsv(doc)
    ? { csv: yield* lookThroughCsv(doc, (headingOf(doc)?.row ?? doc.leadingNoteRows - 1) + 1) }
    : { book: yield* lookThroughWorkbook(doc) };
}

const number = (n: number): string => n.toLocaleString('en-US');
const joined = (parts: readonly string[]): string => parts.join(t('panel.checkChars.listSeparator'));

/** `names` with how many there are of each, those there are none of left out. */
function countsText(names: ReadonlyArray<readonly [name: string, n: number]>): string {
  return joined(
    names
      .filter(([, n]) => n > 0)
      .map(([kind, n]) => t('panel.checkChars.kindCount', { kind, n: number(n) })),
  );
}

/** Something that is `found` `n` times, or not at all. Null while it is being looked at. */
function counted(
  { id, name, open }: { id: string; name: string; open: () => void },
  n: number | null,
  found: () => string,
  none: string,
  isMore = false,
): CheckFinding {
  if (n === null) {
    return { id, name, tone: null, amount: '', detail: '', open: null };
  }
  return n === 0
    ? { id, name, tone: 'clear', amount: '', detail: none, open }
    : { id, name, tone: 'found', amount: isMore ? `${number(n)}+` : number(n), detail: found(), open };
}

/** What saving the file changes in it. */
function changesFinding(tab: Tab, links: CheckLinks): CheckFinding {
  const { doc } = tab;
  const command = isCsv(doc) ? 'file.reviewChanges' : 'file.compareSaved';
  const isNew = tab.neverSaved || (tab.fileSize === null && tab.handle === null && tab.drive === null);
  const edits = isCsv(doc) ? editsText(doc) : '';
  return {
    id: 'changes',
    name: t('check.changes'),
    tone: doc.isDirty || isNew ? 'note' : 'clear',
    amount: '',
    detail: isNew
      ? t('check.changes.unsaved')
      : edits || t(doc.isDirty ? 'check.changes.some' : 'check.changes.none'),
    open: links.canRun(command) ? () => links.run(command) : null,
  };
}

/** What was looked at against a check sheet, the rules of where the file goes. */
function importFinding(links: CheckLinks): CheckFinding {
  const status = links.importStatus();
  const own = {
    id: 'import',
    name: t('panel.checkImport.title'),
    amount: '',
    open: () => links.run('data.checkImport'),
  };
  if (!status) {
    return { ...own, tone: 'open', detail: t('check.import.start') };
  }
  if (status.state !== 'checked') {
    return { ...own, tone: 'open', detail: t(`csvChanges.check.${status.state}`, { sheet: status.sheet }) };
  }
  const { sheet, rules, cells } = status;
  if (rules === 0) {
    return { ...own, tone: 'clear', detail: t('csvChanges.check.passed', { sheet }) };
  }
  const key = cells > 0 ? 'csvChanges.check.failedCells' : 'csvChanges.check.failed';
  return { ...own, tone: 'found', amount: number(rules), detail: t(key, { sheet, rules, cells }) };
}

const compareFinding = (links: CheckLinks): CheckFinding => ({
  id: 'compare',
  name: t('check.compare'),
  tone: 'open',
  amount: '',
  detail: t('check.compare.start'),
  open: () => links.run('data.compareDiff'),
});

/** What the file has that cannot be read, or is no table as it should be. */
function shapeFindings(doc: LosslessDocument, links: CheckLinks): CheckFinding[] {
  const { counts, diagnostics } = validateDocument(doc);
  const kinds = Object.entries(counts).map(([type, n]) => [t(`diag.${type}`), n] as const);
  const own = { id: 'structure', name: t('check.structure'), open: () => links.showProblems() };
  const shape = counted(own, diagnostics.length, () => countsText(kinds), t('check.structure.none'));
  return [
    // Nothing to open where there is nothing to list.
    diagnostics.length > 0 ? shape : { ...shape, open: null },
    ...(doc.hasUndecodableAnywhere()
      ? [
          {
            ...({ id: 'unreadable', tone: 'found', amount: '' } as const),
            ...{ name: t('check.unreadable'), detail: t('check.unreadable.next') },
            open: () => links.nextUnreadable(),
          },
        ]
      : []),
  ];
}

/** The values that a spreadsheet reads anew. Dates that stay the same day are good to know, and no more than that. */
function valuesFinding(seen: CsvOverview | null, links: CheckLinks): CheckFinding {
  const count = (kinds: readonly ValueChangeKind[]): number => seen?.values.count(kinds, null) ?? 0;
  const all = count(VALUE_CHANGE_KINDS);
  const finding = counted(
    {
      ...{ id: 'values', name: t('panel.valueChanges.title') },
      open: () => links.run('data.checkValueChanges'),
    },
    seen && all,
    () => countsText(VALUE_CHANGE_KINDS.map((kind) => [t(`check.value.${kind}`), count([kind])])),
    t('check.values.none'),
  );
  return all > 0 && count(['fullDate']) === all ? { ...finding, tone: 'note' } : finding;
}

function csvFindings(
  tab: Tab,
  doc: LosslessDocument,
  seen: CsvOverview | null,
  links: CheckLinks,
): CheckFinding[] {
  const opens = (id: CommandId) => () => links.run(id);
  const characters = counted(
    { id: 'characters', name: t('check.characters'), open: opens('data.checkCharacters') },
    seen && seen.characters.select(CHAR_ISSUE_KINDS).count,
    () =>
      countsText(
        CHAR_ISSUE_KINDS.map((kind) => [t(`panel.checkChars.kind.${kind}`), seen!.characters.count(kind)]),
      ),
    t('check.characters.none'),
  );
  const duplicates = counted(
    { id: 'duplicates', name: t('check.duplicates'), open: opens('sheet.removeDuplicateRows') },
    seen && seen.duplicates,
    () => t('check.duplicates.found'),
    t('check.duplicates.none'),
  );
  const isDelimited = isDelimitedFile(doc);
  return [
    changesFinding(tab, links),
    ...(isDelimited ? shapeFindings(doc, links) : []),
    characters,
    ...(isDelimited ? [valuesFinding(seen, links)] : []),
    duplicates,
    ...(isDelimited ? [importFinding(links)] : []),
    compareFinding(links),
  ];
}

/** What is in the file but not in sight. */
function hiddenFindings(seen: WorkbookOverview | null, links: CheckLinks): CheckFinding[] {
  const lines = seen ? seen.hiddenRows + seen.hiddenCols : 0;
  const sheet = seen?.hidesLines;
  const found = [
    counted(
      { id: 'hiddenSheets', name: t('check.hiddenSheets'), open: () => links.run('worksheet.showHidden') },
      seen?.hiddenSheets ?? 0,
      () => t('check.hiddenSheets.found'),
      '',
    ),
    {
      ...counted(
        { id: 'hiddenLines', name: t('check.hiddenLines'), open: () => sheet && links.goToHidden(sheet) },
        lines,
        () =>
          t('check.hiddenLines.found', { rows: number(seen!.hiddenRows), cols: number(seen!.hiddenCols) }),
        '',
      ),
      // Those on a hidden sheet are only reached once it is shown.
      ...(sheet ? {} : { open: null }),
    },
  ].filter(({ tone }) => tone === 'found');
  if (found.length > 0) {
    return found;
  }
  const own = { id: 'hidden', name: t('check.hidden'), open: () => undefined };
  return [{ ...counted(own, seen && 0, () => '', t('check.hidden.none')), open: null }];
}

function workbookFindings(tab: Tab, seen: WorkbookOverview | null, links: CheckLinks): CheckFinding[] {
  const cells = counted(
    { id: 'cells', name: t('check.cells'), open: () => links.showBrokenCells() },
    seen && seen.cells.errors + seen.cells.broken,
    () =>
      countsText([
        [t('check.cells.errors'), seen!.cells.errors],
        [t('check.cells.broken'), seen!.cells.broken],
      ]),
    t('check.cells.none'),
    seen?.cells.isMore,
  );
  const comments = counted(
    { id: 'comments', name: t('panel.comments.title'), open: () => links.showComments() },
    seen && seen.comments,
    () => t('check.comments.found'),
    t('panel.comments.empty'),
  );
  const notCarried = tab.xlsx?.notCarried.length ?? 0;
  return [
    changesFinding(tab, links),
    cells,
    ...hiddenFindings(seen, links),
    { ...comments, ...(comments.tone === 'clear' ? { open: null } : {}) },
    ...(notCarried > 0
      ? [
          {
            ...({ id: 'notCarried', tone: 'note', amount: number(notCarried) } as const),
            ...{ name: t('check.notCarried'), detail: t('check.notCarried.found') },
            open: () => links.showNotCarried(),
          },
        ]
      : []),
    compareFinding(links),
  ];
}

/** What there is to say of `tab`'s file, in the order it is shown. */
export const findingsOf = (tab: Tab, seen: Seen, links: CheckLinks): CheckFinding[] =>
  isCsv(tab.doc)
    ? csvFindings(tab, tab.doc, seen.csv ?? null, links)
    : workbookFindings(tab, seen.book ?? null, links);
