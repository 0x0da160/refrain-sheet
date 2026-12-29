// SPDX-License-Identifier: MIT
/** The workbook's text, each different one stored once (`xl/sharedStrings.xml`). */
import type { CellStyle } from '../../../workbook/cell/style';
import { runsForText } from '../../../workbook/rich-text';
import { kanaFormOf, readingForText, type TextReading } from '../../../formula/text-reading';
import type { TextParts } from '../sheet/frame';
import { XmlSink } from './package';
import { type BaseFont, runProperties } from './styles';
import { attrs, escapeXString, SPREADSHEET_NS, XML_DECLARATION } from '../xml';

/** Spaces at the ends, tabs and line breaks are dropped by a reader unless the text says to keep them. */
export function textElement(text: string): string {
  const keep = /^\s|\s$|[\t\n]| {2}/.test(text) ? ' xml:space="preserve"' : '';
  return `<t${keep}>${escapeXString(text)}</t>`;
}

export const hasParts = (style: CellStyle): boolean =>
  style.runs !== undefined || style.reading !== undefined;

/** Those of a cell that holds `text`, or null when its item is the text alone. */
export function textParts(style: CellStyle | null, text: string): TextParts | null {
  if (!style || !hasParts(style)) {
    return null;
  }
  const parts = { runs: runsForText(style.runs, text), reading: readingForText(style.reading, text) };
  return parts.runs || parts.reading ? parts : null;
}

/**
 * A text of several parts, in a cell of `style`, as the content of its item.
 * `font` is the one of cells that name none.
 */
export function richItem(
  text: string,
  { runs, reading }: TextParts,
  style: CellStyle | null,
  font: BaseFont,
): string {
  const letters = runs
    ? runs.map((run) => `<r>${runProperties(run, style ?? {}, font)}${textElement(run.text)}</r>`).join('')
    : textElement(text);
  return reading ? letters + readingElements(reading) : letters;
}

/** The names of the forms, as {@link kanaFormOf} finds them; the first is that of a file that names none. */
const FORM_TYPES = { katakana: null, hiragana: 'Hiragana', half: 'halfwidthKatakana' } as const;

function readingElements(parts: readonly TextReading[]): string {
  let at = 0;
  const guides = parts.map(({ text, reading }) => {
    const from = at;
    at += text.length;
    return reading === undefined ? '' : `<rPh sb="${from}" eb="${at}">${textElement(reading)}</rPh>`;
  });
  const form = kanaFormOf(parts);
  return `${guides.join('')}<phoneticPr${attrs({ fontId: 0, type: form ? FORM_TYPES[form] : 'noConversion' })}/>`;
}

/** The strings part up to the counts of its root element. */
export const STRINGS_HEAD = `${XML_DECLARATION}<sst xmlns="${SPREADSHEET_NS}"`;

export class SharedStrings {
  private readonly plain = new Map<string, number>();
  private readonly rich = new Map<string, number>();
  private readonly items: string[] = [];
  /** How many cells use a string. */
  private uses = 0;

  /** The index of `text`. */
  plainIndex(text: string): number {
    this.uses += 1;
    let index = this.plain.get(text);
    if (index === undefined) {
      index = this.items.push(`<si>${textElement(text)}</si>`) - 1;
      this.plain.set(text, index);
    }
    return index;
  }

  /** The index of a text of several parts; `item` is from {@link richItem}. */
  richIndex(item: string): number {
    this.uses += 1;
    let index = this.rich.get(item);
    if (index === undefined) {
      index = this.items.push(`<si>${item}</si>`) - 1;
      this.rich.set(item, index);
    }
    return index;
  }

  get isEmpty(): boolean {
    return this.items.length === 0;
  }

  bytes(): Uint8Array {
    const sink = new XmlSink(`${STRINGS_HEAD} count="${this.uses}" uniqueCount="${this.items.length}">`);
    this.items.forEach((item) => sink.push(item));
    sink.push('</sst>');
    return sink.bytes();
  }
}
