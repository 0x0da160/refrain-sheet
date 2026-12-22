// SPDX-License-Identifier: MIT
/**
 * Which of the spreadsheet fonts this device has, so the menus offer no font
 * that would silently show as another one (on an iPhone, none of the Windows
 * fonts exist). A font the device lacks leaves a sample text exactly as wide
 * as the generic font behind it, whichever that is. Measured on a canvas:
 * nothing is requested, and no permission is asked for.
 */
import { t } from '../app/i18n';
import {
  isMonospaceSheetFont,
  SHEET_FONTS,
  sheetFontFamilies,
  sheetFontLabelKey,
  type SheetFontId,
} from '../app/sheet-font';

/** Narrow and wide letters, digits and kana, so two fonts hardly ever measure the same. */
const SAMPLE = 'mmmWWiil10,.あアー漢字';
const GENERICS = ['monospace', 'serif'] as const;

let measured: ReadonlySet<string> | null = null;

function measureDeviceFonts(): ReadonlySet<string> | null {
  const context = globalThis.document?.createElement('canvas').getContext('2d');
  if (!context) {
    return null;
  }
  const width = (font: string): number => {
    context.font = `64px ${font}`;
    return context.measureText(SAMPLE).width;
  };
  const generic = GENERICS.map(width);
  const has = (family: string): boolean =>
    GENERICS.some((name, i) => width(`"${family}", ${name}`) !== generic[i]);
  return new Set(SHEET_FONTS.flatMap((id) => sheetFontFamilies(id) ?? []).filter(has));
}

/** Whether this device has the font. When that cannot be told, it is offered. */
export function deviceHasSheetFont(id: SheetFontId): boolean {
  const families = sheetFontFamilies(id);
  if (families === null) {
    return true;
  }
  measured ??= measureDeviceFonts();
  return measured === null || families.some((family) => measured!.has(family));
}

/** The font's name, saying so when this device shows another font in its place. */
export function sheetFontName(id: SheetFontId): string {
  const name = t(sheetFontLabelKey(id));
  return deviceHasSheetFont(id) ? name : t('font.substituted', { name });
}

/** The fonts to choose from here, by group: those this device has, and the ones in `keep`. */
export function offeredSheetFonts(
  keep: ReadonlyArray<SheetFontId | undefined>,
): Array<{ labelKey: string; fonts: SheetFontId[] }> {
  const group = (monospace: boolean): SheetFontId[] =>
    SHEET_FONTS.filter(
      (id) => isMonospaceSheetFont(id) === monospace && (deviceHasSheetFont(id) || keep.includes(id)),
    );
  return [
    { labelKey: 'font.group.monospace', fonts: group(true) },
    { labelKey: 'font.group.proportional', fonts: group(false) },
  ];
}
