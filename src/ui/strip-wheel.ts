// SPDX-License-Identifier: MIT

/** How far a strip moves for one line of a wheel that counts in lines (Firefox): a notch is three. */
const WHEEL_LINE_PX = 32;

/**
 * Lets an ordinary mouse wheel move a row of tabs sideways when there are more
 * than it holds: the row shows no scroll bar (src/styles/tab-overflow.css). A
 * trackpad or a tilting wheel already scrolls sideways by itself, Ctrl+wheel
 * zooms, and tabs in a column scroll down as they are.
 */
export function scrollSidewaysByWheel(strip: HTMLElement): void {
  strip.addEventListener(
    'wheel',
    (event) => {
      const { scrollWidth, clientWidth } = strip;
      if (event.ctrlKey || event.metaKey || scrollWidth <= clientWidth) {
        return;
      }
      if (
        Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
        getComputedStyle(strip).flexDirection === 'column'
      ) {
        return;
      }
      event.preventDefault();
      const step =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? WHEEL_LINE_PX
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? clientWidth
            : 1;
      strip.scrollLeft += event.deltaY * step;
    },
    { passive: false },
  );
}
