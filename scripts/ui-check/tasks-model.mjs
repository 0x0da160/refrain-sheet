// SPDX-License-Identifier: MIT
// How ./tasks.mjs turns the recorded actions of a task into its numbers: the
// step count and the keystroke-level model estimate. Pure, so
// tests/tooling/ui-tasks.test.ts can check it.

/**
 * Keystroke-level model operator times, in seconds (Card, Moran and Newell):
 * K a key press (an average typist), P pointing with the mouse, B a button
 * press or release, H moving a hand between keyboard and mouse, M deciding
 * what to do next.
 */
export const KLM = { K: 0.28, P: 1.1, B: 0.1, H: 0.4, M: 1.35 };

/** Counts the steps of a list of recorded actions. */
export function countSteps(actions) {
  let clicks = 0;
  let keys = 0;
  let typed = 0;
  for (const action of actions) {
    if (action.kind === 'click' || action.kind === 'choose') clicks += 1;
    else if (action.kind === 'select') clicks += 2;
    else if (action.kind === 'key') keys += 1;
    else if (action.kind === 'type') typed += [...action.text].length;
  }
  return { clicks, keys, typed, total: clicks + keys + typed };
}

/**
 * The keystroke-level model estimate, in seconds. Each click is M + P + BB
 * (plus K for a held modifier, and P + BB more to choose a <select> option);
 * each key or typed string is M + K per key, except that the Enter or Tab
 * ending what was just typed needs no M. Changing hands adds H, except on a
 * touch screen.
 */
export function estimateSeconds(actions, { touch = false } = {}) {
  let seconds = 0;
  let hand = null;
  let previous = null;
  for (const action of actions) {
    const pointing = action.kind === 'click' || action.kind === 'select' || action.kind === 'choose';
    if (pointing) {
      if (hand === 'keyboard' && !touch) seconds += KLM.H;
      seconds += KLM.M + KLM.P + 2 * KLM.B;
      if (action.keys) seconds += KLM.K; // a modifier held while clicking
      if (action.kind === 'select') seconds += KLM.P + 2 * KLM.B;
      hand = 'mouse';
    } else {
      if (hand === 'mouse' && !touch) seconds += KLM.H;
      const ending = action.kind === 'key' && previous?.kind === 'type' && /^(Enter|Tab)$/.test(action.keys);
      if (!ending) seconds += KLM.M;
      const presses = action.kind === 'type' ? [...action.text].length : action.keys.split('+').length;
      seconds += KLM.K * presses;
      hand = 'keyboard';
    }
    previous = action;
  }
  return Math.round(seconds * 10) / 10;
}
