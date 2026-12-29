// SPDX-License-Identifier: MIT
/**
 * The end of the launch screen (design system D-88). Until the app has drawn
 * itself, the page shows `#launch` (index.html): the app's own paper and the
 * logotype. Then the paper fades and the logotype moves to where the home
 * screen has it, so nothing blinks out and in again.
 *
 * The app under it is ready from the first moment: `#launch` takes no pointer
 * and no focus. How long each part takes, and what changes with less motion
 * asked for, is in src/styles/launch.css.
 */

/** What the launch screen gives way to: the home screen (src/ui/welcome-screen.ts). */
interface Home {
  settledLogotype(): Promise<HTMLElement | null>;
}

/** Hands the page over from the launch screen to the app, which is drawn under it. */
export async function endLaunch(home: Home): Promise<void> {
  const launch = document.getElementById('launch');
  const mark = launch?.querySelector<HTMLElement>('.launch-mark');
  if (!launch || !mark) {
    return;
  }
  const settled = await home.settledLogotype();
  // Asked for less motion: the mark fades where it is, and nothing travels.
  const logotype = globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches ? null : settled;
  if (logotype) {
    const from = mark.getBoundingClientRect();
    const to = logotype.getBoundingClientRect();
    launch.style.setProperty('--launch-x', `${to.left - from.left}px`);
    launch.style.setProperty('--launch-y', `${to.top - from.top}px`);
    // One logotype on screen, not two, until the moving one is in its place.
    logotype.style.visibility = 'hidden';
  }
  launch.dataset.ending = logotype ? 'home' : 'away';
  const moving = launch.getAnimations?.({ subtree: true }) ?? [];
  await Promise.allSettled(moving.map((animation) => animation.finished));
  if (logotype) {
    logotype.style.visibility = '';
  }
  launch.remove();
}
