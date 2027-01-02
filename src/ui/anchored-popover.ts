// SPDX-License-Identifier: MIT
/**
 * A small floating panel next to the control that opened it: the color and
 * border pickers open here when chosen from the toolbar or the right-click
 * menu, so the choice is made where the pointer already is instead of in the
 * side panel. One is open at a time.
 *
 * The toolbar and the right-click menu record where they were used with
 * {@link noteInvoker} just before they run a command; a popover takes that
 * place with {@link takeInvokerPlacement}. A command run from the menu bar, a
 * shortcut or Search Actions finds none, and {@link popoverPlacement} opens the
 * same popover under the active cell instead (design system D-53).
 *
 * Closes on Escape, a pointer press outside it (one on the button that opened it
 * does no more than that), a scroll outside it (unless it
 * {@link openAnchoredPopover stays}), or a window resize. Window blur does not close it, so the browser's own color
 * chooser can be used from inside it.
 */
import { el, focusOnOpen } from './dom';
import { isComposingKey } from './ime';
import { easeHeightChanges } from './height-motion';
import { playOpening } from './opening-motion';
import { keepInViewport, positionPopup, type PopupPlacement } from './popup';
import { closesOnly } from './press-again';

/** How long a recorded invoker stays valid for the command it started. */
const INVOKER_TTL_MS = 1000;

let invoker: { placement: PopupPlacement; at: number } | null = null;
let openClose: (() => void) | null = null;

/** Record where a toolbar button or right-click menu was used, for the popover its command may open. */
export function noteInvoker(placement: PopupPlacement): void {
  invoker = { placement, at: Date.now() };
}

/** Where to open a popover for the command being run now, or null to use the side panel. */
export function takeInvokerPlacement(): PopupPlacement | null {
  const found = invoker && Date.now() - invoker.at <= INVOKER_TTL_MS ? invoker.placement : null;
  invoker = null;
  return found;
}

/**
 * Where a cell-formatting popover opens for the command being run now: beside
 * the toolbar button or right-click menu that ran it, else under the picked
 * object or the active cell when it is on screen, else under the top left of the sheet.
 */
export function popoverPlacement(): PopupPlacement {
  return takeInvokerPlacement() ?? selectionPlacement();
}

function selectionPlacement(): PopupPlacement {
  const grid = document.querySelector<HTMLElement>('.grid-container');
  const area = grid?.getBoundingClientRect() ?? new DOMRect(16, 96, 0, 0);
  const own =
    grid?.querySelector('.sheet-object.selected') ??
    grid?.querySelector('.vgrid-canvas [data-row][data-col].selected');
  const rect = own?.getBoundingClientRect();
  const shown =
    rect !== undefined &&
    rect.bottom > area.top &&
    rect.top < area.bottom &&
    rect.right > area.left &&
    rect.left < area.right;
  return { kind: 'below', rect: shown ? rect : new DOMRect(area.left + 16, area.top, 0, 0) };
}

/** Close the open popover, if any. */
function closeAnchoredPopover(): void {
  openClose?.();
}

/**
 * The element CSS anchor positioning places the popover from, or null when the
 * JavaScript placement does it: the placement is not below an element, the
 * element has left the page (a context menu closes before its command runs),
 * or the browser has no CSS anchor positioning.
 */
function cssAnchorFor(placement: PopupPlacement): HTMLElement | null {
  if (placement.kind !== 'below' || !placement.anchor?.isConnected) {
    return null;
  }
  const supported = typeof CSS !== 'undefined' && CSS.supports('anchor-name: --a');
  return supported ? placement.anchor : null;
}

/** Whether the popover API is there, so the popover is shown in the top layer. */
function hasNativePopover(): boolean {
  return typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';
}

/** Gives each anchored popover its own anchor name, so no two share one. */
let anchorSeq = 0;

/**
 * Open a popover at `placement`, filled by `build` (which gets a `close`
 * function). Resolves when it closes, however that happens.
 */
