// SPDX-License-Identifier: MIT
// Type-to-edit after starting to edit a protected file, run by
// scripts/ui-check/index.mjs in headless Chromium against the built app.
//
// An opened file starts protected. Text typed into a cell stays in the cell
// editor, the first Enter makes the protection banner ask to start editing
// (no dialog), and a second Enter turns protection off and commits the text
// (design system D-57). The unlock dialog this replaced once handed focus
// back to the grid's hidden text field without a caret in it, so every later
// cell typed into without F2 was saved empty. jsdom has no caret, so only a
// real browser can show either. The check drops a CSV, starts editing
// through a typed edit, then types into another cell with no F2 and
// confirms both values are in the grid and that no dialog opened.

/* The page.evaluate() callback below runs in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, window */

/**
 * @param {import('playwright').Page} page
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkTypeAfterUnlock(page) {
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['a,b\n1,2\n3,4\n'], 'unlock.csv', { type: 'text/csv' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  const cell = (row, col) => `.vgrid-rows .vcell[data-row="${row}"][data-col="${col}"]`;
  try {
    await page.waitForSelector(cell(2, 1), { timeout: 10_000 });
  } catch {
    return ['type-after-unlock: the dropped CSV never rendered in the grid'];
  }
  await page.click(cell(1, 1));
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  const asking = page.locator('.protection-banner.protection-banner-attention');
  try {
    await asking.waitFor({ timeout: 5_000 });
  } catch {
    return [
      'type-after-unlock: Enter in the opened CSV never made the protection banner ask to start editing',
    ];
  }
  if ((await page.locator('.cell-editor').inputValue()) !== 'first') {
    return ['type-after-unlock: the typed text did not stay in the cell editor while the banner asked'];
  }
  await page.keyboard.press('Enter');
  try {
    await page.locator('.protection-banner').waitFor({ state: 'hidden', timeout: 5_000 });
  } catch {
    return ['type-after-unlock: the second Enter did not start editing'];
  }
  await page.click(cell(2, 1));
  await page.keyboard.type('second');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const errors = [];
  if ((await page.locator('dialog[open]').count()) > 0) {
    errors.push('type-after-unlock: a dialog opened while starting to edit the protected file');
  }
  for (const [row, expected] of [
    [1, 'first'],
    [2, 'second'],
  ]) {
    const shown = (await page.textContent(cell(row, 1)))?.trim();
    if (shown !== expected) {
      errors.push(`type-after-unlock: row ${row + 1} shows "${shown}" after typing "${expected}"`);
    }
  }
  return errors;
}
