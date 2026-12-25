// SPDX-License-Identifier: MIT
/** How much room the text of the open cell editor takes: its lines, and its width. */
import type { Selection, Tab } from '../../app/state';
import { mergesOf } from '../../app/state/merged-cells';
import { countExplicitLines, countVisualLines } from '../../core/text-wrap';
import type { GridCore } from './core';
import { MAX_WRAP_LINES } from './geometry';

/** Pixels kept free after the longest line of a widened editor, so the caret never sits on its border. */
const EDITOR_CARET_ROOM = 8;

/**
 * Visual lines the editor's text takes, capped at `MAX_WRAP_LINES`. With
 * wrapping on, the text wraps at the cell's width exactly as the committed
 * value would. A formula cell counts its source, which is what the editor
 * shows. With wrapping off, only the text's own line breaks count: a long
 * line is shown clipped, as a non-wrapping cell shows it.
 */
export function liveEditLines(core: GridCore, tab: Tab, { row, col }: Selection, value: string): number {
  const measurer = core.text.wraps(tab, row, col) ? core.wrap.buildWrapMeasurer() : null;
  if (measurer === null) {
    return countExplicitLines(value, MAX_WRAP_LINES);
  }
  const contentWidth = core.metrics.cellWidth(tab, row, col) - measurer.chrome;
  return countVisualLines(value, measurer.measure, contentWidth, MAX_WRAP_LINES);
}

/**
 * The open editor's width over the cell at `rect`. With Wrap Long Cell Text
 * off, a line too long for the cell widens the editor to the right, a whole
 * column at a time, so the text being typed stays readable instead of
 * wrapping inside a one-line box. It stops at the right edge of the visible
 * grid: past it the line scrolls inside the editor. With wrapping on, the
 * row grows instead (see `EditSession`), and the editor keeps the
 * cell's width. Only the editor widens: the cells under it keep their
 * widths and contents.
 */
export function editorWidth(core: GridCore, rect: DOMRect): number {
  const editor = core.editor;
  const tab = core.state.activeTab;
  if (!editor || !tab || !editor.input.classList.contains('nowrap')) {
    return rect.width;
  }
  const measurer = core.wrap.buildWrapMeasurer();
  if (!measurer) {
    return rect.width;
  }
  let longest = 0;
  for (const line of editor.input.value.split('\n')) {
    longest = Math.max(longest, measurer.measure(line));
  }
  // The editor's 2px border on each side, and room for the caret after the last character.
  const needed = longest + measurer.chrome + EDITOR_CARET_ROOM;
  let width = rect.width;
  const last = mergesOf(tab).at(editor.row, editor.col)?.right ?? editor.col;
  for (let col = last + 1; width < needed && col < tab.doc.columnCount; col++) {
    width += core.metrics.colWidth(tab, col);
  }
  // Past the last column there is no boundary to stop at.
  width = Math.max(width, needed);
  const grid = core.element;
  const visibleRight = grid.getBoundingClientRect().left + grid.clientLeft + grid.clientWidth;
  return Math.max(rect.width, Math.min(width, visibleRight - rect.left));
}
