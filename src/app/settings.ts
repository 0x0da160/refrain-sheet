// SPDX-License-Identifier: MIT
/**
 * Local application settings.
 *
 * Settings are stored only in `localStorage` and are never transmitted
 * anywhere (the CSP forbids network access entirely). Every value is read
 * defensively and clamped into a supported range, so corrupt or hostile
 * storage contents can never push the application outside safe bounds.
 *
 * Settings currently stored here: the maximum file size accepted when opening
 * a file (enforced before a file's bytes are read into memory, because the
 * whole file is held in memory while editing), the application-level
 * spreadsheet zoom (used for documents that do not carry their own — RSF
 * documents persist zoom in their container and take precedence), and the
 * editing-help tooltip preference, and what Ctrl+Shift+V pastes.
 *
 * Zoom and wrap are layered settings (`src/core/settings-cascade.ts`):
 * **worksheet > file > browser** — the narrowest level that specifies a value
 * wins. The browser level ({@link getBrowserZoom}, {@link getBrowserWrap}) is
 * this browser's default, unset unless chosen in File > Settings…. The "last
 * used" values ({@link getSheetZoom}, {@link getWrapCells}) are not a level:
 * they are only the fallback when no level specifies anything, and the one for
 * wrapping is only for CSV tables.
 */

import type { GridLookLayer } from '../core/grid-look';
import {
  DEFAULT_PRINT_SETTINGS,
  PRINT_SCOPES,
  type PrintScope,
  type PrintSettings,
} from '../core/print-layout';
import { RSF_ZOOM_MAX, RSF_ZOOM_MIN } from '../core/rsf/codec';
import { pageSetupFromJson, pageSetupToJson } from '../core/rsf/page-setup';
import { INDENT_WIDTHS } from '../core/source/indentation';
import type { LocaleId } from './i18n';
import type { SheetFontId } from './sheet-font';
import { safeStorageGet, safeStorageRemove, safeStorageSet } from './storage';
import type { ColorsChoice, ThemeChoice } from './theme';

const MIB = 1024 * 1024;

/** Default maximum file size: whole files are kept in memory. */
export const DEFAULT_MAX_FILE_SIZE = 512 * MIB;
/** Smallest limit a user may choose. */
export const MIN_MAX_FILE_SIZE = 16 * MIB;
/** Largest limit a user may choose (still bounded by real browser memory). */
export const MAX_MAX_FILE_SIZE = 2 * 1024 * MIB; // 2 GiB

const MAX_FILE_SIZE_KEY = 'refrain-csv-html.maxFileSize';

/** Clamp an arbitrary number of bytes into the supported file-size range. */
export function clampMaxFileSize(bytes: number): number {
  if (!Number.isFinite(bytes)) {
    return DEFAULT_MAX_FILE_SIZE;
  }
  const rounded = Math.floor(bytes);
  if (rounded < MIN_MAX_FILE_SIZE) {
    return MIN_MAX_FILE_SIZE;
  }
  if (rounded > MAX_MAX_FILE_SIZE) {
    return MAX_MAX_FILE_SIZE;
  }
  return rounded;
}

/**
 * The current maximum file-size limit in bytes. Reads the stored preference
 * (clamped) or the default when nothing valid is stored.
 */
export function getMaxFileSize(): number {
  const stored = safeStorageGet(MAX_FILE_SIZE_KEY);
  if (stored === null) {
    return DEFAULT_MAX_FILE_SIZE;
  }
  const parsed = Number(stored);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_MAX_FILE_SIZE;
  }
  return clampMaxFileSize(parsed);
}

/** Persist a new maximum file-size limit (clamped into range) locally. */
export function setMaxFileSize(bytes: number): number {
  const clamped = clampMaxFileSize(bytes);
  safeStorageSet(MAX_FILE_SIZE_KEY, String(clamped));
  return clamped;
}

// ---------------------------------------------------------------------------
// Spreadsheet zoom
// ---------------------------------------------------------------------------

/** Zoom presets offered in the View menu (percent). */
export const SHEET_ZOOM_LEVELS = [50, 75, 90, 100, 110, 125, 150, 200] as const;
/** Default spreadsheet zoom (percent) when nothing else applies. */
export const DEFAULT_SHEET_ZOOM = 100;

const SHEET_ZOOM_KEY = 'refrain-csv-html.sheetZoom';

