// SPDX-License-Identifier: MIT
/**
 * Saving a workbook back into the `.xlsx` file it was opened from.
 *
 * Unlike the export, which builds a new file from what the app knows, this
 * writes the changed cells, their looks, comments, rules and filters, and how
 * the worksheets are shown into the file itself and keeps every other byte of
 * it: pivot tables, macros and whatever else the app does not show
 * stay as they were. Beside that, only the stored results of formulas that
 * read the changed cells change, and the workbook asks to be recalculated when
 * it is opened.
 *
 * When rows, columns or worksheets were inserted, deleted, moved or renamed,
 * everything in the file that names cells is first changed to name the same
 * ones where they are now (`xlsx/rearrange.ts`).
 *
 * Changes a file cannot be given this way are listed before anything is
 * written ({@link XlsxEdit.losses}).
 */
import type { HistoryEntry } from '../../workbook/history';
import type { RsfDocument } from '../../rsf/document';
import type { Worksheet } from '../../workbook/worksheet';
import { formatValue, isFormula } from '../../formula';
import type { XlsxImportResult } from './import';
import { changesResults } from './changed-results';
import {
  type BaseSheet,
  type CellMap,
  cellsEdit,
  collectEdits,
  type Collected,
  heldNow,
  setCell,
  type SheetEdit,
  type SheetShown,
} from './edit-collect';
import { EditWriter, type HeldCells } from './write/edit';
import {
  isXlsxEditBlock,
  LossLog,
  XLSX_EDIT_LOSSES,
  XLSX_IMPORT_LOSSES,
  type XlsxEditLossKind,
  type XlsxLoss,
} from './losses';
import type { ObjectPlaces } from './patch/drawing';
import type { DrawPng } from './patch/object-list';
import { XlsxPackage } from './package';
import { PackagePatch } from './patch/package';
import { type Rearranged, rearrange } from './rearrange';
import { usualColumnWidth } from './sheet/geometry';
import { isReshaped, tablesNowOn } from './table-changes';
import { type Book, readBook } from './read/workbook';
import { fileSheetNames } from './write/workbook';
import { canPatchZip } from './patch/zip';

/** The file a workbook was opened from or last saved into. */
export interface XlsxOriginal {
  readonly bytes: Uint8Array;
  /** The worksheets as the file has them, in order. */
  readonly sheets: readonly BaseSheet[];
  /** Whether the file has formulas, those the app shows only the results of included. */
  readonly formulas: boolean;
  readonly held: HeldCells;
}

/** What saving would do. */
export interface XlsxEdit {
  /** Changes that would not be written, or not as the app shows them. */
  losses: XlsxLoss<XlsxEditLossKind>[];
  /** False when a change stands in the way of writing any (a part of merged cells moved away from the rest). */
  possible: boolean;
  /** The file with the changes, to be saved and then changed again; null when it cannot be written. */
  write(): Promise<XlsxOriginal | null>;
}

/**
 * The worksheets a file has that `doc` is saved into; `shown` is how those of
 * `doc` are shown, and `places` where the objects of these are in the file.
 */
const baseOf = (
  doc: RsfDocument,
  sheets: readonly Worksheet[],
  shown: readonly SheetShown[],
  places: ReadonlyArray<ObjectPlaces | undefined>,
): BaseSheet[] =>
  sheets.map((sheet, i) => ({
    id: sheet.id,
    name: sheet.name,
    rows: sheet.rowCount,
    cols: sheet.columnCount,
    locked: sheet.locked,
    background: sheet.background,
    shown: shown[doc.sheets.indexOf(sheet)],
    hiddenRows: sheet.hiddenRows,
    hiddenCols: sheet.hiddenCols,
    hidden: sheet.hidden,
    rowGroups: sheet.rowGroups,
    colGroups: sheet.colGroups,
    places: places[i] ?? new Map(),
  }));

/** `original` when its worksheets are shown as `shown` before the user has changed anything. */
export const shownAs = (original: XlsxOriginal, shown: readonly SheetShown[]): XlsxOriginal => ({
  ...original,
  sheets: original.sheets.map((sheet, i) => ({ ...sheet, shown: shown[i] })),
});

