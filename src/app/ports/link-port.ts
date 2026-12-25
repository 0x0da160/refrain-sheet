// SPDX-License-Identifier: MIT
/** What the app layer asks of the popover that gives a cell or an object a link (Insert > Cell or Object Link > Set Link…). */
import type { LinkGoal } from '../../core/workbook/sheet/links';

/** A worksheet a link can lead to, and how far its cells go. */
interface LinkDialogSheet {
  readonly name: string;
  readonly rows: number;
  readonly cols: number;
}

export interface LinkDialogInput {
  /** What the link is for: the cell's label or the object's name. */
  readonly owner: string;
  /** The link it has, or null. */
  readonly link: LinkGoal | null;
  /** An address to start from: the one the cell's text is, or empty. */
  readonly suggested: string;
  readonly sheets: readonly LinkDialogSheet[];
  /** The name of the worksheet it is on. */
  readonly sheet: string;
}

export type LinkDialogResult = { action: 'set'; goal: LinkGoal } | { action: 'remove' };

export interface LinkDialogPort {
  /** Ask where the link leads. Resolves with the choice, or null when closed (nothing changes). */
  chooseLink(input: LinkDialogInput): Promise<LinkDialogResult | null>;
}