/**
 * Clamp an arbitrary zoom value into the supported percent range (the same
 * bounds the RSF container enforces, so a stored document zoom and the app
 * preference can never disagree about validity). Non-finite input falls back
 * to the default.
 */
export function clampSheetZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return DEFAULT_SHEET_ZOOM;
  }
  return Math.max(RSF_ZOOM_MIN, Math.min(RSF_ZOOM_MAX, Math.round(zoom)));
}

/**
 * The application-level spreadsheet zoom preference (percent). Used for new
 * tabs whose document does not store its own zoom (plain CSV documents, and
 * RSF documents saved before zoom persistence existed). Never written into
 * CSV files.
 */
export function getSheetZoom(): number {
  const stored = safeStorageGet(SHEET_ZOOM_KEY);
  if (stored === null) {
    return DEFAULT_SHEET_ZOOM;
  }
  const parsed = Number(stored);
  return Number.isFinite(parsed) ? clampSheetZoom(parsed) : DEFAULT_SHEET_ZOOM;
}

/** Persist the application-level spreadsheet zoom (clamped) locally. */
export function setSheetZoom(zoom: number): number {
  const clamped = clampSheetZoom(zoom);
  safeStorageSet(SHEET_ZOOM_KEY, String(clamped));
  return clamped;
}

/**
 * The next zoom preset in the given direction from an arbitrary current
 * zoom (which may be a non-preset value restored from an RSF document).
 * Clamps at the smallest/largest preset: stepping past an end returns the
 * end preset itself. Used by Zoom In / Zoom Out (keyboard and Ctrl/Cmd +
 * mouse wheel), which share the same command/state path as the menu presets.
 */
export function nextZoomLevel(current: number, direction: 1 | -1): number {
  const zoom = clampSheetZoom(current);
  if (direction === 1) {
    for (const level of SHEET_ZOOM_LEVELS) {
      if (level > zoom) {
        return level;
      }
    }
    return SHEET_ZOOM_LEVELS[SHEET_ZOOM_LEVELS.length - 1];
  }
  for (let i = SHEET_ZOOM_LEVELS.length - 1; i >= 0; i--) {
    if (SHEET_ZOOM_LEVELS[i] < zoom) {
      return SHEET_ZOOM_LEVELS[i];
    }
  }
  return SHEET_ZOOM_LEVELS[0];
}

// ---------------------------------------------------------------------------
// Wrap long rows
// ---------------------------------------------------------------------------

const WRAP_CELLS_KEY = 'refrain-csv-html.wrapCells';

/**
 * Whether long rows wrap in a CSV table, as last chosen in this browser: such a
 * file has nowhere to keep it. **Default: off.** Never written into any
 * document's bytes, and not asked for a workbook, whose worksheets and cells
 * say it themselves.
 */
export function getWrapCells(): boolean {
  return safeStorageGet(WRAP_CELLS_KEY) === '1';
}

/** Persist the application-level wrap preference locally. */
export function setWrapCellsPreference(wrap: boolean): void {
  safeStorageSet(WRAP_CELLS_KEY, wrap ? '1' : '0');
}

// ---------------------------------------------------------------------------
// Browser-level display settings (this browser's default; files and worksheets outrank it)
// ---------------------------------------------------------------------------

const BROWSER_ZOOM_KEY = 'refrain-csv-html.browserZoom';
const BROWSER_WRAP_KEY = 'refrain-csv-html.browserWrap';

/**
 * This browser's default zoom, used when neither the worksheet nor the file
 * sets one; `undefined` when unset (the last-used zoom applies). **Default:
 * unset.**
 */
export function getBrowserZoom(): number | undefined {
  const stored = safeStorageGet(BROWSER_ZOOM_KEY);
  if (stored === null || stored === '') {
    return undefined;
  }
  const parsed = Number(stored);
  return Number.isFinite(parsed) ? clampSheetZoom(parsed) : undefined;
}

/** Set (clamped) or clear (`undefined`) the browser-level zoom. */
export function setBrowserZoom(zoom: number | undefined): void {
  if (zoom === undefined) {
    safeStorageRemove(BROWSER_ZOOM_KEY);
  } else {
    safeStorageSet(BROWSER_ZOOM_KEY, String(clampSheetZoom(zoom)));
  }
}