export function openAnchoredPopover(options: {
  placement: PopupPlacement;
  label: string;
  className?: string;
  /** How to find the button that opened it when that is drawn again meanwhile (see `press-again.ts`). */
  opener?: string;
  /** A small window (the default), or a plain list of choices, like a menu. */
  surface?: 'card' | 'list';
  /** Where to put it: inside a modal dialog it must join the dialog's layer. Default: the page body. */
  container?: HTMLElement;
  /** Whether it stays when something else scrolls: what is chosen in it moves the sheet, and it is not placed by a cell. */
  staysOnScroll?: boolean;
  build: (root: HTMLElement, close: () => void) => void;
}): Promise<void> {
  closeAnchoredPopover();
  return new Promise((resolve) => {
    const root = el('div', {
      className: `floating-${options.surface ?? 'card'} anchored-popover${options.className ? ` ${options.className}` : ''}`,
      attrs: { role: 'dialog', 'aria-modal': 'false', 'aria-label': options.label },
    });
    const native = hasNativePopover();
    if (native) {
      // Shown in the top layer once attached. Escape and outside presses stay handled here (manual).
      root.setAttribute('popover', 'manual');
    }
    let anchored: HTMLElement | null = null;
    const listeners: Array<() => void> = [];
    const on = (target: EventTarget, type: string, handler: (event: Event) => void): void => {
      target.addEventListener(type, handler, true);
      listeners.push(() => target.removeEventListener(type, handler, true));
    };
    let done = false;
    const close = (): void => {
      if (done) {
        return;
      }
      done = true;
      openClose = null;
      for (const off of listeners) {
        off();
      }
      anchored?.style.removeProperty('anchor-name');
      if (native) {
        root.hidePopover();
      }
      root.remove();
      resolve();
    };
    openClose = close;
    root.addEventListener('keydown', (event) => {
      event.stopPropagation(); // keys typed here never reach the grid or app shortcuts
      if (event.key === 'Escape' && !isComposingKey(event)) {
        event.preventDefault();
        close();
      }
    });
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (!target || !root.contains(target)) {
        close();
        if (event.type === 'pointerdown') {
          const { placement, opener } = options;
          closesOnly(event, opener, placement.kind === 'below' ? placement.anchor : undefined);
        }
      }
    };
    on(document, 'pointerdown', outside);
    if (!options.staysOnScroll) {
      on(document, 'scroll', outside);
    }
    on(window, 'resize', close);
    options.build(root, close);
    (options.container ?? document.body).append(root);
    if (native) {
      root.showPopover();
    }
    anchored = cssAnchorFor(options.placement);
    if (anchored) {
      const name = `--anchored-popover-${++anchorSeq}`;
      anchored.style.setProperty('anchor-name', name);
      root.style.setProperty('position-anchor', name);
      root.classList.add('anchored-popover-anchored');
      keepInViewport(root);
    } else {
      positionPopup(root, options.placement);
    }
    playOpening(root);
    easeHeightChanges(root, false);
    const first =
      root.querySelector<HTMLElement>('[data-autofocus]') ??
      root.querySelector<HTMLElement>('button, input, select');
    if (first) {
      focusOnOpen(root, first);
    }
  });
}

/**
 * A popover holding a short form (design system D-53): a title, the form, and
 * a row of buttons with the committing one last (D-49). `build` gets the form
 * body, the button row and `done`, which closes the popover with a value.
 * Resolves with that value, or null when it closes otherwise (Escape, a press
 * outside). Focus goes back to where it was.
 */
export function openFormPopover<T>(options: {
  placement: PopupPlacement;
  title: string;
  className: string;
  build: (body: HTMLElement, buttons: HTMLElement, done: (value: T) => void) => void;
}): Promise<T | null> {
  const before = document.activeElement;
  let result: T | null = null;
  return openAnchoredPopover({
    placement: options.placement,
    label: options.title,
    className: `form-popover ${options.className}`,
    build: (root, close) => {
      const body = el('div', { className: 'form-layout form-popover-body' });
      const buttons = el('div', {
        className: 'button-row button-row-end button-footer form-popover-buttons',
      });
      root.append(
        el('div', { className: 'floating-title anchored-popover-title', text: options.title }),
        body,
        buttons,
      );
      options.build(body, buttons, (value) => {
        result = value;
        close();
      });
    },
  }).then(() => {
    if (before instanceof HTMLElement && before.isConnected && before !== document.body) {
      before.focus({ preventScroll: true });
    }
    return result;
  });
}
