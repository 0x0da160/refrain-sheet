// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * An open dialog eases to a new height and keeps its top edge
 * (`height-motion.ts`). jsdom has no layout, so the heights are given here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { easeHeightChanges } from '../../src/ui/height-motion';

let height = 200;
let reduced = false;
const animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);

/** A window centered in an 800px high screen, with a note that can be shown. */
function openWindow(keepTop: boolean): { surface: HTMLElement; change: (to: number) => Promise<void> } {
  const surface = document.createElement('div');
  const note = document.createElement('p');
  surface.append(note);
  Object.defineProperty(surface, 'offsetHeight', { get: () => height });
  surface.getBoundingClientRect = () => new DOMRect(0, (800 - height) / 2, 400, height);
  surface.animate = animate;
  document.body.append(surface);
  easeHeightChanges(surface, keepTop);
  return {
    surface,
    change: async (to) => {
      height = to;
      note.hidden = !note.hidden;
      await Promise.resolve();
    },
  };
}

beforeEach(() => {
  height = 200;
  reduced = false;
  animate.mockClear();
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('visualViewport', { width: 400, height: 800, offsetLeft: 0, offsetTop: 0 });
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('a dialog whose content changes', () => {
  it('eases from the old height to the new one and keeps its top edge', async () => {
    const { surface, change } = openWindow(true);
    await change(320);
    expect(animate).toHaveBeenCalledWith(
      [{ height: '200px' }, { height: '320px' }],
      expect.objectContaining({ duration: 200 }),
    );
    expect(surface.style.marginBlock || surface.style.marginTop).toContain('300px');
  });

  it('moves up only when it would run off the screen', async () => {
    const { surface, change } = openWindow(true);
    await change(600);
    expect(surface.style.marginBlock || surface.style.marginTop).toContain('184px');
  });

  it('changes at once for a person who asked for less motion', async () => {
    reduced = true;
    await openWindow(true).change(320);
    expect(animate).not.toHaveBeenCalled();
  });

  it('leaves a window alone that the user has moved, and one that did not change size', async () => {
    const { surface, change } = openWindow(true);
    await change(201);
    surface.dataset.dragResized = 'true';
    await change(400);
    expect(animate).not.toHaveBeenCalled();
    expect(surface.style.marginBlock).toBe('');
  });
});
