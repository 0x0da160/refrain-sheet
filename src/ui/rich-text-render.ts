// SPDX-License-Identifier: MIT
import type { CellStyle } from '../core/workbook/cell/style';
import { isMovedText, SCRIPT_SIZE } from '../core/workbook/cell/text-layout';
import type { TextRun } from '../core/workbook/rich-text';
import { el } from './dom';
import { fontSizeCss, paintFont } from './font-choices';

/**
 * One `<span>` per rich-text run, as text (never HTML). Each span carries
 * its effective bold, italic, lines and script — the run's own value, else the whole
 * cell's — so a plain part inside a bold or underlined cell shows plain;
 * a run's own font and size override the cell's, which it otherwise inherits.
 * `colorOverride` (a conditional-formatting color) wins over every run's
 * own text color, the same "computed appearance wins" rule the cell follows.
 */
export function richTextNodes(
  runs: readonly TextRun[],
  cell: CellStyle | null,
  colorOverride?: string,
): HTMLElement[] {
  return runs.map((run) => {
    const span = el('span', { className: 'rich-run', text: run.text });
    span.style.fontWeight = (run.bold ?? !!cell?.bold) ? 'bold' : 'normal';
    span.style.fontStyle = (run.italic ?? !!cell?.italic) ? 'italic' : 'normal';
    const underline = run.underline ?? !!cell?.underline;
    const double = (run.underline === undefined ? cell : run)?.doubleUnderline;
    const lines = [
      ...(underline ? ['underline'] : []),
      ...((run.strike ?? cell?.strike) ? ['line-through'] : []),
      ...(underline && double ? ['double'] : []),
    ];
    span.style.textDecoration = lines.join(' ') || 'none';
    paintFont(span, run);
    const script = run.script ?? cell?.script;
    if (isMovedText(script)) {
      span.style.verticalAlign = script;
      span.style.fontSize = run.fontSize
        ? `calc(${fontSizeCss(run.fontSize)} * ${SCRIPT_SIZE})`
        : `${SCRIPT_SIZE}em`;
    }
    const color = colorOverride ?? run.textColor;
    if (color) {
      span.style.color = color;
    }
    return span;
  });
}
