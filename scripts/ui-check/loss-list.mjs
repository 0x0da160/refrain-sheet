// SPDX-License-Identifier: MIT
// What a save leaves out can be read on a small screen, run by
// scripts/ui-check/index.mjs in headless Chromium against the built app.
//
// The dialog that asks before an XLSX file is saved lists the changes it
// cannot be given, in a box that scrolls. Where the dialog has less room than
// text, that box must not give way, or the question is asked without the list.
// The check asks it on a small phone, upright and held sideways.

/* The page.evaluate() callback below runs in the browser, not in Node. */
/* global document */

import { createDriver } from './app-driver.mjs';
import { STATES } from './catalog-states.mjs';

const SCREENS = [
  { width: 320, height: 640 },
  { width: 640, height: 360 },
];

/**
 * @param {import('playwright').Browser} browser
 * @param {string} url the built app
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkLossList(browser, url) {
  const errors = [];
  const { act } = STATES.find(({ id }) => id === 'xlsx-save');
  for (const viewport of SCREENS) {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await page.goto(url);
    const app = createDriver(page, 'phone');
    await app.command('file.new');
    await act(app);
    const { shown, whole } = await page.evaluate(() => {
      const list = document.querySelector('dialog[open] .table-frame');
      return { shown: list.clientHeight, whole: list.scrollHeight };
    });
    if (shown < whole) {
      const where = `loss-list: ${viewport.width}×${viewport.height}`;
      errors.push(`${where}: the list of what a save leaves out shows ${shown} of its ${whole}px`);
    }
    await context.close();
  }
  return errors;
}
