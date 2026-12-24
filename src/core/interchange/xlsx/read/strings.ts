// SPDX-License-Identifier: MIT
/**
 * Text in an `.xlsx` file: the shared strings part, and the same rich-text
 * shape inside a cell or a comment. Phonetic guides (furigana, `<rPh>`) are
 * not part of the text and are left out.
 */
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
}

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
    return { text: '', parts: null };
  }
  const outer = scan.name;
  const parts: RichPart[] = [];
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
    } else if (scan.name !== 'r') {
      scan.skipElement();
    }
  }
  return {
    text: parts.length === 1 ? parts[0].text : parts.map((part) => part.text).join(''),
    parts: parts.some((part) => part.props !== undefined) ? parts : null,
  };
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
