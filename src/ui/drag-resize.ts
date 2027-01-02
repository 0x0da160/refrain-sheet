// SPDX-License-Identifier: MIT
import { visualViewportRect } from './popup';

/**
 * Pointer-based drag-to-move and drag-to-resize for the shared, floating
 * windows: the modal `<dialog>` of `src/ui/dialogs/shared.ts` and the side
 * panel of `src/ui/dialogs/side-panel.ts` when it is undocked.
 * Mirrors the pointer-capture pattern used for the grid's column-resize,
 * fill, and move handles (`src/ui/grid/pointer-input.ts`): capture on the handle itself so
 * move/up keep targeting it even if the pointer leaves its small hit area,
 * feature-checked because jsdom (tests) implements neither method.
 *
 * A window starts out positioned by its normal layout (a centered modal, or
 * `positionPopup`'s anchor-relative placement). The first drag or resize
 * gesture "freezes" that position into explicit `left`/`top` pixel styles —
 * and clears the `max-width`/`max-height`/centering styles that would
 * otherwise fight a manual size — after which the window is exactly where
 * the user left it. Marking `dataset.dragResized` lets callers (e.g. the
 * popover's viewport-follow `reposition`) stop overriding a manually placed
 * window instead of snapping it back.
 */

const MARGIN = 4;

/**
 * The size a window had when it was first moved or sized: the one its layout
 * gave it, so the one its content needs. It can be made larger, never smaller.
 */
const ownSize = new WeakMap<HTMLElement, { width: number; height: number }>();

/** A maximized window (`dialog-maximize.ts`) stays where it is. */
function isMaximized(container: HTMLElement): boolean {
  return container.dataset.maximized !== undefined;
}

function capture(handle: HTMLElement, pointerId: number): void {
  if (typeof handle.setPointerCapture === 'function') {
    handle.setPointerCapture(pointerId);
  }
}

function releaseIfCaptured(handle: HTMLElement, pointerId: number): void {
  if (typeof handle.hasPointerCapture !== 'function' || typeof handle.releasePointerCapture !== 'function') {
    return;
  }
  if (handle.hasPointerCapture(pointerId)) {
    handle.releasePointerCapture(pointerId);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * Fix `container`'s current on-screen box into explicit `position: fixed`
 * pixel styles, overriding any centering (`margin: auto` + `inset: 0`, as
 * used by a modal `<dialog>`) and percentage/viewport size caps so a
 * subsequent pixel-based move or resize is not fought by CSS. Safe to call
 * repeatedly — each call just re-anchors to wherever the box currently is.
 */
function freeze(container: HTMLElement): DOMRect {
  const rect = container.getBoundingClientRect();
  if (!ownSize.has(container)) {
    ownSize.set(container, { width: rect.width, height: rect.height });
  }
  container.style.position = 'fixed';
  container.style.margin = '0';
  container.style.inset = 'auto';
  container.style.left = `${rect.left}px`;
  container.style.top = `${rect.top}px`;
  // Lock the measured box *before* clearing the size caps below: a native
  // <dialog> (and the filter popover) have no explicit width, only
  // `max-width`/`max-height`, so removing those caps without first pinning a
  // width/height lets the box re-shrink-to-fit to its max-content size (e.g.
  // a wide table or long paragraph), which can blow it out to the viewport
  // edge on the very first drag frame (#541).
  container.style.width = `${rect.width}px`;
  container.style.height = `${rect.height}px`;
  container.style.maxWidth = 'none';
  container.style.maxHeight = 'none';
  container.dataset.dragResized = 'true';
  return rect;
}

/**
 * Drag `handle` to move `container` (assumed `position: fixed`), clamped to
 * the visual viewport. A button on the handle is pressed, not dragged.
 */
export function makeDraggable(container: HTMLElement, handle: HTMLElement): void {
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) {
      return;
    }
    const vp = visualViewportRect();
    const width = container.offsetWidth;
    const height = container.offsetHeight;
    const left = clamp(
      startLeft + (event.clientX - startX),
      vp.left + MARGIN,
      vp.left + vp.width - MARGIN - width,
    );
    const top = clamp(
      startTop + (event.clientY - startY),
      vp.top + MARGIN,
      vp.top + vp.height - MARGIN - height,
    );
    container.style.left = `${left}px`;
    container.style.top = `${top}px`;
  };

  const endDrag = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) {
      return;
    }
    releaseIfCaptured(handle, pointerId);
    pointerId = null;
    handle.removeEventListener('pointermove', onPointerMove);
    handle.removeEventListener('pointerup', endDrag);
    handle.removeEventListener('pointercancel', endDrag);
  };

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || isMaximized(container) || (event.target as Element).closest('button')) {
      return;
    }
    const rect = freeze(container);
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    startLeft = rect.left;
    startTop = rect.top;
    capture(handle, pointerId);
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
    event.preventDefault();
  });
}

