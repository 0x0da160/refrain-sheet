// SPDX-License-Identifier: MIT
/** Which side panel a press has just opened, to know the panel again when the same press asks for it twice. */
import { SAME_PRESS_MS } from '../../app/commands';

const openings = new WeakMap<HTMLElement, { title: string; at: number }>();

/** Notes that `panel` opens now under `title`. */
export function noteOpening(panel: HTMLElement, title: string): void {
  openings.set(panel, { title, at: performance.now() });
}

/** Whether a request for a panel with `title` is the press that has just opened `panel`, as a double click makes two. */
export function isSamePress(panel: HTMLElement, title: string): boolean {
  const opening = openings.get(panel);
  return opening?.title === title && performance.now() - opening.at < SAME_PRESS_MS;
}
