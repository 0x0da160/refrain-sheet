// SPDX-License-Identifier: MIT
/** The workbook's text, each different one stored once (`xl/sharedStrings.xml`). */
import type { CellStyle } from '../../workbook/cell-style';
import type { TextRun } from '../../workbook/rich-text';
import { XmlSink } from './package-write';
import type { SheetDefaults, StyleTable } from './styles-write';
import { escapeXString, SPREADSHEET_NS, XML_DECLARATION } from './xml';

/** Spaces at the ends, tabs and line breaks are dropped by a reader unless the text says to keep them. */
export function textElement(text: string): string {
  const keep = /^\s|\s$|[\t\n]| {2}/.test(text) ? ' xml:space="preserve"' : '';
  return `<t${keep}>${escapeXString(text)}</t>`;
}

/** A text whose parts have looks of their own, in a cell of `style`, as the content of its item. */
export function richItem(
  runs: readonly TextRun[],
  style: CellStyle | null,
  sheet: SheetDefaults,
  styles: StyleTable,
): string {
  return runs
    .map((run) => `<r>${styles.runProperties(run, style ?? {}, sheet.font)}${textElement(run.text)}</r>`)
    .join('');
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

  /** The index of a text whose parts have looks of their own; `item` is from {@link richItem}. */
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