type ReadXlsx = Pick<Extract<XlsxImportResult, { ok: true }>, 'doc' | 'losses' | 'places'>;

const hasFormulas = (doc: RsfDocument): boolean => doc.countWorkbookFormulaCells() > 0;

/**
 * `bytes` as the file that `read`, just read from it, can be saved back into, or
 * null when only a new file can be made of it: one with a digital signature
 * (any change breaks it), and an archive that cannot be changed in parts.
 * `shown` is how each worksheet is shown.
 */
export function editableXlsx(
  bytes: Uint8Array,
  { doc, losses, places }: ReadXlsx,
  shown: readonly SheetShown[],
): XlsxOriginal | null {
  const pack = canPatchZip(bytes) ? XlsxPackage.open(bytes) : null;
  const book = pack && readBook(pack, new LossLog(XLSX_IMPORT_LOSSES));
  if (
    !pack ||
    !book ||
    typeof book === 'string' ||
    book.sheets.length !== doc.sheets.length ||
    pack.hasUnder('_xmlsignatures/')
  ) {
    return null;
  }
  const formulas = hasFormulas(doc) || losses.some(({ kind }) => kind.startsWith('formula'));
  return { bytes, sheets: baseOf(doc, doc.sheets, shown, places), formulas, held: new Map() };
}

/**
 * Work out how `doc` is saved into `original`. `entries` are the changes made
 * since, from the undo history, and `shown` is how each worksheet is shown
 * now. `toPng` draws pictures of the types the format does not have. Null when
 * the file cannot be written.
 */
export async function planXlsxEdit(
  original: XlsxOriginal,
  doc: RsfDocument,
  entries: readonly HistoryEntry[],
  shown: readonly SheetShown[],
  toPng: DrawPng = () => Promise.resolve(null),
): Promise<XlsxEdit | null> {
  const log = new LossLog(XLSX_EDIT_LOSSES);
  const collected = collectEdits(doc, original.sheets, entries, shown, log);
  const { edits } = collected;
  const sheets = collected.sheets.map(({ sheet }) => sheet);
  const formulas = original.formulas || hasFormulas(doc);
  const places = collected.sheets.map(({ from }) =>
    from === null ? undefined : original.sheets[from].places,
  );
  const saved = (bytes: Uint8Array, held: HeldCells, moved?: EditWriter['places']): XlsxOriginal => ({
    bytes,
    sheets: baseOf(
      doc,
      sheets,
      shown,
      places.map((own, i) => moved?.get(sheets[i]) ?? own),
    ),
    formulas,
    held,
  });
  const moves =
    isMoved(collected, original.sheets) ||
    collected.sheets.some(({ from, tables }) => from !== null && tables.changes.some(isReshaped));
  const isHidden = ({ sheet, from }: Collected['sheets'][number]): boolean =>
    sheet.hidden !== (from !== null && original.sheets[from].hidden);
  const renamed = entries.some(({ ops }) => ops.some(({ type }) => type === 'names'));
  if (edits.size === 0 && !moves && !renamed && !collected.sheets.some(isHidden)) {
    const same = saved(original.bytes, original.held);
    return { losses: log.list(), possible: true, write: () => Promise.resolve(same) };
  }
  const pack = XlsxPackage.open(original.bytes);
  if (!pack) {
    return null;
  }
  const patch = new PackagePatch(pack);
  const moved = moves ? await moveParts(patch, doc, original.sheets, collected, log) : null;
  if (log.list().some(({ kind }) => isXlsxEditBlock(kind))) {
    return { losses: log.list(), possible: false, write: () => Promise.resolve(null) };
  }
  if (moves && !moved) {
    return null;
  }
  const held = moves ? heldNow(original.held, collected) : original.held;
  const retyped = moves || renamed || changesResults(doc, edits);
  if (retyped) {
    addHeld(edits, sheets, held);
  }
  const writer = EditWriter.open(original.bytes, patch, doc, sheets, log, formulas, held, moved, toPng);
  if (!writer || !(await writer.plan(edits))) {
    return null;
  }
  if (retyped) {
    writer.followCharts(places);
  }
  return {
    losses: log.list(),
    possible: true,
    write: async () => {
      const bytes = await writer.write();
      return bytes && saved(bytes, retyped ? writer.held : held, writer.places);
    },
  };
}

