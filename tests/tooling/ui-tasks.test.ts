// SPDX-License-Identifier: MIT
// The task measurements (scripts/ui-check/tasks.mjs) compare runs of the UI
// plan's twelve tasks and the five of handing over a CSV file, so their
// counting rules and the keystroke-level model estimate must stay fixed and
// explainable.
import { describe, expect, it } from 'vitest';
import { TASKS } from '../../scripts/ui-check/tasks-list.mjs';
import {
  actionSeconds,
  countSteps,
  estimateSeconds,
  KLM,
  panelTime,
} from '../../scripts/ui-check/tasks-model.mjs';

describe('the tasks', () => {
  it('are seventeen, with unique ids, and one of them on a phone', () => {
    expect(TASKS).toHaveLength(17);
    expect(new Set(TASKS.map((task) => task.id)).size).toBe(17);
    expect(TASKS.filter((task) => task.size === 'phone').map((task) => task.id)).toEqual(['phone-edit-save']);
  });
});

describe('counting steps', () => {
  it('counts a select as two clicks, a chord as one key and each typed character', () => {
    expect(
      countSteps([
        { kind: 'click', target: 'menu.file' },
        { kind: 'select', target: 'operator', value: 'greaterThan' },
        { kind: 'choose', target: 'sales.csv' },
        { kind: 'key', keys: 'Control+S' },
        { kind: 'type', text: '=SUM(A1:A3)' },
      ]),
    ).toEqual({ clicks: 4, keys: 1, typed: 11, total: 16 });
  });
});

describe('the keystroke-level model estimate', () => {
  const round = (seconds: number) => Math.round(seconds * 10) / 10;

  it('adds M + P + BB for a click and H when the hand moves', () => {
    const click = KLM.M + KLM.P + 2 * KLM.B;
    expect(estimateSeconds([{ kind: 'click' }])).toBe(round(click));
    expect(estimateSeconds([{ kind: 'key', keys: 'Escape' }, { kind: 'click' }])).toBe(
      round(KLM.M + KLM.K + KLM.H + click),
    );
  });

  it('needs no decision for the Enter that ends typing', () => {
    expect(
      estimateSeconds([
        { kind: 'type', text: '15' },
        { kind: 'key', keys: 'Enter' },
      ]),
    ).toBe(round(KLM.M + 3 * KLM.K));
  });

  it('moves no hand on a touch screen', () => {
    const actions = [{ kind: 'type' as const, text: 'a' }, { kind: 'click' as const }];
    expect(estimateSeconds(actions, { touch: true })).toBe(round(KLM.M + KLM.K + KLM.M + KLM.P + 2 * KLM.B));
    expect(estimateSeconds(actions)).toBeGreaterThan(estimateSeconds(actions, { touch: true }));
  });
});

describe('the time with a panel open', () => {
  const round = (seconds: number) => Math.round(seconds * 10) / 10;

  it('adds up the actions that start with a side panel open', () => {
    const actions = [
      { kind: 'click' as const, panel: true },
      { kind: 'type' as const, text: 'Sales', panel: true },
      { kind: 'click' as const, panel: false },
      { kind: 'key' as const, keys: 'Escape', panel: false },
    ];
    const times = actionSeconds(actions);
    expect(panelTime(actions)).toEqual({ seconds: round(times[1] + times[2]), steps: 6, openAtEnd: false });
  });

  it('says when a panel is still open at the end, and is zero without one', () => {
    expect(
      panelTime([
        { kind: 'click', panel: false },
        { kind: 'click', panel: true },
      ]),
    ).toEqual({
      seconds: 0,
      steps: 0,
      openAtEnd: true,
    });
    expect(panelTime([])).toEqual({ seconds: 0, steps: 0, openAtEnd: false });
  });

  it('splits the estimate action by action without changing it', () => {
    const actions = [
      { kind: 'click' as const },
      { kind: 'type' as const, text: '15' },
      { kind: 'key' as const, keys: 'Enter' },
    ];
    const total = actionSeconds(actions).reduce((a, b) => a + b, 0);
    expect(estimateSeconds(actions)).toBe(round(total));
  });
});
