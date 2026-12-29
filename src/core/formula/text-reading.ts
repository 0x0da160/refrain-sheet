// SPDX-License-Identifier: MIT
/**
 * How a cell's text is read aloud (furigana), as `.xlsx` files keep it beside
 * the text. Stored on the cell's style as `reading`, a list of the text's
 * parts in order, those with a reading of their own having it. Like rich text
 * (`src/core/workbook/rich-text.ts`) the parts have to spell the text out: when they no longer
 * do, the text was changed without them and they count for nothing.
 */
import { convertWidth } from './text';

export interface TextReading {
  text: string;
  reading?: string;
}

/** The kana that readings are written in. */
export type KanaForm = 'katakana' | 'hiragana' | 'half';

const HIRAGANA_TO_KATAKANA = 0x60;

const shifted = (text: string, letters: RegExp, by: number): string =>
  text.replace(letters, (letter) => String.fromCharCode(letter.charCodeAt(0) + by));

/** `text` with every kana in it in one form; everything else stays. */
export function inKana(text: string, form: KanaForm): string {
  const wide = convertWidth(text, 'keep', 'full');
  if (form === 'hiragana') {
    return shifted(wide, /[\u30a1-\u30f6\u30fd\u30fe]/g, -HIRAGANA_TO_KATAKANA);
  }
  const katakana = shifted(wide, /[\u3041-\u3096\u309d\u309e]/g, HIRAGANA_TO_KATAKANA);
  return form === 'half' ? convertWidth(katakana, 'keep', 'half') : katakana;
}

/** The one form that all readings of `parts` are in, or null when they mix them. */
export function kanaFormOf(parts: readonly TextReading[]): KanaForm | null {
  const forms = ['katakana', 'hiragana', 'half'] as const;
  return (
    forms.find((form) =>
      parts.every(({ reading }) => reading === undefined || inKana(reading, form) === reading),
    ) ?? null
  );
}

/** The parts to use for a cell that holds `text`, or null when there are none or they are of another text. */
export function readingForText(
  parts: readonly TextReading[] | undefined,
  text: string,
): readonly TextReading[] | null {
  return parts && !text.startsWith('=') && parts.map((part) => part.text).join('') === text ? parts : null;
}

/** `text` as it is read: a part without a reading of its own is itself, its kana in the form of the others. */
export function spokenText(text: string, parts: readonly TextReading[] | null): string {
  if (!parts) {
    return inKana(text, 'katakana');
  }
  const form = kanaFormOf(parts);
  return parts.map((part) => part.reading ?? (form ? inKana(part.text, form) : part.text)).join('');
}

export function readingsEqual(
  a: readonly TextReading[] | undefined,
  b: readonly TextReading[] | undefined,
): boolean {
  if (a === b || a === undefined || b === undefined) {
    return a === b;
  }
  return (
    a.length === b.length && a.every(({ text, reading }, i) => text === b[i].text && reading === b[i].reading)
  );
}
