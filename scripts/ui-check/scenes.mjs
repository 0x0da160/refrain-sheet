// SPDX-License-Identifier: MIT
// Scene check, run by scripts/ui-check/index.mjs in headless Chromium against
// the built app.
//
// The unit tests decide each scene (src/app/scene.ts) and each band one
// surface at a time; this check opens a document of every kind in the built
// app and confirms the window agrees: `#app[data-scene]`, the toolbar with the
// note naming its kind of document, the formula bar only where there are
// cells, and the worksheet tabs only for a spreadsheet (or a file that holds
// more than one worksheet). It then narrows the window on the spreadsheet:
// the note gives way before any button does, and the formula bar is as tall
// for a cell with a value, whose type it names, as for an empty one.

/* global document */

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
    if (bands[0] && !(await noteShown(page))) {
      errors.push(`${where}: the toolbar does not say which kind of document its layout is for`);
    }
  }

  // Narrow, on the spreadsheet (its toolbar is the longest): the note goes
  // first, and the buttons stay where they were.
  await page.locator('.tab-bar .tab').first().click();
  await settle(page);
  if ((await page.locator('#app').getAttribute('data-scene')) !== 'table') {
    errors.push('the first document tab did not bring the spreadsheet back');
  }
  await page.setViewportSize({ width: 760, height: 900 });
  await settle(page);
  const before = await page.locator('.app-toolbar [data-command]').last().boundingBox();
  if (await noteShown(page)) {
    errors.push('at 760 px wide, the toolbar note still shows where the bar has no room for it');
  }
  await page.setViewportSize({ width: 1400, height: 900 });
  await settle(page);
  const after = await page.locator('.app-toolbar [data-command]').last().boundingBox();
  if (before && after && Math.round(before.x) !== Math.round(after.x)) {
    errors.push(`the toolbar's last button moved from ${before.x} to ${after.x} px when the note came back`);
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

/** Whether the toolbar note's text is on the line its box shows (not wrapped away). */
async function noteShown(page) {
  return page.evaluate(() => {
    const box = document.querySelector('.app-toolbar-scene');
    const text = box?.querySelector('.app-toolbar-scene-text');
    if (!box || !text || box.clientWidth === 0) return false;
    const outer = box.getBoundingClientRect();
    const inner = text.getBoundingClientRect();
    return inner.top < outer.bottom && inner.right <= outer.right + 1;
  });
}
