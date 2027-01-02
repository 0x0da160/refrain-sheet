// SPDX-License-Identifier: MIT
/**
 * What the command layer asks of the grid: the operations that need the DOM
 * to measure or scroll. The shell sets it (`ui/shell/surfaces.ts`), so the
 * app layer never imports the grid.
 */
import type { Tab } from '../state';

export interface GridActionsPort {
  /** Auto-fit every column intersecting the current selection. */
  autoFitSelectedColumns: () => Promise<void>;
  /** Auto-fit every column of `tab` — used for the "auto-fit on open" preference. */
  autoFitAllColumns: (tab: Tab) => Promise<void>;
  /** Widen the columns whose heading no longer fits beside its new filter button (never narrows). */
  fitFilterHeadings: (tab: Tab) => void;
  /** Fit the columns again that a fit made as wide as they are, when their headings take other room. */
  refitColumns: (tab: Tab) => Promise<void>;
  /** Select a cell and scroll it into view ("Go to Cell…"). */
  goToCell: (row: number, col: number) => void;
  /**
   * Take what is being typed into the file in front, as clicking elsewhere
   * does. Called before something else is shown that took a while to come.
   */
  commitTyping: () => void;
  /**
   * The same before a command that reads the file, such as Save. False when
   * the text stays where it is typed, so that the command has to wait: a
   * rule refuses the value, or the file is protected.
   */
  finishTyping: () => boolean;
}
