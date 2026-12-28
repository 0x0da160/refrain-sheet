// SPDX-License-Identifier: MIT
/// <reference lib="es2022.intl" />
/** Comparing two texts line by line, and two lines or values word by word. */
import { looseText } from './loose';
import { matchSame, matchSameNow, pairSimilar, weave, type Pace } from './sequence';
import { noSteps, type Step, type StepCounts } from './tables';

export interface CompareLinesOptions {
  /** Count a different writing of the same line as no difference. */
  ignoreStyle?: boolean;
  /** The lines are rows of a CSV or TSV file: a separator ends a word. */
  cells?: boolean;
}

export interface LineComparison {
  left: string[];
  right: string[];
  steps: Step[];
  counts: StepCounts;
}

/** A stretch of a line that both sides have, or only this one. */
export interface Stretch {
  text: string;
  same: boolean;
}

/** Longer texts are compared as one stretch between their common start and end. */
const MAX_WORDS_TEXT = 20_000;

// Undefined in Firefox before version 125. The rules for word ends are the
// same for every language here; Japanese needs a dictionary, which any locale has.
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;

const wordsOf = (text: string): string[] =>
  segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : Array.from(text);

/**
 * The words of `text`. In a row of a CSV file the separators are cut out
 * first: `43,1260` is two values, and read as words it is one number.
 */
function split(text: string, cells: boolean): string[] {
  return cells ? text.split(/([,\t"])/).flatMap((part) => (part === '' ? [] : wordsOf(part))) : wordsOf(text);
}

/** The lines of a text, without the empty one after its last line ending. */
export function linesOf(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function joinStretches(words: readonly string[], same: Uint8Array): Stretch[] {
  const out: Stretch[] = [];
  words.forEach((text, i) => {
    const last = out[out.length - 1];
    if (last && last.same === (same[i] === 1)) last.text += text;
    else out.push({ text, same: same[i] === 1 });
  });
  return out;
}

/** How many characters two texts share at their start, and then at their end. */
function sharedEnds(left: string, right: string): { start: number; end: number } {
  const shorter = Math.min(left.length, right.length);
  let start = 0;
  while (start < shorter && left[start] === right[start]) start++;
  let end = 0;
  while (end < shorter - start && left[left.length - 1 - end] === right[right.length - 1 - end]) end++;
  return { start, end };
}

/** Whether `text` would be cut inside one character at `i`. */
const splitsCharacter = (text: string, i: number): boolean => /^[\udc00-\udfff]/.test(text.slice(i, i + 1));

/**
 * Two values without most of a long start and end that they share, so that a
 * place with room for a few words shows where they differ. `kept` characters of
 * each stay beside the difference.
 */
export function aroundDifference(left: string, right: string, kept = 8): { left: string; right: string } {
  const { start, end } = sharedEnds(left, right);
  let from = start > kept * 2 ? start - kept : 0;
  if (splitsCharacter(left, from)) from--;
  let until = end > kept * 2 ? end - kept : 0;
  if (splitsCharacter(left, left.length - until)) until--;
  const cut = (text: string): string =>
    (from > 0 ? '…' : '') + text.slice(from, text.length - until) + (until > 0 ? '…' : '');
  return { left: cut(left), right: cut(right) };
}

/** What stands between the common start and the common end of two long texts. */
function compareEnds(left: string, right: string): { left: Stretch[]; right: Stretch[] } {
  const { start, end } = sharedEnds(left, right);
  const cut = (text: string): Stretch[] =>
    [
      { text: text.slice(0, start), same: true },
      { text: text.slice(start, text.length - end), same: false },
      { text: text.slice(text.length - end), same: true },
    ].filter((part) => part.text !== '');
  return { left: cut(left), right: cut(right) };
}

/** Two values or lines cut into stretches that are the same and ones that differ. */
export function compareWords(
  left: string,
  right: string,
  cells = false,
): { left: Stretch[]; right: Stretch[] } {
  if (left.length + right.length > MAX_WORDS_TEXT) {
    return compareEnds(left, right);
  }
  const a = split(left, cells);
  const b = split(right, cells);
  const inLeft = new Uint8Array(a.length);
  const inRight = new Uint8Array(b.length);
  for (const [i, j] of matchSameNow(a, b)) {
    inLeft[i] = 1;
    inRight[j] = 1;
  }
  return { left: joinStretches(a, inLeft), right: joinStretches(b, inRight) };
}

/** Compares two texts line by line; see {@link Step}. Lines are never reported as moved. */
export async function compareLines(
  leftText: string,
  rightText: string,
  options: CompareLinesOptions = {},
  pace: Pace = () => null,
): Promise<LineComparison> {
  const left = linesOf(leftText);
  const right = linesOf(rightText);
  const cells = options.cells ?? false;
  const key = (line: string): string => (options.ignoreStyle ? looseText(line) : line);
  const bagsLeft: Array<Set<string> | undefined> = [];
  const bagsRight: Array<Set<string> | undefined> = [];
  const bag = (line: string): Set<string> =>
    new Set(split(line.slice(0, MAX_WORDS_TEXT), cells).filter((word) => word.trim() !== ''));
  const alike = (i: number, j: number): number => {
    if (looseText(left[i]) === looseText(right[j])) return 1;
    const a = (bagsLeft[i] ??= bag(left[i]));
    const b = (bagsRight[j] ??= bag(right[j]));
    let shared = 0;
    for (const word of a) {
      if (b.has(word)) shared++;
    }
    return (2 * shared) / Math.max(1, a.size + b.size);
  };
  const same = await matchSame(left.map(key), right.map(key), pace);
  const pairs = await pairSimilar(same, left.length, right.length, alike, pace);
  const steps = weave(pairs, left.length, right.length) as Step[];
  const counts = noSteps();
  for (const step of steps) {
    if (step.left < 0) step.kind = 'added';
    else if (step.right < 0) step.kind = 'removed';
    else {
      const a = left[step.left];
      const b = right[step.right];
      const loose = a !== b && looseText(a) === looseText(b);
      step.kind = a === b || (loose && options.ignoreStyle) ? 'same' : loose ? 'style' : 'changed';
    }
    counts[step.kind]++;
  }
  return { left, right, steps, counts };
}
