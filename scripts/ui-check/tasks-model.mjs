// SPDX-License-Identifier: MIT
// How ./tasks.mjs turns the recorded actions of a task into its numbers: the
// step count, the keystroke-level model estimate and the time spent with a
// side panel open. Pure, so
// tests/tooling/ui-tasks.test.ts can check it.

/**
 * @typedef {object} RecordedAction
 * @property {'click' | 'key' | 'type' | 'select' | 'choose'} kind
 * @property {string} [target]
 * @property {string} [keys]
 * @property {string} [text]
 * @property {string} [value]
 * @property {boolean} [panel] Whether a side panel was open once the action was done.
 */

/**
 * Keystroke-level model operator times, in seconds (Card, Moran and Newell):
 * K a key press (an average typist), P pointing with the mouse, B a button
 * press or release, H moving a hand between keyboard and mouse, M deciding
 * what to do next.
 */
export const KLM = { K: 0.28, P: 1.1, B: 0.1, H: 0.4, M: 1.35 };

/**
 * Counts the steps of a list of recorded actions.
 *
 * @param {RecordedAction[]} actions
 * @returns {{ clicks: number; keys: number; typed: number; total: number }}
 */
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
 * The keystroke-level model time of each action, in seconds. Each click is
 * M + P + BB (plus K for a held modifier, and P + BB more to choose a
 * <select> option); each key or typed string is M + K per key, except that
 * the Enter or Tab ending what was just typed needs no M. Changing hands adds
 * H, except on a touch screen.
 *
 * @param {RecordedAction[]} actions
 * @param {{ touch?: boolean }} [options]
 * @returns {number[]}
 */
export function actionSeconds(actions, { touch = false } = {}) {
  const times = [];
  let hand = null;
  let previous = null;
  for (const action of actions) {
    let seconds = 0;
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
    times.push(seconds);
    previous = action;
  }
  return times;
}

const tenths = (seconds) => Math.round(seconds * 10) / 10;

/**
 * The keystroke-level model estimate of the whole task, in seconds (see {@link actionSeconds}).
 *
 * @param {RecordedAction[]} actions
 * @param {{ touch?: boolean }} [options]
 * @returns {number}
 */
export function estimateSeconds(actions, options = {}) {
  return tenths(actionSeconds(actions, options).reduce((a, b) => a + b, 0));
}

/**
 * How long, by the same model, the person works while a side panel is open
 * beside or over the table: the time of each action that starts with a panel
 * open (`panel` on the action before it), the steps those actions take, and
 * whether a panel is still open when the task ends. Popovers, menus and the
 * small find bar leave the table as it is and do not count.
 *
 * @param {RecordedAction[]} actions
 * @param {{ touch?: boolean }} [options]
 * @returns {{ seconds: number; steps: number; openAtEnd: boolean }}
 */
export function panelTime(actions, options = {}) {
  const times = actionSeconds(actions, options);
  let seconds = 0;
  let steps = 0;
  actions.forEach((action, i) => {
    if (i === 0 || !actions[i - 1].panel) return;
    seconds += times[i];
    steps += countSteps([action]).total;
  });
  return { seconds: tenths(seconds), steps, openAtEnd: Boolean(actions.at(-1)?.panel) };
}
