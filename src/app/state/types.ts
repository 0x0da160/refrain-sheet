// SPDX-License-Identifier: MIT
/** The application state's data shapes: tabs, selections, and change events. */
import type { SaveOptions } from '../../core/csv/serializer';
import type { EditorDocument } from '../../core/editor-document';
import type { History } from '../../core/workbook/history';
import type { SavedEdits } from './saved-edits';
import type { FreezePanes } from '../../core/workbook/worksheet';
import type { DriveFile, FileStamp } from '../file-access';
import type { TextFileFormat } from '../../core/interchange/text-file';
import type { RsfEncryptionSession } from '../../core/rsf/encryption';
import type { PrintArea } from '../../core/print-layout';
import type { PivotLink } from '../../core/pivot';
import type { XlsxOriginal } from '../../core/interchange/xlsx/edit';
import type { XlsxEncryption } from '../../core/interchange/xlsx/encrypted/file';
import type {
  XlsxEditLossKind,
  XlsxFileOnlyKind,
  XlsxImportLossKind,
  XlsxLoss,
} from '../../core/interchange/xlsx/losses';

export interface Selection {
  row: number;
  col: number;
}

/**
 * How the current selection was made, so the grid can render it distinctly:
 * a cell/range selection, a whole-row selection (from row headers), or a
 * whole-column selection (from column headers). It does not change the
 * selected rectangle — copy/paste/fill/statistics all use `selectedRange`.
 */
export type SelectionKind = 'cell' | 'row' | 'col';

/**
 * A formula editor (the formula bar) that can receive cell/range references
 * from the grid by pointer. While `isCapturing()` is true, clicking or
 * dragging cells in the grid inserts a reference at the caret instead of
 * moving the selection. `beginRef` marks the insertion point, `setRef`
 * replaces the pending reference text (so a drag keeps rewriting one span),
 * and `endRef` finalizes it.
 */
export interface FormulaRefTarget {
  isCapturing(): boolean;
  beginRef(): void;
  setRef(text: string): void;
  endRef(): void;
}

/** The `.xlsx` file a tab was opened from, which saving writes the changes back into. */
export interface XlsxLink {
  /** The file as it was opened or last saved, without its password. */
  original: XlsxOriginal;
  /** What an encrypted file is saved with, so that it keeps its password; kept in memory only. */
  encryption: XlsxEncryption | null;
  /** The user typed a password to open the file. */
  hasPassword: boolean;
  /** What the file has and the workbook does not, for telling when that is saved as another file. */
  notCarried: readonly XlsxLoss<XlsxImportLossKind | XlsxFileOnlyKind>[];
  /** What the user already chose to save without, so that it is not asked again with every save. */
  accepted: Set<XlsxEditLossKind>;
  /** The worksheets, by id, whose zoom the user has set since the file was opened. */
  zoomed: Set<string>;
}

/** A text of the catalogs, and the values it names. */
export interface CatalogText {
  key: string;
  params?: Record<string, string>;
}

/** When and how the last save of a tab that wrote something, or tried to, ended. */
type LastSave = { at: number } & (
  | { how: 'written' }
  /** Handed to the browser as a download: whether it was saved, and where, stays unknown. */
  | { how: 'downloaded' }
  | { how: 'failed'; why: CatalogText }
);

