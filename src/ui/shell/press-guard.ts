// SPDX-License-Identifier: MIT
/**
 * Keeps one press from doing two things: a double click on what opens or
 * closes a dialog, a menu or a panel does not also press what comes to be
 * under the pointer, and Enter held down does not press one button after
 * another. Without it a double click on a menu's command could answer the
 * dialog that the command opens before the person has read it.
 */
import { SAME_PRESS_MS } from '../../app/commands';

/** What opens over the page or beside it, each a surface of its own; the rest of the page is one. */
const SURFACES = 'dialog, [role="dialog"], [role="menu"], [role="listbox"], .side-panel, .welcome-screen';

/** A finger or a hand moves this little, in CSS pixels, between the two presses of a double click. */
const SAME_PLACE_PX = 10;

/** What Enter presses. */
const PRESSED_BY_ENTER = 'button, a[href], summary, [role="menuitem"], [role="option"]';

/** The events of one press, in the order they come. */
const PRESS_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const;

interface Press {
  surface: Element | null;
  x: number;
  y: number;
  at: number;
}

function elementOf(event: Event): Element | null {
  return event.target instanceof Element ? event.target : null;
}

/** Whether `next` is the second press of a double click whose first press was on another surface. */
function isPressOnWhatCame(last: Press | null, next: Press): boolean {
  return (
    last !== null &&
    last.surface !== next.surface &&
    next.at - last.at < SAME_PRESS_MS &&
    Math.hypot(next.x - last.x, next.y - last.y) <= SAME_PLACE_PX
  );
}

export function installPressGuard(page: Window): void {
  let last: Press | null = null;
  let isIgnored = false;

  const onPress = (event: MouseEvent): void => {
    if (event.type === 'pointerdown') {
      // When the press was made, not when a busy page came to it.
      const press: Press = {
        surface: elementOf(event)?.closest(SURFACES) ?? null,
        x: event.clientX,
        y: event.clientY,
        at: event.timeStamp,
      };
      const before = event.button === 0 ? last : null;
      isIgnored = isPressOnWhatCame(before, press);
      last = event.button !== 0 ? null : isIgnored ? { ...press, surface: before!.surface } : press;
    }
    // A press from the keyboard or from a script has no pointer: `detail` is 0.
    if (isIgnored && !(event.type === 'click' && event.detail === 0)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  for (const type of PRESS_EVENTS) {
    page.addEventListener(type, onPress, true);
  }

  page.addEventListener(
    'keydown',
    (event) => {
      if (event.repeat && event.key === 'Enter' && elementOf(event)?.closest(PRESSED_BY_ENTER)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
}
