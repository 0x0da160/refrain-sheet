// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPEN_WORD_PAUSE_MS,
  PAUSE_MS,
  typingPaused,
  watchTyping,
} from '../../../src/app/commands/typing-pause';

const type = (isComposing = false): void =>
  void document.body.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing }));
const choose = (): void =>
  void document.body.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));

describe('waiting until the typing pauses', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] });
    watchTyping(document);
  });

  afterEach(() => {
    vi.advanceTimersByTime(OPEN_WORD_PAUSE_MS);
    vi.useRealTimers();
  });

  /** Tells whether the wait that begins now is over, `ms` from now. */
  function wait(): (ms: number) => Promise<boolean> {
    let isOver = false;
    void typingPaused(document).then(() => (isOver = true));
    return async (ms) => {
      await vi.advanceTimersByTimeAsync(ms);
      return isOver;
    };
  }

  it('takes no time when nobody is typing', async () => {
    expect(await wait()(0)).toBe(true);
  });

  it('goes on for as long as there is typing', async () => {
    type();
    const isOver = wait();
    expect(await isOver(PAUSE_MS - 1)).toBe(false);
    type();
    expect(await isOver(PAUSE_MS - 1)).toBe(false);
    expect(await isOver(1)).toBe(true);
  });

  it('leaves the time to choose among the words an input method offers', async () => {
    type(true);
    const isOver = wait();
    expect(await isOver(OPEN_WORD_PAUSE_MS - 1)).toBe(false);
    choose();
    expect(await isOver(PAUSE_MS - 1)).toBe(false);
    expect(await isOver(1)).toBe(true);
  });

  it('ends also when an input method holds the word open', async () => {
    type(true);
    expect(await wait()(OPEN_WORD_PAUSE_MS)).toBe(true);
  });
});