/**
 * This browser's default for wrapping long rows, used when neither the
 * worksheet nor the file sets one; `undefined` when unset (a CSV table then
 * takes the last-used value, and a worksheet does not wrap). **Default: unset.**
 */
export function getBrowserWrap(): boolean | undefined {
  const stored = safeStorageGet(BROWSER_WRAP_KEY);
  return stored === '1' ? true : stored === '0' ? false : undefined;
}

/** Set or clear (`undefined`) the browser-level wrap setting. */
export function setBrowserWrap(wrap: boolean | undefined): void {
  if (wrap === undefined) {
    safeStorageRemove(BROWSER_WRAP_KEY);
  } else {
    safeStorageSet(BROWSER_WRAP_KEY, wrap ? '1' : '0');
  }
}

// ---------------------------------------------------------------------------
// Editing-help tooltips
// ---------------------------------------------------------------------------

const EDIT_HINTS_KEY = 'refrain-csv-html.editHints';

/**
 * Whether the editing-help tooltips (inline editor / formula bar usage hints)
 * are enabled. **Default: enabled** — new users see the guidance as tooltips
 * and accessible descriptions; experienced users can turn it off in the View
 * menu. Stored only locally; never written into any document.
 */
export function getEditHints(): boolean {
  return safeStorageGet(EDIT_HINTS_KEY) !== '0';
}

/** Persist the editing-help tooltip preference locally. */
export function setEditHints(enabled: boolean): void {
  safeStorageSet(EDIT_HINTS_KEY, enabled ? '1' : '0');
}

// ---------------------------------------------------------------------------
// Cell height while typing
// ---------------------------------------------------------------------------

const AUTO_GROW_CELLS_KEY = 'refrain-csv-html.autoGrowCells';

/**
 * Whether a cell's row grows while the cell is being edited: a typed or pasted
 * line break makes the row taller, up to the grid's fixed line cap, and it
 * shrinks back as lines are removed. **Default: enabled.** Only the row's
 * height changes while editing; the document is written on commit as usual.
 * Stored only locally; never written into any document.
 */
export function getAutoGrowCells(): boolean {
  return safeStorageGet(AUTO_GROW_CELLS_KEY) !== '0';
}

/** Persist the grow-while-typing preference locally. */
export function setAutoGrowCells(enabled: boolean): void {
  safeStorageSet(AUTO_GROW_CELLS_KEY, enabled ? '1' : '0');
}

// ---------------------------------------------------------------------------
// Sheet tabs down the left side
// ---------------------------------------------------------------------------

const SHEET_TABS_VERTICAL_KEY = 'refrain-csv-html.sheetTabsVertical';

/**
 * Whether an RSF file's sheet tabs are listed down the left side of the grid
 * instead of in a row below it. **Default: in a row.** A per-browser layout
 * preference (View menu), never written into any document; a narrow window
 * keeps the row whatever it says.
 */
export function getSheetTabsVertical(): boolean {
  return safeStorageGet(SHEET_TABS_VERTICAL_KEY) === '1';
}

/** Persist the sheet-tab layout preference locally. */
export function setSheetTabsVertical(vertical: boolean): void {
  safeStorageSet(SHEET_TABS_VERTICAL_KEY, vertical ? '1' : '0');
}

const TYPE_COLORS_KEY = 'refrain-csv-html.typeColors';

/**
 * Whether the cells of a spreadsheet have the color of their type instead of
 * their own (off by default). A way to look at a sheet, so it is a choice of
 * this browser and never written into a file.
 */
export function getTypeColors(): boolean {
  return safeStorageGet(TYPE_COLORS_KEY) === '1';
}

/** Persist whether cells have the color of their type. */
export function setTypeColors(on: boolean): void {
  safeStorageSet(TYPE_COLORS_KEY, on ? '1' : '0');
}

const INVISIBLES_KEY = 'refrain-csv-html.invisibles';

/**
 * Whether the invisible characters of a text (tabs, full-width spaces, blanks
 * at line ends, line endings that differ) are marked (off by default). A way to
 * look at a text, so it is a choice of this browser and never written into a file.
 */
export function getInvisiblesShown(): boolean {
  return safeStorageGet(INVISIBLES_KEY) === '1';
}

/** Persist whether invisible characters are marked. */
export function setInvisiblesShown(shown: boolean): void {
  safeStorageSet(INVISIBLES_KEY, shown ? '1' : '0');
}

