// SPDX-License-Identifier: MIT
/**
 * How a tab shows its worksheets, as an `.xlsx` file is given it
 * (`src/core/interchange/xlsx/export.ts`, `src/core/interchange/xlsx/edit.ts`).
 */
import { type EditorDocument, isWorkbook } from '../../core/editor-document';
import type { SheetShown } from '../../core/interchange/xlsx/edit-collect';
import type { SheetLook } from '../../core/interchange/xlsx/sheet/frame';
import type { DisplayLanguageId } from '../../core/workbook/display-language';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import { getLocale } from '../i18n';
import {
  DEFAULT_SHEET_FONT,
  getBrowserSheetFont,
  isMonospaceSheetFont,
  isSheetFontId,
  sheetFontFamilies,
  type SheetFontId,
} from '../sheet-font';
import type { Tab } from '../state';
import { decidedBySheet, resolveGridLook, resolveWrap, resolveZoom } from '../state/view-layers';

/** A font to name for "the device's own": one that Windows and Office on a Mac have. */
const DEVICE_FONTS: Readonly<Record<DisplayLanguageId, { monospace: string; proportional: string }>> = {
  ja: { monospace: 'MS Gothic', proportional: 'Yu Gothic UI' },
  en: { monospace: 'Consolas', proportional: 'Arial' },
};

/** The zoom the format allows, percent. */
const [MIN_ZOOM, MAX_ZOOM] = [10, 400];

const fontIdOf = (id: string | undefined): SheetFontId | undefined => (isSheetFontId(id) ? id : undefined);

function fontName(id: SheetFontId, language: DisplayLanguageId): string {
  const own = DEVICE_FONTS[language];
  return sheetFontFamilies(id)?.[0] ?? (isMonospaceSheetFont(id) ? own.monospace : own.proportional);
}

/** The font of a document's cells, unless a worksheet has its own. */
export function xlsxFont(doc: EditorDocument): string {
  const id =
    (isWorkbook(doc) ? fontIdOf(doc.fileFont) : undefined) ?? getBrowserSheetFont() ?? DEFAULT_SHEET_FONT;
  return fontName(id, isWorkbook(doc) ? doc.displayLanguage : getLocale());
}

/** How worksheet `sheet` of the workbook in `tab` shows; the active one as it is on the screen now. */
export function xlsxSheetLook(tab: Tab, doc: RsfDocument, sheet: Worksheet): SheetLook {
  const active = sheet === doc.activeSheet;
  const font = fontIdOf(sheet.displayFont);
  const zoom =
    active && decidedBySheet(resolveZoom(doc).source) ? tab.zoom : (sheet.displayZoom ?? doc.fileZoom ?? 100);
  return {
    wrap: active ? tab.wrapCells : resolveWrap(doc, sheet).value,
    gridlines: resolveGridLook(doc, sheet).gridlines,
    zeros: !sheet.displayLook.hidesZeros,
    zoom: zoom === 100 ? undefined : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)),
    font: font === undefined || font === fontIdOf(doc.fileFont) ? null : fontName(font, doc.displayLanguage),
    colWidths: active ? tab.colWidths : sheet.displayColWidths,
    freeze: active ? tab.freeze : sheet.view.freeze,
  };
}

/**
 * How each worksheet of `doc` is shown, to find out what the user changes about
 * it. `tab` is the one it is open in, null before there is one. What only this
 * browser is set to is left out: it says nothing about the file.
 */
export function xlsxShown(doc: RsfDocument, tab: Tab | null): SheetShown[] {
  return doc.sheets.map((sheet) => {
    const shownIn = sheet === doc.activeSheet ? tab : null;
    return {
      colWidths: (shownIn?.colWidths ?? sheet.displayColWidths).slice(),
      rowHeights: sheet.rowHeights,
      freeze: shownIn ? shownIn.freeze : sheet.view.freeze,
      gridlines: sheet.displayLook.gridlines ?? doc.fileLook.gridlines ?? true,
      zeros: !sheet.displayLook.hidesZeros,
      tabColor: sheet.tabColor,
      zoom: tab?.xlsx?.zoomed.has(sheet.id) ? sheet.displayZoom : undefined,
      wrap: shownIn?.wrapCells ?? resolveWrap(doc, sheet).value,
    };
  });
}
