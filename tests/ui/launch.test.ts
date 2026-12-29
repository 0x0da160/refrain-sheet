// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The launch screen hands over to the app (`launch.ts`, design system D-88).
 * jsdom has no layout and no animations, so both are given here;
 * scripts/ui-check/launch.mjs checks the real ones.
 */
import { readFileSync } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endLaunch } from '../../src/ui/launch';

let reduced = false;
let finish: () => void;

/** The launch screen of index.html, with its mark at 100, 160. */
function showLaunch(): HTMLElement {
  const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
  const launch = document.importNode(page.getElementById('launch')!, true);
  document.body.append(launch);
  launch.querySelector('.launch-mark')!.getBoundingClientRect = () => new DOMRect(100, 160, 210, 44);
  const finished = new Promise<void>((done) => {
    finish = done;
  });
  launch.getAnimations = () => [{ finished } as unknown as Animation];
  return launch;
}

function homeLogotype(): HTMLElement {
  const logotype = document.createElement('img');
  logotype.getBoundingClientRect = () => new DOMRect(100, 90, 210, 44);
  document.body.append(logotype);
  return logotype;
}

beforeEach(() => {
  reduced = false;
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('the end of the launch screen', () => {
  it('moves the logotype to its place on the home screen, and leaves one of them on screen', async () => {
    const launch = showLaunch();
    const logotype = homeLogotype();
    const ended = endLaunch({ settledLogotype: () => Promise.resolve(logotype) });
    await vi.waitFor(() => expect(launch.dataset.ending).toBe('home'));
    expect(launch.style.getPropertyValue('--launch-x')).toBe('0px');
    expect(launch.style.getPropertyValue('--launch-y')).toBe('-70px');
    expect(logotype.style.visibility).toBe('hidden');
    finish();
    await ended;
    expect(logotype.style.visibility).toBe('');
    expect(launch.isConnected).toBe(false);
  });

  it('fades where it is when there is no home screen to go to', async () => {
    const launch = showLaunch();
    const ended = endLaunch({ settledLogotype: () => Promise.resolve(null) });
    await vi.waitFor(() => expect(launch.dataset.ending).toBe('away'));
    finish();
    await ended;
    expect(launch.isConnected).toBe(false);
  });

  it('moves nothing, and hides nothing, when less motion is asked for', async () => {
    reduced = true;
    const launch = showLaunch();
    const logotype = homeLogotype();
    const ended = endLaunch({ settledLogotype: () => Promise.resolve(logotype) });
    await vi.waitFor(() => expect(launch.dataset.ending).toBe('away'));
    expect(logotype.style.visibility).toBe('');
    finish();
    await ended;
    expect(launch.isConnected).toBe(false);
  });

  it('is hidden from screen readers and says nothing of its own', () => {
    const launch = showLaunch();
    expect(launch.getAttribute('aria-hidden')).toBe('true');
    expect(launch.textContent?.trim()).toBe('');
  });
});
