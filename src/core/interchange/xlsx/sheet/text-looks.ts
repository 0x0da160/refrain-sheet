// SPDX-License-Identifier: MIT
/** What a text in a worksheet brings to the style of its cell: parts with a font of their own, and its reading. */
import type { CellStyle } from '../../../workbook/cell/style';
import { MAX_TEXT_RUNS, type RunFormat, type TextRun } from '../../../workbook/rich-text';
import type { RawCell } from '../read/sheet';
import type { RichPart } from '../read/strings';
import type { StyleSheet } from '../read/styles';

/** Styles by the one a cell has without its text; every cell that refers to a shared string shares them. */
type StylesOfText = Map<CellStyle | null, CellStyle | null>;

export class TextLooks {
  private readonly known = new WeakMap<object, StylesOfText>();

  constructor(private readonly styles: Pick<StyleSheet, 'readRun' | 'defaultFont'>) {}

  /** `style` with what the text of `cell` brings, when the app takes that text as it is (`input`). */
  lookOf({ parts, reading, value }: RawCell, input: string, style: CellStyle | null): CellStyle | null {
    const key = parts ?? reading;
    if (!key || value.type !== 'string' || input !== value.value) {
      return style;
    }
    let ofText = this.known.get(key);
    if (!ofText) {
      ofText = new Map();
      this.known.set(key, ofText);
    }
    let look = ofText.get(style);
    if (look === undefined) {
      const runs = parts && this.runsOf(parts, style ?? {});
      look = runs || reading ? { ...style, ...(runs && { runs }), ...(reading && { reading }) } : style;
      ofText.set(style, look);
    }
    return look;
  }

  private runsOf(parts: readonly RichPart[], cell: CellStyle): TextRun[] | null {
    const { readRun, defaultFont } = this.styles;
    const runs: TextRun[] = [];
    let any = false;
    for (const { text, props } of parts) {
      if (text === '') {
        continue;
      }
      const run: TextRun = { text };
      if (props) {
        const font: RunFormat = readRun(props);
        for (const key of ['bold', 'italic', 'underline', 'doubleUnderline', 'strike'] as const) {
          if ((font[key] ?? false) !== (cell[key] ?? false)) run[key] = font[key] ?? false;
        }
        if (font.script !== cell.script) run.script = font.script ?? 'baseline';
        if (font.textColor !== cell.textColor) run.textColor = font.textColor ?? '#000000';
        const family = font.fontFamily ?? defaultFont.family ?? undefined;
        if (font.fontFamily !== cell.fontFamily && family !== undefined) run.fontFamily = family;
        if (font.fontSize !== cell.fontSize) run.fontSize = font.fontSize ?? defaultFont.size;
        any ||= Object.keys(run).length > 1;
      }
      runs.push(run);
    }
    return any && runs.length <= MAX_TEXT_RUNS ? runs : null;
  }
}
