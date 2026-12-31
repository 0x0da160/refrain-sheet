// SPDX-License-Identifier: MIT
/**
 * The open files across a reload of the page. An update of the hosted build
 * reloads it: the page packs every open tab, and the reloaded one opens the
 * files again as they were shown (`src/app/offline-support.ts` carries them
 * over). Only a tab with nothing unsaved can be packed, because what is packed
 * is its file: the undo history does not come along.
 */
import { isCsv, isWorkbook } from '../../core/editor-document';
import { sameFileStamp } from '../file-access';
import type { AppState, Tab } from '../state';
import { keepSortFilter } from '../state/after-save';
import type { UiPort } from '../ports/ui-port';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { FileIoCommands } from './file-io';
import type { OpenChoice } from './file-open';
import { encodeRsfTabBytes } from './rsf-io';

/** What {@link PackedTab} looks like. Raised when it changes, so that a version never reads what it does not know. */
const SHAPE = 1;

/** One open tab, in values the browser can copy to a worker and back. */
interface PackedTab {
  shape: typeof SHAPE;
  kind: OpenChoice;
  /** The file as it was read or last saved. The browser reads the user's own file only when it is opened again. */
  file: Blob;
  /** The tab was the one shown. */
  active: boolean;
  /** What the tab is again as soon as it is open. */
  tab: Pick<
    Tab,
    | 'name'
    | 'handle'
    | 'diskStamp'
    | 'drive'
    | 'readOnly'
    | 'neverSaved'
    | 'colWidths'
    | 'zoom'
    | 'wrapCells'
    | 'freeze'
    | 'selection'
    | 'anchor'
    | 'selectionKind'
    | 'lastSave'
    | 'isUnconfirmed'
  >;
  /** The position of the worksheet shown, in a workbook. */
  sheet: number | null;
  /** How a CSV table is read and shown. */
  table: Pick<LosslessDocument, 'encoding' | 'delimiter' | 'filter' | 'sort'> | null;
}

/** Every open file, for {@link openAgain}. Throws when one of them cannot be packed. */
export async function packOpenFiles(ui: UiPort, state: AppState): Promise<unknown[]> {
  const packed: PackedTab[] = [];
  for (const tab of state.tabs) {
    packed.push(await pack(ui, tab, tab === state.activeTab));
  }
  return packed;
}

async function pack(ui: UiPort, tab: Tab, active: boolean): Promise<PackedTab> {
  const { doc, name, handle, diskStamp, drive, readOnly, neverSaved, isUnconfirmed } = tab;
  const { colWidths, zoom, wrapCells, freeze, selection, anchor, selectionKind, lastSave } = tab;
  return {
    shape: SHAPE,
    kind: kindOf(tab),
    file: await savedFile(ui, tab),
    active,
    tab: {
      ...{ name, handle, diskStamp, drive, readOnly, neverSaved, isUnconfirmed },
      ...{ colWidths, zoom, wrapCells, freeze, selection, anchor, selectionKind, lastSave },
    },
    sheet: isWorkbook(doc) ? doc.sheets.indexOf(doc.activeSheet) : null,
    table: isCsv(doc)
      ? { encoding: doc.encoding, delimiter: doc.delimiter, filter: doc.filter, sort: doc.sort }
      : null,
  };
}

/** The kind that opens the tab's file as the tab shows it. */
function kindOf(tab: Tab): OpenChoice {
  if (tab.xlsx) {
    return 'xlsx';
  }
  if (tab.textFile) {
    return tab.textFile.kind;
  }
  const { doc } = tab;
  if (!isCsv(doc)) {
    return 'rsf';
  }
  return doc.jsonl === null ? 'csv' : doc.jsonl.format === 'json' ? 'jsonTable' : 'jsonl';
}

/**
 * The tab's file: the one on disk while it is still what the tab shows, which
 * takes no memory, or else what the tab holds of it.
 */
async function savedFile(ui: UiPort, tab: Tab): Promise<Blob> {
  const { handle, diskStamp } = tab;
  if (handle && diskStamp) {
    const file = await handle.getFile().catch(() => null);
    if (file && sameFileStamp(file, diskStamp)) {
      return file;
    }
  }
  const bytes = await heldBytes(ui, tab);
  if (!bytes) {
    throw new Error(`${tab.name} could not be packed`);
  }
  return new Blob([bytes as Uint8Array<ArrayBuffer>]);
}

function heldBytes(ui: UiPort, tab: Tab): Uint8Array | null | Promise<Uint8Array | null> {
  if (tab.xlsx) {
    const { original, encryption } = tab.xlsx;
    return encryption ? encryption.seal(original.bytes) : original.bytes;
  }
  if (tab.textFile) {
    return tab.textFile.savedBytes;
  }
  return isCsv(tab.doc) ? tab.doc.bytes : encodeRsfTabBytes(ui, tab);
}

/**
 * Opens the files {@link packOpenFiles} packed, in this version of the app or
 * the one before it. What opening them said the first time is not said again;
 * only the password of an encrypted file is asked for again. Returns how many
 * of them are open.
 */
export async function openAgain(
  ui: UiPort,
  state: AppState,
  dom: Document,
  packed: readonly unknown[],
): Promise<number> {
  const quiet: UiPort = {
    ...ui,
    notify: () => undefined,
    showMessage: async () => undefined,
    showLossReport: async () => undefined,
    confirmValidation: async () => true,
  };
  const { opening } = new FileIoCommands(
    state,
    quiet,
    dom,
    () => null,
    () => null,
    async () => false,
  );
  let opened = 0;
  let shown: Tab | null = null;
  for (const entry of packed) {
    if (!isPackedTab(entry)) {
      continue;
    }
    const before = new Set(state.tabs);
    const { name, handle, diskStamp } = entry.tab;
    try {
      const bytes = new Uint8Array(await entry.file.arrayBuffer());
      const stamp = diskStamp ?? undefined;
      await opening.openAs({ name, bytes, handle, size: bytes.length, stamp }, entry.kind);
      const tab = state.tabs.find((candidate) => !before.has(candidate));
      if (tab) {
        opened += 1;
        shown = entry.active ? tab : shown;
        showAsBefore(state, tab, entry);
      }
    } catch (err) {
      console.error(err); // above all a file that was changed on disk, or removed, since
    }
  }
  if (shown) {
    state.activateTab(shown.id);
  }
  return opened;
}

function isPackedTab(value: unknown): value is PackedTab {
  const entry = value as Partial<PackedTab> | null;
  return entry?.shape === SHAPE && entry.file instanceof Blob;
}

/** Gives the newly opened `tab` what it had before the reload besides its file. */
function showAsBefore(state: AppState, tab: Tab, { tab: was, sheet, table }: PackedTab): void {
  if (table && isCsv(tab.doc)) {
    const { encoding, delimiter } = table;
    if (tab.doc.encoding !== encoding || tab.doc.delimiter !== delimiter) {
      state.setBaseline(tab, tab.doc.reinterpret({ encoding, delimiter }));
    }
    keepSortFilter(table, tab.doc);
  }
  if (sheet !== null && isWorkbook(tab.doc) && tab.doc.sheets[sheet]) {
    state.setActiveSheet(tab, tab.doc.sheets[sheet].id);
  }
  Object.assign(tab, was);
  state.clampSelection(tab);
  state.emit('tabs');
}
