// SPDX-License-Identifier: MIT
/** The workbook's text, each different one stored once (`xl/sharedStrings.xml`). */
import type { CellStyle } from '../../workbook/cell-style';
import type { TextRun } from '../../workbook/rich-text';
import { XmlSink } from './package-write';
import type { StyleTable } from './styles-write';
import { escapeXString, SPREADSHEET_NS } from './xml';

/** Spaces at the ends, tabs and line breaks are dropped by a reader unless the text says to keep them. */
export function textElement(text: string): string {
  const keep = /^\s|\s$|[\t\n]| {2}/.test(text) ? ' xml:space="preserve"' : '';
  return `<t${keep}>${escapeXString(text)}</t>`;
}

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

  /** The index of a text whose parts have looks of their own, in a cell of `style`. */
  richIndex(
    runs: readonly TextRun[],
    { style, font }: { style: CellStyle; font: string | null },
    styles: StyleTable,
  ): number {
    this.uses += 1;
    const item = runs
      .map((run) => `<r>${styles.runProperties(run, style, font)}${textElement(run.text)}</r>`)
      .join('');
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
    const sink = new XmlSink();
    sink.push(`<sst xmlns="${SPREADSHEET_NS}" count="${this.uses}" uniqueCount="${this.items.length}">`);
    this.items.forEach((item) => sink.push(item));
    sink.push('</sst>');
    return sink.bytes();
  }
}