const TAB_WIDTH_KEY = 'refrain-csv-html.tabWidth';

/** How wide a tab is shown in a text, in columns. A way to look at it, so it is a choice of this browser. */
export function getTabWidth(): number {
  const width = Number(safeStorageGet(TAB_WIDTH_KEY));
  return (INDENT_WIDTHS as readonly number[]).includes(width) ? width : 4;
}

/** Persist how wide a tab is shown. */
export function setTabWidth(width: number): void {
  safeStorageSet(TAB_WIDTH_KEY, String(width));
}

const SHEET_TABS_WIDTH_KEY = 'refrain-csv-html.sheetTabsWidth';

/** The standard, narrowest and widest width of the sheet list down the left side, in CSS pixels. */
export const SHEET_TABS_WIDTH = { standard: 180, min: 120, max: 480 } as const;

/** The width of the sheet list down the left side (a per-browser preference). */
export function getSheetTabsWidth(): number {
  const stored = Number(safeStorageGet(SHEET_TABS_WIDTH_KEY));
  return Number.isFinite(stored) && stored > 0 ? clampSheetTabsWidth(stored) : SHEET_TABS_WIDTH.standard;
}

/** Keep a width for the sheet list within its range, in whole pixels. */
export function clampSheetTabsWidth(width: number): number {
  return Math.round(Math.min(SHEET_TABS_WIDTH.max, Math.max(SHEET_TABS_WIDTH.min, width)));
}

/** Persist the sheet list's width locally (clamped). */
export function setSheetTabsWidth(width: number): void {
  safeStorageSet(SHEET_TABS_WIDTH_KEY, String(clampSheetTabsWidth(width)));
}

// ---------------------------------------------------------------------------
// Auto-fit column width on open
// ---------------------------------------------------------------------------

const AUTO_FIT_ON_OPEN_KEY = 'refrain-csv-html.autoFitOnOpen';

/**
 * Whether opening a file auto-fits every column to its content. **Default:
 * enabled.** Applies only when the opened document carries no column-width
 * metadata of its own (a plain CSV/TSV/XLSX import, or an RSF worksheet that
 * was never explicitly resized) — an RSF worksheet's own stored widths
 * always win, matching {@link getWrapCells} and the app zoom preference.
 * Stored only locally; never written into any document.
 */
export function getAutoFitOnOpen(): boolean {
  return safeStorageGet(AUTO_FIT_ON_OPEN_KEY) !== '0';
}

/** Persist the auto-fit-on-open preference locally. */
export function setAutoFitOnOpen(enabled: boolean): void {
  safeStorageSet(AUTO_FIT_ON_OPEN_KEY, enabled ? '1' : '0');
}

// ---------------------------------------------------------------------------
// The question before a save that drops recorded versions
// ---------------------------------------------------------------------------

const SUPPRESS_HISTORY_CAP_WARNING_KEY = 'refrain-csv-html.suppressHistoryCapWarning';

/**
 * Whether the question before a save that will drop the oldest recorded
 * versions (File ▸ This File ▸ File Version History…) is suppressed.
 * **Default: off** (it asks) — the user opts out via the dialog's own
 * "don't show again" checkbox, and in again in File > Settings…. This is a
 * browser-local preference, not part of any file's saved bytes: it applies to
 * every file this browser saves, not just the one that first asked.
 */
export function getSuppressHistoryCapWarning(): boolean {
  return safeStorageGet(SUPPRESS_HISTORY_CAP_WARNING_KEY) === '1';
}

/** Persist the suppress-history-cap-warning preference locally. */
export function setSuppressHistoryCapWarning(suppress: boolean): void {
  safeStorageSet(SUPPRESS_HISTORY_CAP_WARNING_KEY, suppress ? '1' : '0');
}

// ---------------------------------------------------------------------------
// Ctrl+Shift+V paste mode
// ---------------------------------------------------------------------------

/**
 * What Ctrl+Shift+V (Cmd+Shift+V) pastes: only the copied cells' values
 * (**default**), or only their formatting. Spreadsheets disagree on this key, so
 * it is a preference; both commands stay on the Edit > Paste Special menu
 * whichever one the key runs.
 */
export type ShiftPasteMode = 'formats' | 'values';

