// SPDX-License-Identifier: MIT
/**
 * Text in an `.xlsx` file: the shared strings part, and the same rich-text
 * shape inside a cell or a comment. Phonetic guides (furigana, `<rPh>`) are
 * not part of the text and are read beside it.
 */
import { MAX_TEXT_RUNS } from '../../../workbook/rich-text';
import { inKana, type KanaForm, type TextReading } from '../../../formula/text-reading';
import { decodeXString, readNode, type XmlNode, XmlScanner } from '../xml';

/** A part of a text with its own font properties (none: the cell's). */
export interface RichPart {
  text: string;
  props: XmlNode | undefined;
}

export interface RichString {
  text: string;
  /** The text's parts, or null when no part has properties of its own. */
  parts: readonly RichPart[] | null;
  /** How the text is read aloud, or null when the file does not say. */
  reading: readonly TextReading[] | null;
}

/** A reading as the file has it: that of the characters `from` up to `to`. */
interface Guide {
  from: number;
  to: number;
  text: string;
}

/** The longest reading of one part of a text (characters); it is that of a name or a word. */
const MAX_READING = 1_000;

/** The forms of `<phoneticPr type>`; without one it is the first, and `noConversion` is none. */
const KANA_FORMS: Readonly<Record<string, KanaForm | undefined>> = {
  fullwidthKatakana: 'katakana',
  Hiragana: 'hiragana',
  halfwidthKatakana: 'half',
};

/** A string that cells refer to. */
export interface SharedString extends RichString {
  /**
   * Whether a cell keeps nothing but the text
   * (`src/core/interchange/xlsx/sheet/scan.ts`); null until one asks.
   */
  plain: boolean | null;
}

/**
 * The text of the element `scan` has just opened (`<si>`, `<is>`, or a
 * comment's `<text>`); the scanner is left at its closing tag.
 */
export function readRichString(scan: XmlScanner): RichString {
  if (scan.empty) {
    return { text: '', parts: null, reading: null };
  }
  const outer = scan.name;
  const parts: RichPart[] = [];
  const guides: Guide[] = [];
  let form = 'fullwidthKatakana';
  let props: XmlNode | undefined;
  while (scan.next()) {
    if (scan.closing) {
      if (scan.name === outer) {
        break;
      }
      if (scan.name === 'r') {
        props = undefined;
      }
    } else if (scan.name === 't') {
      if (!scan.empty) {
        scan.next();
        parts.push({ text: decodeXString(scan.text()), props });
      }
    } else if (scan.name === 'rPr') {
      props = readNode(scan) ?? undefined;
    } else if (scan.name === 'rPh' && !scan.empty) {
      guides.push(readGuide(scan));
    } else if (scan.name !== 'r') {
      if (scan.name === 'phoneticPr') {
        form = scan.attr('type') ?? form;
      }
      scan.skipElement();
    }
  }
  const text = parts.length === 1 ? parts[0].text : parts.map((part) => part.text).join('');
  return {
    text,
    parts: parts.some((part) => part.props !== undefined) ? parts : null,
    reading: guides.length === 0 ? null : readingOf(text, guides, KANA_FORMS[form]),
  };
}

/** The `<rPh>` that `scan` has just opened; the scanner is left at its closing tag. */
function readGuide(scan: XmlScanner): Guide {
  const guide: Guide = { from: Number(scan.attr('sb') ?? NaN), to: Number(scan.attr('eb') ?? NaN), text: '' };
  while (scan.next() && !(scan.closing && scan.name === 'rPh')) {
    if (!scan.closing && scan.name === 't' && !scan.empty) {
      scan.next();
      guide.text += decodeXString(scan.text());
    }
  }
  return guide;
}

/** `text` cut where its readings begin and end; those that are none, or lie over one before them, are left out. */
function readingOf(text: string, guides: readonly Guide[], form: KanaForm | undefined): TextReading[] | null {
  const parts: TextReading[] = [];
  let at = 0;
  for (const { from, to, text: reading } of guides) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < at || to <= from || to > text.length) {
      continue;
    }
    if (reading === '' || reading.length > MAX_READING) {
      continue;
    }
    if (from > at) {
      parts.push({ text: text.slice(at, from) });
    }
    parts.push({ text: text.slice(from, to), reading: form ? inKana(reading, form) : reading });
    at = to;
  }
  if (at === 0 || parts.length >= MAX_TEXT_RUNS) {
    return null;
  }
  if (at < text.length) {
    parts.push({ text: text.slice(at) });
  }
  return parts;
}

/** Every string of the shared strings part, in order. */
export function readSharedStrings(xml: string): SharedString[] {
  const scan = new XmlScanner(xml);
  const strings: SharedString[] = [];
  while (scan.next()) {
    if (!scan.closing && scan.name === 'si') {
      strings.push({ ...readRichString(scan), plain: null });
    }
  }
  return strings;
}

/** The indexes of the strings with a part that has a font of its own. */
export function richStrings(xml: string): Set<number> {
  const scan = new XmlScanner(xml);
  const rich = new Set<number>();
  let index = -1;
  while (scan.next()) {
    if (!scan.closing && scan.name === 'si') {
      index += 1;
    } else if (!scan.closing && scan.name === 'rPr') {
      rich.add(index);
    }
  }
  return rich;
}
