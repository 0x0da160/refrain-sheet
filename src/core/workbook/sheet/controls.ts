// SPDX-License-Identifier: MIT
/**
 * The parts of a form over the cells, such as a button or a checkbox. The app
 * shows and prints one as its file has it, and pressing it does nothing: what
 * it would do is a macro, or in a cell it is tied to. It is a rectangle whose
 * text is its label, which is also what a reader without controls shows.
 */
import type { TextArea } from '../shape';

const CONTROL_TYPES = [
  ...(['button', 'checkbox', 'radio', 'group', 'list', 'dropdown'] as const),
  ...(['spinner', 'scrollbar', 'label'] as const),
] as const;
export type ControlType = (typeof CONTROL_TYPES)[number];

export interface ObjectControl {
  readonly type: ControlType;
  /** Checkbox and radio button only: chosen, or neither chosen nor not. Left out: not chosen. */
  readonly state?: 'on' | 'mixed';
  /** Shown on the screen only, as a button usually is. */
  readonly unprinted?: true;
}

export const hasState = ({ type }: ObjectControl): boolean => type === 'checkbox' || type === 'radio';

/** `value` as a control, copied to exactly its keys, or null when it is none. */
export function toControl(value: unknown): ObjectControl | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { type, state, unprinted } = value as Readonly<Record<string, unknown>>;
  const known = CONTROL_TYPES.find((name) => name === type);
  const isValid =
    known !== undefined &&
    (state === undefined || ((state === 'on' || state === 'mixed') && hasState({ type: known }))) &&
    (unprinted === undefined || unprinted === true);
  return isValid
    ? {
        type: known,
        ...(state === undefined ? {} : { state: state as ObjectControl['state'] }),
        ...(unprinted === undefined ? {} : { unprinted }),
      }
    : null;
}

/** The side of the box of a checkbox, and how far it is from the left; px at 100%. */
export const MARK_SIZE = 13;
export const MARK_LEFT = 2;
/** How wide the arrow of a drop-down list is, and how far down the frame of a group begins, around its label; px at 100%. */
export const ARROW_WIDTH = 17;
export const GROUP_TOP = 7;
const GROUP_LEFT = 9;

/** Where the text of a control goes in its box of `w` by `h` pixels. */
export function controlTextArea({ type }: ObjectControl, w: number, h: number): TextArea {
  switch (type) {
    case 'checkbox':
    case 'radio':
      return [Math.min(w, MARK_LEFT + MARK_SIZE), 0, w, h];
    case 'dropdown':
      return [0, 0, Math.max(0, w - ARROW_WIDTH), h];
    case 'group':
      return [Math.min(w, GROUP_LEFT), 0, w, h];
    default:
      return [0, 0, w, h];
  }
}
