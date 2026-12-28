// SPDX-License-Identifier: MIT
import { el } from '../dom';
import type { CompareSession } from './session';

/** Marks drawn at most: more would lie on each other. */
const PLACES = 240;

/**
 * The strip beside a comparison that shows where in the files the changes are.
 * Pressing it goes to the change nearest to there. For the pointer only: the
 * keys and buttons for the next change reach the same places.
 */
export function overviewStrip(session: CompareSession, onGo: (at: number) => void): HTMLElement {
  const strip = el('div', { className: 'compare-overview', attrs: { 'aria-hidden': 'true' } });
  const { steps } = session;
  const drawn = new Set<string>();
  steps.forEach((step, i) => {
    const kind = session.shownKind(step);
    const place = Math.floor((i / steps.length) * PLACES);
    if (kind === 'same' || drawn.has(`${place} ${kind}`)) return;
    drawn.add(`${place} ${kind}`);
    const mark = el('span', { className: `compare-overview-mark ${kind}` });
    mark.style.top = `${(place / PLACES) * 100}%`;
    strip.append(mark);
  });
  strip.addEventListener('click', (event) => {
    const box = strip.getBoundingClientRect();
    const wanted = ((event.clientY - box.top) / Math.max(1, box.height)) * steps.length;
    let nearest = -1;
    for (const stop of session.changeStops()) {
      if (nearest < 0 || Math.abs(stop - wanted) < Math.abs(nearest - wanted)) nearest = stop;
    }
    if (nearest >= 0) onGo(nearest);
  });
  return strip;
}
