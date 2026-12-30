// SPDX-License-Identifier: MIT
// Headless-browser UI smoke check.
//
// Loads the built distribution (dist/index.html) in headless Chromium the
// same way a user does — directly via file://, no server — and fails if the
// app does not render or logs a console/page error. CI runs it on every pull
// request after the offline build (.github/workflows/ci.yml); developers and
// agents also run it on demand to confirm a UI change works in a real
// browser engine. It is not part of `npm run build`/`test`.
//
// Once the app renders, it also runs the grid geometry and visual check
// (scripts/ui-check/grid.mjs): cell size, grid lines, padding, text
// placement, editing/IME and hit testing at every spreadsheet zoom level.
// Set UI_CHECK_SCREENSHOT_DIR to also save a screenshot per zoom level.
// A second, fresh page then runs the add-sheet dialog check
// (scripts/ui-check/sheet-add.mjs): the sheet-type picker is shown. A third
// runs the type-after-unlock check (scripts/ui-check/type-after-unlock.mjs):
// typing into a cell without F2 still works after unlocking an opened file.
// A fourth, with clipboard access, runs the text-sheet clipboard check
// (scripts/ui-check/text-sheet-clipboard.mjs): the toolbar's Cut and Paste
// on a Markdown sheet act on its selected text, not the whole sheet. A fifth
// runs the scene check (scripts/ui-check/scenes.mjs): each kind of document
// shows its own toolbar, and the formula bar and worksheet tabs only where
// they mean something. A sixth runs the opening check
// (scripts/ui-check/opening.mjs): a menu can be used while it is appearing. A
// seventh runs the code-lines check (scripts/ui-check/code-lines.mjs): the
// drawn lines of a long JSON document stay under the typed ones. An eighth,
// with clipboard access, runs the code-editor check
// (scripts/ui-check/code-editor.mjs): a long text file is drawn, typed in, cut,
// pasted and searched. A last page runs the comparison check
// (scripts/ui-check/comparison.mjs): the two sides of a comparison stay at the
// same place while it is scrolled. The home-width check
// (scripts/ui-check/home-width.mjs) opens phone pages of its own: the home
// screen does not scroll sideways. So does the Markdown tables check
// (scripts/ui-check/markdown-tables.mjs), for a desktop, a tablet and a phone:
// the columns of a wide table stay readable, and one can be copied. And so does
// the launch check (scripts/ui-check/launch.mjs), with the app's script held back:
// the page is never blank, and the app can be used as soon as it is drawn.
//
//   npm run build   # dist/ must already exist
//   npm run ui:check

import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { checkGridGeometry } from './grid.mjs';
import { checkSheetAddDialog } from './sheet-add.mjs';
import { checkTypeAfterUnlock } from './type-after-unlock.mjs';
import { checkTextSheetClipboard } from './text-sheet-clipboard.mjs';
import { checkScenes } from './scenes.mjs';
import { checkOpening } from './opening.mjs';
import { checkCodeLines } from './code-lines.mjs';
import { checkCodeEditor } from './code-editor.mjs';
import { checkComparison } from './comparison.mjs';
import { checkHomeWidth } from './home-width.mjs';
import { checkMarkdownTables } from './markdown-tables.mjs';
import { checkLaunch } from './launch.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const indexHtml = join(root, 'dist', 'index.html');

if (!existsSync(indexHtml)) {
  console.error(`ui-check: FAIL: ${indexHtml} does not exist — run \`npm run build\` first`);
  process.exit(1);
}

const errors = [];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console error: ${message.text()}`);
    }
  });

  await page.goto(pathToFileURL(indexHtml).href);

  let rendered = true;
  try {
    await page.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
  } catch {
    rendered = false;
    errors.push('the menu bar (.menu-bar) never appeared — the app did not render');
  }
  if (rendered) {
    errors.push(...(await checkGridGeometry(page, { screenshotDir: process.env.UI_CHECK_SCREENSHOT_DIR })));
    const sheetPage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    sheetPage.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await sheetPage.goto(pathToFileURL(indexHtml).href);
    await sheetPage.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
    errors.push(...(await checkSheetAddDialog(sheetPage)));
    const unlockPage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    unlockPage.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await unlockPage.goto(pathToFileURL(indexHtml).href);
    await unlockPage.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
    errors.push(...(await checkTypeAfterUnlock(unlockPage)));
    const openingPage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    openingPage.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await openingPage.goto(pathToFileURL(indexHtml).href);
    await openingPage.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
    errors.push(...(await checkOpening(openingPage)));
    const clipboardContext = await browser.newContext({
      viewport: { width: 1400, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const clipboardPage = await clipboardContext.newPage();
    clipboardPage.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await clipboardPage.goto(pathToFileURL(indexHtml).href);
    await clipboardPage.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
    errors.push(...(await checkTextSheetClipboard(clipboardPage)));
    const scenePage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    scenePage.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await scenePage.goto(pathToFileURL(indexHtml).href);
    await scenePage.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
    errors.push(...(await checkScenes(scenePage)));
    const codePage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    codePage.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await codePage.goto(pathToFileURL(indexHtml).href);
    await codePage.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
    errors.push(...(await checkCodeLines(codePage)));
    const editorPage = await clipboardContext.newPage();
    editorPage.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    editorPage.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console error: ${message.text()}`);
    });
    await editorPage.goto(pathToFileURL(indexHtml).href);
    await editorPage.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
    errors.push(...(await checkCodeEditor(editorPage)));
    const comparePage = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    comparePage.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
    await comparePage.goto(pathToFileURL(indexHtml).href);
    await comparePage.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
    errors.push(...(await checkComparison(comparePage)));
    errors.push(...(await checkHomeWidth(browser, pathToFileURL(indexHtml).href)));
    errors.push(...(await checkMarkdownTables(browser, pathToFileURL(indexHtml).href)));
    errors.push(...(await checkLaunch(browser, pathToFileURL(indexHtml).href)));
  }
} finally {
  await browser.close();
}

if (errors.length > 0) {
  console.error(`ui-check: FAIL: ${errors.length} issue(s) loading ${indexHtml} in headless Chromium:`);
  for (const error of errors) {
    console.error(`  - ${error}`);
  }
  process.exit(1);
}
console.warn(
  `ui-check: ok: ${indexHtml} loaded and rendered in headless Chromium with no console/page errors`,
);
