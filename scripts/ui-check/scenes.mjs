// SPDX-License-Identifier: MIT
// Scene check, run by scripts/ui-check/index.mjs in headless Chromium against
// the built app.
//
// The unit tests decide each scene (src/app/scene.ts) and each band one
// surface at a time; this check opens a document of every kind in the built
// app and confirms the window agrees: `#app[data-scene]`, the toolbar, the
// formula bar only where there are cells, and the worksheet tabs only for a
// spreadsheet (or a file that holds more than one worksheet). It then checks
// the rows on the spreadsheet: the formula bar left of the toolbar, and the
// worksheet tabs left of the status bar, each in one row (design system D-96,
// D-97); in a narrow window the toolbar has a row of its own over the formula
// bar, with its buttons in reach. The formula bar is as tall for a cell with
// a value, whose type it names, as for an empty one.

import { createDriver, settle } from './app-driver.mjs';

/** What each scene shows: toolbar, formula bar, worksheet tabs. */
const SCENES = [
  { scene: 'home', command: null, bands: [false, false, false] },
  { scene: 'table', command: 'file.new', bands: [true, true, true] },
  { scene: 'csv', command: 'file.newCsv', bands: [true, true, false] },
  { scene: 'csv', command: 'file.newTsv', bands: [true, true, false] },
  { scene: 'csv', command: 'file.newJsonl', bands: [true, true, false] },
  { scene: 'markdown', command: 'file.newMarkdown', bands: [true, false, false] },
  { scene: 'data', command: 'file.newJson', bands: [true, false, false] },
  { scene: 'data', command: 'file.newYaml', bands: [true, false, false] },
  { scene: 'text', command: 'file.newText', bands: [true, false, false] },
];

const BANDS = [
  ['the toolbar', '.app-toolbar'],
  ['the formula bar', '.formula-bar'],
  ['the worksheet tabs', '.sheet-bar'],
];

/**
 * @param {import('playwright').Page} page
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkScenes(page) {
  const errors = [];
  const app = createDriver(page, 'desktop');
  await page.waitForSelector('.welcome-screen');
  for (const { scene, command, bands } of SCENES) {
    const where = command ?? 'the home screen';
    if (command) {
      await app.command(command);
    }
    await settle(page);
    const actual = await page.locator('#app').getAttribute('data-scene');
    if (actual !== scene) {
      errors.push(`${where}: the scene is ${actual}, expected ${scene}`);
    }
    for (const [i, [name, selector]] of BANDS.entries()) {
      const shown = await page.locator(selector).first().isVisible();
      if (shown !== bands[i]) {
        errors.push(`${where}: ${name} is ${shown ? 'shown' : 'hidden'} in the ${scene} scene`);
      }
    }
  }

  // The rows, on the spreadsheet: its toolbar is the longest.
  await page.locator('.tab-bar .tab').first().click();
  await settle(page);
  if ((await page.locator('#app').getAttribute('data-scene')) !== 'table') {
    errors.push('the first document tab did not bring the spreadsheet back');
  }
  const box = (selector) => page.locator(selector).first().boundingBox();
  for (const [width, oneRow] of [
    [1366, true],
    [760, false],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    const [formula, tools, last, tabs, status] = [
      await box('.formula-bar'),
      await box('.app-toolbar'),
      await box('.app-toolbar-customize'),
      await box('.sheet-bar'),
      await box('.status-bar'),
    ];
    const beside = (left, right) => left.x + left.width <= right.x + 1 && left.y < right.y + right.height;
    const above = (upper, lower) => upper.y + upper.height <= lower.y + 1;
    if (oneRow ? !beside(formula, tools) || above(tools, formula) : !above(tools, formula)) {
      const expected = oneRow ? 'left of the toolbar, in one row' : 'in a row of its own under the toolbar';
      errors.push(`at ${width} px wide, the formula bar is not ${expected}`);
    }
    if (last.x + last.width > width) {
      errors.push(`at ${width} px wide, the end of the toolbar is out of the window`);
    }
    if (!beside(tabs, status) || above(tabs, status)) {
      errors.push(`at ${width} px wide, the worksheet tabs and the status bar are not in one row`);
    }
  }

  await app.select(0, 0);
  await app.type('123');
  await app.press('Enter');
  for (const width of [1400, 600]) {
    await page.setViewportSize({ width, height: 900 });
    await app.select(1, 0);
    const empty = await formulaBar(page);
    await app.select(0, 0);
    const filled = await formulaBar(page);
    if (empty.hint || !filled.hint) {
      errors.push(
        `at ${width} px wide, the formula bar should name the type for a cell with a value and not for an empty one`,
      );
    }
    if (empty.height !== filled.height) {
      errors.push(
        `at ${width} px wide, the formula bar is ${empty.height} px tall for an empty cell and ${filled.height} px for a number`,
      );
    }
  }
  return errors;
}

/** How tall the formula bar is, and whether it names the type of the cell's value. */
async function formulaBar(page) {
  await settle(page);
  return {
    height: (await page.locator('.formula-bar').boundingBox())?.height,
    hint: await page.locator('.formula-bar .cell-hint').isVisible(),
  };
}
