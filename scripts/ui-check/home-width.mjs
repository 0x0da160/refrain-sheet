// SPDX-License-Identifier: MIT
// The home screen fits a phone, run by scripts/ui-check/index.mjs in headless
// Chromium against the built app.
//
// A phone shows the home screen first, and one line that cannot break makes
// all of it scroll sideways. The check opens it in both languages at the width
// of a small phone, with text of the usual size and with text a third larger,
// as a phone's own text size setting makes it. It also confirms that the
// Getting Started book stays beside the last word of the line under the
// logotype.

/* The page.evaluate() callback below runs in the browser, not in Node. */
/* global document */

const WIDTH = 320;
const LOCALES = ['ja-JP', 'en-US'];
const TEXT_SIZES = ['100%', '133%'];

/**
 * @param {import('playwright').Browser} browser
 * @param {string} url the built app
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkHomeWidth(browser, url) {
  const errors = [];
  for (const locale of LOCALES) {
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: 640 },
      isMobile: true,
      hasTouch: true,
      locale,
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await page.goto(url);
    await page.waitForSelector('.welcome-guide');
    for (const size of TEXT_SIZES) {
      const { over, apart } = await page.evaluate((fontSize) => {
        document.documentElement.style.fontSize = fontSize;
        const screen = document.querySelector('.welcome-screen');
        const guide = document.querySelector('.welcome-guide');
        const word = document.createRange();
        word.selectNode(guide.previousSibling);
        const [book, text] = [guide.getBoundingClientRect(), word.getBoundingClientRect()];
        return {
          over: screen.scrollWidth - screen.clientWidth,
          apart: book.top >= text.bottom || book.bottom <= text.top,
        };
      }, size);
      const where = `home-width: ${locale}, ${WIDTH}px wide, ${size} text`;
      if (over > 0) errors.push(`${where}: the home screen scrolls sideways by ${over}px`);
      if (apart) errors.push(`${where}: the Getting Started book is on a line of its own`);
    }
    await context.close();
  }
  return errors;
}
