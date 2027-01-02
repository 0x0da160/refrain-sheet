// SPDX-License-Identifier: MIT
import { type EditorDocument, isWorkbook, workbookOf } from '../../core/editor-document';
import { DEFAULT_GRID_LOOK, resolveGridLook as resolveLookLayers, type GridLook } from '../../core/grid-look';
import { resolveSetting, type ResolvedSetting, type SettingSource } from '../../core/settings-cascade';
import type { Worksheet } from '../../core/workbook/worksheet';
import { getBrowserGridLook } from '../grid-look';
import {
  clampSheetZoom,
  DEFAULT_SHEET_ZOOM,
  getBrowserWrap,
  getBrowserZoom,
  getSheetZoom,
  getTypeColors,
  getWrapCells,
} from '../settings';
import { DEFAULT_SHEET_FONT, getBrowserSheetFont, isSheetFontId, type SheetFontId } from '../sheet-font';
import { xlsxViewOf } from './xlsx-view';

/**
 * A document's effective zoom and wrap, resolved **worksheet > file > browser**
 * (`src/core/settings-cascade.ts`). The browser level lives in `localStorage`;
 * the file and worksheet levels exist only for RSF documents (the active
 * worksheet's). When no level specifies a zoom, the one last used in this
 * browser applies. A `.xlsx` file says its zoom itself, 100% when it does not.
 */
export function resolveZoom(doc: EditorDocument): ResolvedSetting<number> {
  const rsf = workbookOf(doc);
  if (rsf && rsf.activeSheet.kind !== 'grid') {
    // A text worksheet (Markdown, JSON, YAML, plain text) has its own zoom,
    // 100% until changed; the file and browser levels are grid defaults.
    const zoom = rsf.activeSheet.displayZoom;
    return zoom === undefined
      ? { value: DEFAULT_SHEET_ZOOM, source: 'browser' }
      : { value: clampSheetZoom(zoom), source: 'sheet' };
  }
  const resolved = resolveSetting(
    {
      browser: xlsxViewOf(doc) ? undefined : getBrowserZoom(),
      file: rsf?.fileZoom,
      sheet: rsf?.activeSheet.displayZoom,
    },
    xlsxViewOf(doc) ? DEFAULT_SHEET_ZOOM : getSheetZoom(),
  );
  return { value: clampSheetZoom(resolved.value), source: resolved.source };
}

/**
 * See {@link resolveZoom}; `sheet` picks a worksheet other than the active one
 * (for printing). The value last used in this browser is only for a CSV table,
 * which has nowhere to keep its own. In a workbook the cells to wrap are marked,
 * so where no level says so, a longer text goes on over the blank cells beside it.
 */
export function resolveWrap(doc: EditorDocument, sheet?: Worksheet): ResolvedSetting<boolean> {
  const rsf = workbookOf(doc);
  const target = sheet ?? rsf?.activeSheet;
  if (target && target.kind !== 'grid') {
    // A text worksheet (Markdown, JSON, YAML, plain text) wraps unless it
    // says otherwise; the file and browser levels are grid defaults. Its
    // default is reported as inherited so it is never copied into the sheet.
    return target.displayWrap === undefined
      ? { value: true, source: 'browser' }
      : { value: target.displayWrap, source: 'sheet' };
  }
  return resolveSetting(
    { browser: getBrowserWrap(), file: rsf?.fileWrap, sheet: (sheet ?? rsf?.activeSheet)?.displayWrap },
    rsf ? false : getWrapCells(),
  );
}

/**
 * A document's effective spreadsheet font, resolved like zoom and wrap. A
 * stored id this release does not know is treated as "not specified". A `.xlsx`
 * file has the font it names, whatever this browser is set to.
 */
export function resolveSheetFont(doc: EditorDocument | null): ResolvedSetting<SheetFontId> {
  const rsf = workbookOf(doc);
  const known = (id: string | undefined): SheetFontId | undefined => (isSheetFontId(id) ? id : undefined);
  return resolveSetting(
    {
      sheet: known(rsf?.activeSheet.displayFont),
      file: known(rsf?.fileFont),
      browser: xlsxViewOf(doc) ? undefined : getBrowserSheetFont(),
    },
    DEFAULT_SHEET_FONT,
  );
}

/**
 * The font the active worksheet shows, for menu check marks. A Markdown,
 * JSON, YAML or text worksheet uses only a font chosen for it; with none it
 * shows the interface font (proportional), reported as null.
 */
export function displayedSheetFont(doc: EditorDocument | null): SheetFontId | null {
  const rsf = workbookOf(doc);
  if (rsf && rsf.activeSheet.kind !== 'grid') {
    const id = rsf.activeSheet.displayFont;
    return isSheetFontId(id) ? id : null;
  }
  const resolved = resolveSheetFont(doc);
  return xlsxViewOf(doc) && resolved.source === 'default' ? null : resolved.value;
}

/**
 * A document's effective grid look (bands, band strength, gridlines, and the
 * selected row/column highlight), each key resolved like zoom and wrap. Only
 * RSF files carry a file and worksheet level; everything else uses this
 * browser's, else the defaults. `sheet` picks a worksheet other than the
 * active one (for printing). A `.xlsx` file knows gridlines alone: nothing
 * else is drawn over its cells.
 */
export function resolveGridLook(doc: EditorDocument | null, sheet?: Worksheet): GridLook {
  const rsf = workbookOf(doc);
  if (rsf && xlsxViewOf(rsf)) {
    const gridlines = (sheet ?? rsf.activeSheet).displayLook.gridlines ?? true;
    return { ...DEFAULT_GRID_LOOK, rowHighlight: false, gridlines };
  }
  return resolveLookLayers({
    sheet: (sheet ?? rsf?.activeSheet)?.displayLook,
    file: rsf?.fileLook,
    browser: getBrowserGridLook(),
  });
}

/**
 * Whether the live value should be written back to the worksheet (on sheet
 * switch and save), as before layering existed: only when the worksheet
 * decides it or nothing does — never a value inherited from the file or the
 * browser, which would otherwise freeze into every worksheet.
 */
export function decidedBySheet(source: SettingSource): boolean {
  return source === 'sheet' || source === 'default';
}

/** Whether the cells of `doc` have the color of their type now: this browser's choice, on a sheet of cells. */
export function showsTypeColors(doc: EditorDocument): boolean {
  const sheet = isWorkbook(doc) ? doc.activeSheet : null;
  return getTypeColors() && sheet?.kind === 'grid' && sheet.paper === undefined && !xlsxViewOf(doc);
}
