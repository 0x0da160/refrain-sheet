// SPDX-License-Identifier: MIT
/** The text on a shape: parts with looks of their own, and how far it stays from the edges of its area. */
import {
  charFormats,
  type RunFormat,
  runsForText,
  runsFromChars,
  type TextRun,
  withoutRunKey,
} from '../rich-text';
import type { SheetObject } from './objects';

/** Left, top, right and bottom, in pixels at 100%. */
export type TextInsets = [left: number, top: number, right: number, bottom: number];

/** Those of a shape that says nothing: a tenth of an inch across and half of that down. */
export const TEXT_INSETS: Readonly<TextInsets> = [9.6, 4.8, 9.6, 4.8];
export const MAX_TEXT_INSET = 1000;

export const insetsValid = (insets: TextInsets): boolean =>
  Array.isArray(insets) &&
  insets.length === 4 &&
  insets.every((inset) => typeof inset === 'number' && inset >= 0 && inset <= MAX_TEXT_INSET);

/** The settings of a shape that are the look of its text; its parts can have each of them too. */
export const TEXT_LOOKS = [
  ...(['bold', 'italic', 'underline', 'strike', 'textColor', 'fontFamily', 'fontSize'] as const),
];
export type TextLook = (typeof TEXT_LOOKS)[number];

/** The parts of the text with looks of their own, or null when all of it looks the same. */
export const objectRuns = ({ text, runs }: SheetObject): readonly TextRun[] | null =>
  runsForText(runs, text ?? '');

/** Where a character of a text comes from after a change. */
export interface Origin {
  /** The character of the text before that it looks like (its place; past the end when there is none). */
  from: number;
  /** Whether it is that character, not a new one. */
  isKept: boolean;
}

/**
 * Where each character of `after` comes from in `before`: what the texts start
 * and end with stays, and a new character looks like the first one it is typed
 * over, else like the one before it.
 */
export function originsOf(before: string, after: string): Origin[] {
  const most = Math.min(before.length, after.length);
  let [head, tail] = [0, 0];
  while (head < most && before[head] === after[head]) head += 1;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  const like = before.length - tail > head ? head : Math.max(0, head - 1);
  return Array.from({ length: after.length }, (_, i): Origin => {
    if (i < head) return { from: i, isKept: true };
    const isKept = i >= after.length - tail;
    return { from: isKept ? i - after.length + before.length : like, isKept };
  });
}

const without = (o: SheetObject, ...keys: ReadonlyArray<keyof SheetObject>): SheetObject =>
  Object.fromEntries(
    Object.entries(o).filter(([key]) => !(keys as readonly string[]).includes(key)),
  ) as unknown as SheetObject;

/** `o` with `text`, whose parts keep the looks they had. */
export function withObjectText(o: SheetObject, text: string): SheetObject {
  const rest = without(o, 'text', 'runs');
  if (text === '') {
    return rest;
  }
  const known = objectRuns(o);
  const formats = charFormats(known);
  const origins = known ? originsOf(o.text ?? '', text) : [];
  const runs = runsFromChars(
    text,
    origins.map(({ from }) => formats[from] ?? {}),
  );
  return { ...rest, text, ...(runs ? { runs } : {}) };
}

/** `o` with the setting `key` of its text at `value` (undefined: the usual one), for all of the text. */
export function withTextLook<K extends TextLook>(
  o: SheetObject,
  key: K,
  value: SheetObject[K] | undefined,
): SheetObject {
  let runs = o.runs && withoutRunKey(o.runs, key);
  if (key === 'underline') runs = runs && withoutRunKey(runs, 'doubleUnderline');
  return {
    ...without(o, key, 'runs'),
    ...(value === undefined ? {} : { [key]: value }),
    ...(runs ? { runs } : {}),
  };
}

/** How each character of the text looks: as its part does, and in what that leaves open as all of the text. */
export function charLooks(o: SheetObject): RunFormat[] {
  const { bold, italic, underline, strike, textColor, fontFamily, fontSize } = o;
  const whole: RunFormat = { bold, italic, underline, strike, textColor, fontFamily, fontSize };
  const runs = objectRuns(o);
  if (!runs) {
    return Array.from({ length: (o.text ?? '').length }, () => whole);
  }
  // The characters of a part share its look.
  const looks = new Map<RunFormat, RunFormat>();
  return charFormats(runs).map((own) => {
    const known = looks.get(own) ?? { ...whole, ...own };
    looks.set(own, known);
    return known;
  });
}