/** A corner or an edge of a window, by the points of the compass. */
export type ResizeSide = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * Drag `handle` to resize `container` by its `side`, between its own size
 * ({@link ownSize}) and the visual viewport. The opposite side stays where it is.
 */
export function makeResizable(container: HTMLElement, handle: HTMLElement, side: ResizeSide = 'se'): void {
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let start: DOMRect | null = null;

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId || !start) {
      return;
    }
    const vp = visualViewportRect();
    const min = ownSize.get(container) ?? start;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (side.includes('e')) {
      const room = vp.left + vp.width - MARGIN - start.left;
      container.style.width = `${clamp(start.width + dx, min.width, room)}px`;
    } else if (side.includes('w')) {
      const width = clamp(start.width - dx, min.width, start.right - vp.left - MARGIN);
      container.style.width = `${width}px`;
      container.style.left = `${start.right - width}px`;
    }
    if (side.includes('s')) {
      const room = vp.top + vp.height - MARGIN - start.top;
      container.style.height = `${clamp(start.height + dy, min.height, room)}px`;
    } else if (side.includes('n')) {
      const height = clamp(start.height - dy, min.height, start.bottom - vp.top - MARGIN);
      container.style.height = `${height}px`;
      container.style.top = `${start.bottom - height}px`;
    }
  };

  const endResize = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) {
      return;
    }
    releaseIfCaptured(handle, pointerId);
    pointerId = null;
    handle.removeEventListener('pointermove', onPointerMove);
    handle.removeEventListener('pointerup', endResize);
    handle.removeEventListener('pointercancel', endResize);
  };

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) {
      return;
    }
    start = freeze(container);
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    capture(handle, pointerId);
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', endResize);
    handle.addEventListener('pointercancel', endResize);
    event.preventDefault();
  });
}

export type EdgeResizeAxis = 'horizontal' | 'vertical';

/**
 * Drag `handle` (a single edge, not a corner) to resize `container` along one
 * axis — used by the docked, edge-anchored side panel (`openSidePanel`,
 * `src/ui/dialogs/side-panel.ts`) instead of the floating windows above, which is
 * why this reports a size through `onResize` rather than writing
 * `width`/`height` styles itself: the caller (re)applies the panel's CSS for
 * whichever edge is currently docked. `axis`/`sign` are re-invoked on every
 * pointer move (not cached at drag start) so switching the dock position
 * mid-drag — which cannot happen through the UI today, but might if that
 * changes — would still resize sensibly.`sign` returns `1` when dragging away
 * from the anchored edge grows the panel (e.g. a left-docked panel's handle
 * on its right edge) and `-1` when dragging toward it does (e.g. a
 * right-docked panel's handle on its left edge). A double click gives the
 * size it has at first, `usualSize`.
 */
export function makeEdgeResizable(
  handle: HTMLElement,
  axis: () => EdgeResizeAxis,
  sign: () => 1 | -1,
  startSize: () => number,
  minSize: number,
  maxSize: () => number,
  usualSize: number,
  onResize: (size: number) => void,
): void {
  handle.addEventListener('dblclick', () =>
    onResize(clamp(usualSize, minSize, Math.max(minSize, maxSize()))),
  );
  let pointerId: number | null = null;
  let startCoord = 0;
  let baseSize = 0;

  const coordOf = (event: PointerEvent): number => (axis() === 'horizontal' ? event.clientX : event.clientY);

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) {
      return;
    }
    const delta = (coordOf(event) - startCoord) * sign();
    onResize(clamp(baseSize + delta, minSize, Math.max(minSize, maxSize())));
  };

  const endResize = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) {
      return;
    }
    releaseIfCaptured(handle, pointerId);
    pointerId = null;
    handle.removeEventListener('pointermove', onPointerMove);
    handle.removeEventListener('pointerup', endResize);
    handle.removeEventListener('pointercancel', endResize);
  };

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) {
      return;
    }
    pointerId = event.pointerId;
    startCoord = coordOf(event);
    baseSize = startSize();
    capture(handle, pointerId);
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', endResize);
    handle.addEventListener('pointercancel', endResize);
    event.preventDefault();
  });
}
