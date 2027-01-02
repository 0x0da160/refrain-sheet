// SPDX-License-Identifier: MIT
/**
 * A formatted document that has just appeared is there to be read. What comes
 * of the press that opened it is not meant for it: the second click of a
 * double click, and the pointer, or the mark a tap leaves on a touch screen,
 * that now rests on a block. So until the reader does something there, no
 * block shows its tools and nothing is pressed.
 */

/** How long what comes of the press that opened the document may take, ms. */
const PRESS_MS = 450;

const ENDS = ['pointermove', 'pointerdown', 'keydown', 'focusin'] as const;

/** Mark `element` with `data-untouched` (and `data-opening` at first) until the reader takes hold of it. */
export function holdUntouched(element: HTMLElement): void {
  if (element.dataset.untouched !== undefined) {
    return;
  }
  element.dataset.untouched = '';
  element.dataset.opening = '';
  let place: string | null = null;
  const end = (event: Event): void => {
    if (event.type === 'pointermove') {
      // One that comes at first only says where the pointer already was, also when it is said again.
      const { clientX, clientY } = event as PointerEvent;
      const now = `${clientX},${clientY}`;
      const isStill = place === now;
      if (element.dataset.opening !== undefined) place = now;
      if (isStill || element.dataset.opening !== undefined) return;
    }
    delete element.dataset.untouched;
    delete element.dataset.opening;
    ENDS.forEach((type) => element.removeEventListener(type, end, true));
  };
  ENDS.forEach((type) => element.addEventListener(type, end, true));
  setTimeout(() => delete element.dataset.opening, PRESS_MS);
}