export interface Tab {
  id: string;
  name: string;
  doc: EditorDocument;
  history: History;
  handle: FileSystemFileHandle | null;
  /**
   * How `handle`'s file looked on disk when this tab opened or last saved it.
   * A save that finds a different stamp asks before overwriting, so an edit
   * saved from another browser tab or another app is never silently lost.
   * Null when there is no handle or the stamp is unknown (no check is made).
   */
  diskStamp: FileStamp | null;
  /** Active cell. */
  selection: Selection | null;
  /** Selection anchor for rectangular ranges (null: single-cell selection). */
  anchor: Selection | null;
  /** How the selection was made (drives distinct rendering). */
  selectionKind: SelectionKind;
  /** The "must be saved as .rsf" explanation was already shown for this tab. */
  rsfSaveExplained: boolean;
  /**
   * The keys of an encrypted `.rsf` file, from unlocking it (absent or null for
   * a plain file). Kept in memory only: a save seals the file under them, so it
   * stays encrypted. Nothing is written to browser storage.
   */
  encryption?: RsfEncryptionSession | null;
  /**
   * The Google Drive file this tab is associated with, set when the document
   * was opened from Drive or saved to it. Lets a later save overwrite the same
   * file instead of creating a duplicate. Null for any tab that has never
   * touched Drive — which is every tab in the offline build. Its `revision` is
   * how a save can tell whether the file was changed since.
   */
  drive: DriveFile | null;
  /**
   * The pivot table sheets on this tab whose source is a CSV tab, by sheet id:
   * the source and settings each was made or last updated with, so Data > Pivot
   * Table… can reopen and rebuild them. Kept for the open session only. A link
   * to a worksheet of the file is saved with that worksheet (see `pivotLinkOn`).
   */
  pivotLinks?: Record<string, PivotLink>;
  /**
   * Per-column pixel widths for this open document during the session,
   * expressed at 100% zoom. A missing or zero entry means the default width.
   * Stored on the tab so resizing a plain CSV never mutates its bytes; RSF
   * documents persist these in their container on save.
   */
  colWidths: number[];
  /**
   * Effective spreadsheet zoom percent for this tab, resolved worksheet >
   * file > browser (`state/view-layers.ts`), falling back to the value last
   * used in this browser. Zooming never mutates document content and never
   * marks a document dirty; an RSF file's file/worksheet levels are persisted
   * in its container on the next save.
   */
  zoom: number;
  /**
   * Whether long cells wrap onto several visual lines in this tab. Resolved
   * like zoom (worksheet > file > browser), and each worksheet of a workbook
   * remembers its own. Purely visual — for a plain CSV it is local application
   * state that never touches the file's bytes.
   */
  wrapCells: boolean;
  /**
   * The column where an uninterrupted "type → Tab → type → Tab → … → Enter"
   * entry pass began, so Enter can return to it instead of merely moving one
   * row down from wherever the last Tab landed (matching Excel/Sheets/Calc).
   * Null when no such pass is in progress. Set on the first Tab of a pass;
   * cleared by `setSelection` on any selection change that is not part of
   * that pass (a click, an arrow key, opening a menu, and so on).
   */
  tabEntryCol: number | null;
  /**
   * Rows/columns frozen at a selected cell (View > Sticky Up to Selected
   * Cell), or null to follow the application-level sticky first row / first
   * column preferences. Session-only view state, remembered per worksheet of
   * a workbook, never written to the file.
   */
  freeze: FreezePanes | null;
  /**
   * Read-only protection: while true, every mutating command that would
   * touch document content, structure, or the undo history is refused (see
   * `AppState.refuseReadOnlyWrite`). Defaults to true whenever an existing
   * file is opened, and false for a newly created blank document; the user
   * toggles it explicitly afterward (File > Protect Document, or the status
   * bar control) and the choice is session-only — never persisted to the
   * saved file, and reset to the default the next time the file is opened.
   * Purely a UI guard, not a security boundary: it protects against
   * accidental edits, not a hostile actor.
   */
  readOnly: boolean;
  /**
   * True only for a CSV tab created here, by `File > New > CSV` or as a sample
   * (`NewDocuments`), that has never been saved (to disk or Drive) since. There is no on-disk
   * byte layout to protect yet, so structural edits (row/column insert and
   * delete) are allowed directly on the CSV document as an exception to the
   * usual "convert to RSF first" rule (#479) — see the `csvStructure` history
   * operation. Set back to `false` by the first successful save, after which
   * the normal explicit-conversion requirement applies again.
   */
  neverSaved: boolean;
  /**
   * Set when the tab was opened from a Markdown, JSON, YAML, or text file:
   * how that file's bytes are laid out, so a save writes the editor's text
   * back into the same file (see `core/interchange/text-file.ts`). Null for
   * every other tab.
   */
  textFile: TextFileFormat | null;
  /**
   * Set when the tab was opened from an `.xlsx` file: a save writes the changes
   * into that file and leaves the rest of it as it is (see
   * `src/core/interchange/xlsx/edit.ts`).
   */
  xlsx?: XlsxLink | null;
  /**
   * The size in bytes of the file this tab was opened from or last saved to
   * (on disk, as a download, or on Google Drive), for the status bar. Null
   * while the document has never been read from or written to a file. The size
   * shown for a CSV tab is its baseline bytes instead (`LosslessDocument.bytes`).
   */
  fileSize: number | null;
  /**
   * The encoding, BOM and line endings chosen for the next save, while they
   * differ from the file's (`file.writtenFormat`); none once it is saved.
   */
  saveAs?: SaveOptions | null;
  /** How the last save ended, for Details; none until the tab is saved. */
  lastSave?: LastSave | null;
  /**
   * What the tab holds, but for later changes, was handed to the browser as a
   * download, and is in no file the tab is saved to. Whether it was saved
   * cannot be told, so the tab says that, and stays in memory once it is
   * closed (`closed-tab.ts`).
   */
  isUnconfirmed?: boolean;
  /**
   * A CSV table's print area (`state/print-area.ts`): a CSV file has nowhere
   * to keep one, so the tab remembers it until it is closed. A workbook
   * keeps each worksheet's in the file instead.
   */
  printArea?: PrintArea | null;
  /** What the last CSV save rewrote, shown for a moment after it (`state/saved-edits.ts`). */
  savedEdits?: SavedEdits | null;
}

/**
 * State change kinds. `sheets` covers the *worksheets inside* the active RSF
 * workbook (added, renamed, reordered, or switched) and is deliberately
 * distinct from `tabs`, which covers the open documents in the application tab
 * strip — the two strips are independent surfaces.
 */
export type StateEventType = 'tabs' | 'active' | 'doc' | 'selection' | 'view' | 'sheets';
