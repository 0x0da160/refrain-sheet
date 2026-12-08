// SPDX-License-Identifier: MIT
/**
 * How a press on an object reads (`./object-layer.ts`): how far it travels
 * before it drags what it holds, when two presses are a double press, and
 * when a touch or pen press held still opens the object's menu as it lifts
 * (a touch screen has no right-click, and Safari on iOS sends no
 * `contextmenu` event; the cells do the same, `./touch-gestures.ts`).
 *
 * A collaborator of the grid (see `./core.ts`).
 */
import { LONG_PRESS_MOVE_TOLERANCE_PX, LONG_PRESS_MS } from './touch-gestures';

/** Pointer travel (px) before a mouse press on an object becomes a drag. */
const DRAG_THRESHOLD = 3;
/** Two presses on one object this close in time (ms) and place (px) are a double press. */
export const DOUBLE_PRESS_MS = 500;
export const DOUBLE_PRESS_SLOP_PX = 6;

/** Travel (px) before a press drags: more for a touch or pen press (`touchAt` set), as a held finger trembles. */
export function dragThreshold(touchAt: number | null): number {
  return touchAt === null ? DRAG_THRESHOLD : LONG_PRESS_MOVE_TOLERANCE_PX;
}

/** Whether a touch or pen press begun at `touchAt` (ms; null: a mouse) was held long enough for the menu. */
export function heldForMenu(touchAt: number | null, release: PointerEvent): boolean {
  return touchAt !== null && release.timeStamp - touchAt >= LONG_PRESS_MS;
}
