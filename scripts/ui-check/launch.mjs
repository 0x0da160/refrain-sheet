// SPDX-License-Identifier: MIT
// The start of the app never shows a blank page, run by
// scripts/ui-check/index.mjs in headless Chromium against the built app.
//
// It holds the app's script back, as a slow machine or network does, and looks
// at what the page shows meanwhile (design system D-88): the paper and the
// logotype of the theme the person chose, also when the system's is the other
// one, about where the home screen has it. Then it lets the script run: the
// home screen can be used while the logotype still moves, and in the end one
// logotype is left, the home screen's own.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global document, getComputedStyle, localStorage, window */

/** How far the logotype may have to move without recent files: more is a jump. */
const MOST_MOVED = 24;

/** The theme chosen in Settings, the system's, and whether the launch screen is dark. */
const THEMES = [
  { choice: null, system: 'light', dark: false },
  { choice: null, system: 'dark', dark: true },
  { choice: 'light', system: 'dark', dark: false },
  { choice: 'dark', system: 'light', dark: true },
];
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 1366, height: 600 },
  { width: 390, height: 664 },
];

/** Opens the app with its main script held back, until `release` is called. */
async function openHeld(browser, url, { choice, system, viewport, locale }) {
  const context = await browser.newContext({ viewport, locale, colorScheme: system });
  const page = await context.newPage();
  let release = () => {};
  const held = new Promise((done) => {
    release = done;
  });
  await page.route('**/assets/index-*.js', async (route) => {
    await held;
    await route.continue();
  });
  if (choice) {
    await page.addInitScript((theme) => localStorage.setItem('refrain-csv-html.theme', theme), choice);
  }
  await page.goto(url, { waitUntil: 'commit' });
  // Drawn: the style sheet, which nothing is painted before, is there as well.
  await page.waitForFunction(
    () => {
      const launch = document.getElementById('launch');
      return launch !== null && getComputedStyle(launch).position === 'fixed';
    },
    undefined,
    { timeout: 5_000 },
  );
  return { context, page, release };
}

/**
 * @param {import('playwright').Browser} browser
 * @param {string} url the built index.html
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkLaunch(browser, url) {
  const errors = [];
  const runs = [
    ...THEMES.map((theme) => ({ ...theme, viewport: VIEWPORTS[0], locale: 'ja-JP' })),
    ...VIEWPORTS.map((viewport) => ({ ...THEMES[0], viewport, locale: 'en-US' })),
  ];
  for (const run of runs) {
    const name = `launch (${run.choice ?? 'default'} theme on a ${run.system} system, ${run.viewport.width}×${run.viewport.height}, ${run.locale})`;
    const { context, page, release } = await openHeld(browser, url, run);
    page.on('pageerror', (error) => errors.push(`${name}: page error: ${error.message}`));

    const shown = await page.evaluate(() => {
      const logotypes = [...document.querySelectorAll('.launch-logotype')].filter(
        (image) => image.getClientRects().length > 0,
      );
      const [red] = getComputedStyle(document.querySelector('.launch-paper'))
        .backgroundColor.match(/\d+/g)
        .map(Number);
      return {
        dark: red < 128,
        logotypes: logotypes.map((image) => image.classList.contains('launch-logotype-dark')),
        top: logotypes[0].getBoundingClientRect().top,
      };
    });
    if (shown.dark !== run.dark)
      errors.push(`${name}: the page waits on ${shown.dark ? 'dark' : 'light'} paper`);
    if (shown.logotypes.length !== 1 || shown.logotypes[0] !== run.dark) {
      errors.push(`${name}: the logotype is not the one of the theme`);
    }

    // Slowed down, so that a busy machine cannot miss it.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--duration-base', '3s');
      document.documentElement.style.setProperty('--duration-slow', '3s');
    });
    release();
    await page.locator('#launch[data-ending]').waitFor({ state: 'attached', timeout: 10_000 });
    const top = await page.evaluate(
      () => document.querySelector('.welcome-logotype').getBoundingClientRect().top,
    );
    if (Math.abs(top - shown.top) > MOST_MOVED) {
      errors.push(`${name}: the logotype waits at ${shown.top}px and then moves to ${top}px`);
    }
    // The bare mouse: Playwright's own click waits until nothing moves.
    const box = await page.locator('.welcome-text-action').first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, Math.min(box.y + 8, run.viewport.height - 100));
    const early = await page.evaluate(() => document.getElementById('launch') !== null);
    try {
      await page.locator('#app:not(.welcome-mode)').waitFor({ state: 'attached', timeout: 2_000 });
      if (!early) errors.push(`${name}: the launch screen was gone before it was pressed through`);
    } catch {
      errors.push(`${name}: the home screen cannot be used while the launch screen fades`);
    }
    await context.close();
  }

  const page = await browser.newPage({ viewport: VIEWPORTS[0] });
  await page.goto(url);
  await page.locator('#launch').waitFor({ state: 'detached', timeout: 10_000 });
  const visibility = await page
    .locator('.welcome-logotype')
    .evaluate((image) => window.getComputedStyle(image).visibility);
  if (visibility !== 'visible')
    errors.push('launch: the home screen has no logotype once the launch is over');
  await page.close();
  return errors;
}