/** Whether the worksheets, or rows or columns on one, are not where the file has them. */
const isMoved = ({ sheets }: Collected, base: readonly BaseSheet[]): boolean =>
  sheets.length !== base.length ||
  sheets.some(
    ({ sheet, from, steps }, i) =>
      from !== i || sheet.name !== base[i].name || steps.rows.length > 0 || steps.cols.length > 0,
  );

/** Have the parts of the file name the cells and worksheets where they are now; null when that cannot be done. */
async function moveParts(
  patch: PackagePatch,
  doc: RsfDocument,
  base: readonly BaseSheet[],
  { sheets, edits }: Collected,
  log: LossLog<XlsxEditLossKind>,
): Promise<Rearranged | null> {
  const book = readBook(patch.base, new LossLog(XLSX_IMPORT_LOSSES));
  if (typeof book === 'string' || book.sheets.length !== base.length) {
    return null;
  }
  const names = namesInFile(sheets, base, book, patch.base);
  sheets.forEach(({ sheet, from }, i) => {
    if (names[i] !== sheet.name && (from === null || names[i] !== book.sheets[from].fileName)) {
      log.add('sheetName', sheet.name);
    }
  });
  const places = sheets.map(({ sheet, from, steps, tables }, i) => ({
    ...{ from, steps, name: names[i], tables: tablesNowOn(sheet, doc, tables) },
    remerged: edits.get(sheet)?.features?.merges && from !== null ? base[from] : undefined,
  }));
  return rearrange(
    patch,
    book,
    places,
    {
      textAt: (place, row, col) => {
        const { sheet } = sheets[place];
        const input = sheet.getValue(row, col);
        return isFormula(input) ? formatValue(doc.evaluateInSheet(sheet, row, col)) : input;
      },
      columnName: doc.displayLanguage === 'ja' ? '列' : 'Column',
      columnWidth: () => usualColumnWidth(patch.base, book, doc.displayLanguage),
    },
    (kind, place, row, col) =>
      log.add(kind, typeof place === 'string' ? place : sheets[place].sheet.name, row, col),
    (place, row, col) => log.add('table', sheets[place].sheet.name, row, col),
  );
}

/** The names of `sheets` in the file: the ones they have there, and for new and renamed ones the app's as far as it allows them. */
function namesInFile(
  sheets: Collected['sheets'],
  base: readonly BaseSheet[],
  book: Book,
  pack: XlsxPackage,
): string[] {
  const kept = sheets.map(({ sheet, from }) =>
    from !== null && base[from].name === sheet.name ? book.sheets[from].fileName : null,
  );
  const all = pack.xml(book.path)?.children.find(({ name }) => name === 'sheets')?.children ?? [];
  const worksheets = new Set(book.sheets.map(({ index }) => index));
  const others = all.flatMap(({ attrs }, i) => (worksheets.has(i) ? [] : (attrs.name ?? [])));
  const taken = [...kept.filter((name) => name !== null), ...others];
  const changed = sheets.filter((_, i) => kept[i] === null).map(({ sheet }) => sheet.name);
  const made = fileSheetNames(changed, taken);
  return kept.map((name) => name ?? made.shift()!);
}

/** Another value may give the formulas the file has only the results of another one: they are written again. */
function addHeld(edits: Map<Worksheet, SheetEdit>, sheets: readonly Worksheet[], held: HeldCells): void {
  for (const sheet of sheets) {
    const known = edits.get(sheet);
    const cells: CellMap<string> = known?.cells ?? new Map<number, Map<number, string>>();
    for (const [row, line] of held.get(sheet.id) ?? []) {
      for (const [col, input] of line) {
        if (sheet.getValue(row, col) === input) {
          setCell(cells, row, col, input);
        }
      }
    }
    if (!known && cells.size > 0) {
      edits.set(sheet, cellsEdit(cells));
    }
  }
}
