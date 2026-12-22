// SPDX-License-Identifier: MIT
// A menu can be used while it is still appearing, run by
// scripts/ui-check/index.mjs in headless Chromium against the built app.
//
// A menu opened with the pointer grows into place over 140 ms (design system
// D-64). Playwright's own click waits until an element stops moving, so an
// ordinary click cannot show whether the motion holds a person up: the check
// presses with the bare mouse while the menu is still moving, with the motion
// slowed down so that a busy machine cannot miss it. It also confirms that the keyboard's menus, and a menu reached from an open
// one, do not move at all.

/* The page.evaluate() callback below runs in the browser, not in Node. */
/* global document */

/**
 * @param {import('playwright').Page} page
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkOpening(page) {
  const errors = [];
  const list = page.locator('.menu-row .menu-list');
  const moving = () => list.evaluate((node) => node.getAnimations().length > 0);
  const centre = async (locator) => {
    const box = await locator.boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const file = page.locator('.menu-row [data-menu="menu.file"]');
  const edit = page.locator('.menu-row [data-menu="menu.edit"]');

  await page.evaluate(() => document.documentElement.style.setProperty('--duration-open', '3s'));
  await page.mouse.click(...(await centre(file)));
  const settings = page.locator('.menu-list [data-command="app.settings"]');
  const at = await centre(settings);
  const stillMoving = await moving();
  await page.mouse.click(...at);
  try {
    await page.locator('#settings-search').waitFor({ timeout: 2_000 });
  } catch {
    errors.push('opening: a menu item pressed while its menu was appearing did not run');
  }
  if (!stillMoving) errors.push('opening: the menu opened with the mouse did not grow into place');
  await page.keyboard.press('Escape');

  await file.focus();
  await page.keyboard.press('Enter');
  if (await moving()) errors.push('opening: the menu opened from the keyboard moved');
  await page.mouse.move(...(await centre(edit)));
  if (await moving()) errors.push('opening: a menu reached from an open one moved');
  await page.keyboard.press('Escape');
  return errors;
}