const SHIFT_PASTE_KEY = 'refrain-csv-html.shiftPaste';

/** The Ctrl+Shift+V preference; anything unrecognized reads as the default. */
export function getShiftPasteMode(): ShiftPasteMode {
  return safeStorageGet(SHIFT_PASTE_KEY) === 'formats' ? 'formats' : 'values';
}

/** Persist the Ctrl+Shift+V preference locally. */
export function setShiftPasteMode(mode: ShiftPasteMode): void {
  safeStorageSet(SHIFT_PASTE_KEY, mode);
}

// ---------------------------------------------------------------------------
// Print page settings
// ---------------------------------------------------------------------------

const PRINT_SETTINGS_KEY = 'refrain-csv-html.print';

/**
 * The page settings File > Print… last used in this browser (paper,
 * orientation, scale, …), never written into any document. Anything missing
 * or unreadable takes its default.
 */
export function getPrintSettings(): PrintSettings {
  try {
    const { scope, page } = JSON.parse(safeStorageGet(PRINT_SETTINGS_KEY) ?? '') as Record<string, unknown>;
    const setup = pageSetupFromJson(page, Infinity, Infinity, () => {
      throw new Error('not page settings');
    });
    return {
      scope: PRINT_SCOPES.includes(scope as PrintScope)
        ? (scope as PrintScope)
        : DEFAULT_PRINT_SETTINGS.scope,
      page: { ...setup, paper: setup.paper ?? DEFAULT_PRINT_SETTINGS.page.paper },
    };
  } catch {
    return DEFAULT_PRINT_SETTINGS;
  }
}

/**
 * Remember the page settings locally for the next print, but for what is about
 * the rows, columns and pages of one sheet.
 */
export function setPrintSettings({ scope, page }: PrintSettings): void {
  const kept = { ...page, rowBreaks: undefined, colBreaks: undefined, firstPage: undefined };
  safeStorageSet(PRINT_SETTINGS_KEY, JSON.stringify({ scope, page: pageSetupToJson(kept) }));
}

/** A layered display setting in the Settings… dialog; `undefined` = not specified. */
export interface DisplayLevelSettings {
  zoom: number | undefined;
  wrap: boolean | undefined;
  font: SheetFontId | undefined;
  /** Banded rows, band strength, gridlines, highlights; a missing key is not specified. */
  look: GridLookLayer;
}

/** The values the Settings… dialog edits. */
export interface LocalSettings {
  /** The app's display language. */
  locale: LocaleId;
  /** The colour theme (pure CSS, never the document). */
  theme: ThemeChoice;
  /** The colours of the app's surfaces in that theme. */
  colors: ColorsChoice;
  /** Whether editing tips show on hover (see {@link getEditHints}). */
  editHints: boolean;
  /** Whether opening a file fits every column to its content (see {@link getAutoFitOnOpen}). */
  autoFitOnOpen: boolean;
  /** Whether opened files are listed to open again (see {@link getRecentFilesKept} in `prefs/recent-files.ts`). */
  keepRecentFiles: boolean;
  /** Maximum file size to open, in bytes. */
  maxFileSize: number;
  /** Whether a save asks before it drops recorded versions (see {@link getSuppressHistoryCapWarning}, its opposite). */
  askBeforeDroppingVersions: boolean;
  shiftPaste: ShiftPasteMode;
  /** Whether the toolbar under the menu bar is shown (also View > Show Toolbar). */
  showToolbar: boolean;
  /** Whether a cell's row grows while its text is being typed (see {@link getAutoGrowCells}). */
  autoGrowCells: boolean;
  /** This browser's default display settings (the file's outrank them). */
  browserDisplay: DisplayLevelSettings;
  /** The active RSF file's display settings, or null when the active tab is not an RSF file. */
  fileDisplay: DisplayLevelSettings | null;
  /**
   * The active grid sheet's own display settings (they outrank the file's), or
   * null (or absent) when the active tab is not an RSF file or its sheet is not a grid.
   */
  sheetDisplay?: DisplayLevelSettings | null;
}

/** Bytes -> whole MiB (rounded), for display and number inputs. */
export function bytesToMiB(bytes: number): number {
  return Math.round(bytes / MIB);
}

/** Whole MiB -> bytes. */
export function miBToBytes(mib: number): number {
  return Math.round(mib) * MIB;
}
