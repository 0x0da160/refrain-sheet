// SPDX-License-Identifier: MIT
/** What the app layer asks of the popover that gives a cell a link (Insert > Cell Link > Set Link…). */
import type { LinkGoal } from '../../core/workbook/sheet/links';

/** A worksheet a link can lead to, and how far its cells go. */
interface LinkDialogSheet {
  readonly name: string;
  readonly rows: number;
  readonly cols: number;
}

export interface LinkDialogInput {
  readonly cellLabel: string;
  /** The link the cell has, or null. */
  readonly link: LinkGoal | null;
  /** An address to start from: the one the cell's text is, or empty. */
  readonly suggested: string;
  readonly sheets: readonly LinkDialogSheet[];
  /** The name of the worksheet the cell is on. */
  readonly sheet: string;
}

export type LinkDialogResult = { action: 'set'; goal: LinkGoal } | { action: 'remove' };

export interface LinkDialogPort {
  /** Ask where the active cell's link leads. Resolves with the choice, or null when closed (nothing changes). */
  chooseLink(input: LinkDialogInput): Promise<LinkDialogResult | null>;
}
