// SPDX-License-Identifier: MIT
/** The shadow that a shape or a picture casts on what is behind it (`SheetObject.shadow`). */
import { normalizeHexColor } from '../cell/style';

export interface ObjectShadow {
  /** `#rrggbb`. */
  color: string;
  /** How much shows through it, in percent. */
  clear: number;
  /** How wide its edge is, and how far it is from the object, in pixels at 100% zoom. */
  blur: number;
  distance: number;
  /** Which way it falls, in degrees clockwise from the right, 0 ≤ angle < 360. */
  angle: number;
  /** It turns with the object. Left out: it falls the same way however that is turned. */
  turns?: true;
}

/** The largest blur and distance, in pixels: those of the format, 100 and 200 points. */
export const [MAX_SHADOW_BLUR, MAX_SHADOW_DISTANCE] = [133, 267];

const within = (value: unknown, max: number): boolean =>
  typeof value === 'number' && value >= 0 && value <= max;

export const shadowValid = (shadow: ObjectShadow): boolean =>
  typeof shadow === 'object' &&
  shadow !== null &&
  typeof shadow.color === 'string' &&
  normalizeHexColor(shadow.color) === shadow.color &&
  within(shadow.clear, 100) &&
  within(shadow.blur, MAX_SHADOW_BLUR) &&
  within(shadow.distance, MAX_SHADOW_DISTANCE) &&
  within(shadow.angle, 360) &&
  shadow.angle < 360 &&
  (shadow.turns === undefined || shadow.turns === true);

/** How far a shadow is moved from an object that is turned by `rotation`, in the directions of the object itself. */
export function shadowOffset(
  { angle, distance, turns }: ObjectShadow,
  rotation = 0,
): [across: number, down: number] {
  const way = ((angle - (turns ? 0 : rotation)) * Math.PI) / 180;
  return [Math.cos(way) * distance, Math.sin(way) * distance];
}
