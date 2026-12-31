// SPDX-License-Identifier: MIT
/**
 * What takes the place of a table that is being typed in has to enter that text first, and must not cut a word in
 * two: the rest of it, typed into the cell again, would replace the first part. So it waits until the typing pauses.
 */

/** Nothing typed for this long (ms) is a pause. */
export const PAUSE_MS = 1_500;

/**
 * The same while an input method (IME) holds a word open: who chooses among the Japanese words it offers looks at
 * them for a while. Not without end, because a keyboard on a phone may hold every word open until it is left.
 */
export const OPEN_WORD_PAUSE_MS = 5_000;

const typed = new WeakMap<Document, { at: number; pause: number }>();

/** Take note of when something is typed on `page`, with the keyboard, an IME or by voice. */
export function watchTyping(page: Document): void {
  if (typed.has(page)) {
    return;
  }
  const last = { at: -Infinity, pause: PAUSE_MS };
  typed.set(page, last);
  const note = (event: Event): void => {
    last.at = performance.now();
    last.pause = (event as InputEvent).isComposing ? OPEN_WORD_PAUSE_MS : PAUSE_MS;
  };
  for (const type of ['input', 'compositionend']) {
    page.addEventListener(type, note, { capture: true, passive: true });
  }
}

/** Resolves once nothing was typed on `page` for a moment: at once when nobody is typing. */
export async function typingPaused(page: Document): Promise<void> {
  const rest = (): number => {
    const last = typed.get(page);
    return last ? last.at + last.pause - performance.now() : 0;
  };
  for (let ms = rest(); ms > 0; ms = rest()) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
}
