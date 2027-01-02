// SPDX-License-Identifier: MIT
/**
 * The app's own tooltip, the same everywhere: on a bar, in a panel, in a
 * dialog, in a message. A browser's `title` tooltip waits about a second and
 * cannot be made faster, which is too slow for a row of icons; this one
 * appears after {@link SHOW_DELAY_MS}, and at once while moving from one
 * button to the next. It is `.app-tooltip` in the design system's
 * `surface.css`, and is shown in the top layer, so it is above an open dialog
 * too (D-14).
 *
 * A control opts in with `data-tooltip` (the text; a disabled reason goes on a
 * second line) and keeps its own `aria-label`, so the tooltip is visual only
 * and never the accessible name. One that says more than the name is set with
 * {@link setTooltip} or {@link tooltipAttrs}, which describe the control to a
 * screen reader too. Over the sheet (`data-tooltip-slow`) it waits longer,
 * since the pointer crosses cells on its way. Touch presses show nothing.
 * Text is set with `textContent`, never HTML.
 */

/** How long the pointer rests on a button before its tooltip shows. */
export const SHOW_DELAY_MS = 300;
/** The same over the sheet, where the pointer passes many cells. */
const SLOW_DELAY_MS = 900;
/** After a tooltip hides, the next one within this long shows at once. */
const WARM_MS = 500;
/** Gap between the button and the tooltip. */
const GAP_PX = 6;
/** The longest text shown; a cell's value or a comment can be a whole page. */
const MAX_CHARS = 500;
/** Fields a person types in: a tooltip on each focus would cover what is under them. */
const TEXT_FIELD = 'input, textarea, select, [contenteditable]';

/** The attributes of a tooltip that says more than the control's name does. */
export function tooltipAttrs(text: string): Record<string, string> {
  return text === '' ? {} : { 'data-tooltip': text, 'aria-description': text };
}

/** Gives `node` a tooltip that says more than its name does; '' takes it away. */
export function setTooltip(node: HTMLElement, text: string): void {
  if (text === '') {
    if (node.dataset.tooltip !== undefined) {
      delete node.dataset.tooltip;
      node.removeAttribute('aria-description');
    }
    return;
  }
  node.dataset.tooltip = text;
  node.setAttribute('aria-description', text);
}

let tip: HTMLElement | null = null;
let showTimer: ReturnType<typeof setTimeout> | null = null;
let shownFor: HTMLElement | null = null;
let hiddenAt = 0;
/** The button last pressed: no tooltip on it again until the pointer leaves it. */
let pressedOn: HTMLElement | null = null;

function tipElement(doc: Document): HTMLElement {
  if (!tip || tip.ownerDocument !== doc || !tip.isConnected) {
    tip = doc.createElement('div');
    tip.className = 'app-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.setAttribute('aria-hidden', 'true');
    tip.hidden = true;
    if (typeof tip.showPopover === 'function') {
      tip.setAttribute('popover', 'manual');
    }
    doc.body.append(tip);
  }
  return tip;
}

/** Whether `node` is shown as a popover now. */
function inTopLayer(node: HTMLElement): boolean {
  return node.hasAttribute('popover') && node.matches(':popover-open');
}

function show(target: HTMLElement): void {
  const full = target.dataset.tooltip;
  if (!full || !target.isConnected) {
    return;
  }
  const text = full.length > MAX_CHARS ? `${full.slice(0, MAX_CHARS)}…` : full;
  const doc = target.ownerDocument;
  const node = tipElement(doc);
  node.replaceChildren(
    ...text.split('\n').map((line, i) => {
      const span = doc.createElement('span');
      span.className = i === 0 ? 'app-tooltip-line' : 'app-tooltip-line app-tooltip-note';
      span.textContent = line;
      return span;
    }),
  );
  node.hidden = false;
  if (inTopLayer(node)) {
    node.hidePopover();
  }
  if (node.hasAttribute('popover')) {
    // Shown again each time: above a dialog or a popover opened since the last one.
    node.showPopover();
  }
  // Below the button, or above when there is no room; kept inside the window.
  const box = target.getBoundingClientRect();
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const view = doc.documentElement;
  const left = Math.max(4, Math.min(box.left + box.width / 2 - width / 2, view.clientWidth - width - 4));
  const below = box.bottom + GAP_PX;
  const top = below + height > view.clientHeight ? box.top - GAP_PX - height : below;
  node.style.left = `${Math.round(left)}px`;
  node.style.top = `${Math.round(Math.max(4, top))}px`;
  shownFor = target;
}

/** Hide the tooltip if its button was replaced (a surface re-rendered under the pointer). */
export function dropDetachedTooltip(): void {
  if (shownFor && !shownFor.isConnected) {
    hideTooltip();
  }
}

/** Hide the tooltip now (and cancel one about to show). */
export function hideTooltip(): void {
  if (showTimer !== null) {
    clearTimeout(showTimer);
    showTimer = null;
  }
  if (tip && !tip.hidden) {
    if (inTopLayer(tip)) {
      tip.hidePopover();
    }
    tip.hidden = true;
    hiddenAt = Date.now();
  }
  shownFor = null;
}

function schedule(target: HTMLElement): void {
  if (shownFor === target) {
    return;
  }
  const slow = target.closest('[data-tooltip-slow]') !== null;
  const warm = !slow && (shownFor !== null || Date.now() - hiddenAt < WARM_MS);
  hideTooltip();
  if (warm) {
    show(target);
  } else {
    showTimer = setTimeout(
      () => {
        showTimer = null;
        show(target);
      },
      slow ? SLOW_DELAY_MS : SHOW_DELAY_MS,
    );
  }
}

function tooltipTarget(node: EventTarget | null): HTMLElement | null {
  return node instanceof Element ? node.closest<HTMLElement>('[data-tooltip]') : null;
}

const installed = new WeakSet<Document>();

/**
 * Show the tooltip of every `[data-tooltip]` control of the page, wherever it
 * stands. Once per page: a second call does nothing. It listens on the way
 * down, since a dialog or a popover keeps the keys pressed in it to itself.
 */
export function installTooltips(doc: Document = document): void {
  if (installed.has(doc)) {
    return;
  }
  installed.add(doc);
  const on = <K extends keyof DocumentEventMap>(
    type: K,
    handler: (event: DocumentEventMap[K]) => void,
  ): void => doc.addEventListener(type, handler, { capture: true, passive: true });
  on('pointerover', (event) => {
    dropDetachedTooltip();
    // Not for a finger, nor while something is dragged.
    if (event.pointerType === 'touch' || event.buttons !== 0) {
      return;
    }
    const target = tooltipTarget(event.target);
    if (target && target !== pressedOn) {
      schedule(target);
    }
  });
  on('pointerout', (event) => {
    const from = tooltipTarget(event.target);
    const to = tooltipTarget(event.relatedTarget);
    if (from && from !== to) {
      pressedOn = null;
      hideTooltip();
    }
  });
  // Keyboard focus shows the tooltip too; a pointer press never keeps one up.
  // A dialog opened with a finger gives its title the focus, which Safari
  // takes for a keyboard's.
  let touched = false;
  on('focusin', (event) => {
    const target = tooltipTarget(event.target);
    if (target && !touched && target.matches(':focus-visible') && !target.matches(TEXT_FIELD)) {
      schedule(target);
    }
  });
  on('focusout', () => hideTooltip());
  on('pointerdown', (event) => {
    touched = event.pointerType === 'touch';
    pressedOn = tooltipTarget(event.target);
    hideTooltip();
  });
  on('keydown', () => {
    touched = false;
    hideTooltip();
  });
  on('scroll', () => hideTooltip());
}
