// SPDX-License-Identifier: MIT
import type { CaretPosition } from '../../core/text-editing';
import type { TextLinesPort } from '../../app/ports/source-port';
import type { FindSurface } from '../find/occurrences';

/**
 * What the page needs of the editor of a Markdown, JSON, YAML or text
 * worksheet, whichever way it is made: a textarea (`SourceEditor`) or a code
 * editor (`CodeEditor`).
 */
export interface SourceSurface extends FindSurface, TextLinesPort {
  /**
   * The element the page sees as the text field: it has the keyboard while
   * the text is edited, and sends `input`, `keydown` and `blur`.
   */
  readonly field: HTMLElement;
  /** The whole text, with `\n` between its lines. */
  readonly text: string;
  readOnly: boolean;
  /** Called whenever the caret or the text may have changed. */
  onCaretChange: ((position: CaretPosition) => void) | null;
  /** The caret's line and column, and the text's size. */
  caret(): CaretPosition;
  /** Give the text the keyboard, without scrolling the page to it. */
  focus(): void;
  /** The sheet's zoom, font or wrapping changed: a long line wraps, or runs on past the edge. */
  setWrap(wrap: boolean): void;
}
