// SPDX-License-Identifier: MIT
// Headless-browser check of the CSV-only minimal edition (src/app/edition.ts).
//
// Loads dist/index.html (the regular edition) and dist-minimal/index.html
// (the minimal edition) over file://, drops the same CSV on each, makes the
// same two edits, deletes the same row (Delete Rows from the row header,
// with no conversion to a workbook), saves with Ctrl+S (a download on
// file://), and fails unless both saves wrote exactly the expected bytes.
// It checks each edition's top-level menus against the exact list that
// edition shows (MENUS below). On the minimal edition it also checks that a
// dropped .rsf file is turned away without opening a tab.
//
//   npm run build && npm run build:minimal   # both outputs must exist
//   npm run ui:check:minimal

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, window */

import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TextDecoder } from 'node:util';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EDITIONS = [
  { name: 'regular', html: join(root, 'dist', 'index.html') },
  { name: 'minimal', html: join(root, 'dist-minimal', 'index.html') },
];

/**
 * The top-level menus of each edition, by their `data-menu` key (the same in
 * every language). The minimal edition has no Format or Sheet menu; it keeps
 * Insert for rows and columns (Delete Rows included) and Data for sorting,
 * filtering and Remove Duplicate Rows (src/app/edition.ts).
 */
const MENUS = {
  regular: [
    'menu.file',
    'menu.edit',
    'menu.view',
    'menu.insert',
    'menu.format',
    'menu.data',
    'menu.sheet',
    'menu.help',
  ],
  minimal: ['menu.file', 'menu.edit', 'menu.view', 'menu.insert', 'menu.data', 'menu.help'],
};

/** A CSV with a BOM, CRLF line ends, quoted fields and an empty field. */
const CSV = '﻿id,name,note\r\n2,"Bob","say ""hi"""\r\n1,Ann,\r\n3,Cy,plain\r\n';

for (const edition of EDITIONS) {
  if (!existsSync(edition.html)) {
    console.error(
      `ui-check-minimal: FAIL: ${edition.html} does not exist — run \`npm run build\` and \`npm run build:minimal\` first`,
    );
    process.exit(1);
  }
}

const errors = [];

/** Drop a file on the window, the way a user opens one. */
async function drop(page, name, text) {
  await page.evaluate(
    ([name, text]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], name, { type: 'text/csv' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    [name, text],
  );
}

/**
 * Add `suffix` to a cell's value (F2, End, type, Enter). An opened file
 * starts protected, so the first Enter makes the protection banner ask to
 * start editing; a second Enter starts editing and commits the text.
 */
async function appendTo(page, row, col, suffix) {
  await page.click(`.vgrid-rows .vcell[data-row="${row}"][data-col="${col}"]`);
  await page.keyboard.press('F2');
  await page.keyboard.press('End');
  await page.keyboard.type(suffix);
  await page.keyboard.press('Enter');
  try {
    await page.locator('.protection-banner-attention').waitFor({ timeout: 1_000 });
    await page.keyboard.press('Enter');
  } catch {
    // Not protected: the edit went through.
  }
  await page.waitForTimeout(200);
}

/** The saved file: the two edits, and the row of Ann gone with nothing else changed. */
const EXPECTED = '﻿id,name,note\r\n2,"Bobby","say ""hi"""\r\n3,Cy,plain text\r\n';

/** Delete a row from its row header's right-click menu, confirming that its values go too. */
async function deleteRow(page, row) {
  await page.click(`[data-rowhead="${row}"]`, { button: 'right' });
  await page.locator('.context-menu .menu-item', { hasText: /^(Delete Rows|行を削除)$/ }).click();
  await page.locator('dialog[open] button', { hasText: /^(Delete|削除)$/ }).click();
  await page.waitForTimeout(200);
}

/** Open, edit and save the CSV in one edition; the saved bytes, or null. */
async function editAndSave(browser, edition) {
  const fail = (message) => errors.push(`${edition.name}: ${message}`);
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  page.on('pageerror', (error) => fail(`page error: ${error.message}`));
  await page.goto(pathToFileURL(edition.html).href);
  await page.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });

  // The top-level menus are buttons in the menu bar's `role="menubar"` row.
  const menus = await page.$$eval('.menu-bar button[data-menu]', (buttons) =>
    buttons.map((button) => button.getAttribute('data-menu')),
  );
  if (JSON.stringify(menus) !== JSON.stringify(MENUS[edition.name])) {
    fail(`the menu bar shows ${JSON.stringify(menus)}, expected ${JSON.stringify(MENUS[edition.name])}`);
  }

  if (edition.name === 'minimal') {
    await drop(page, 'book.rsf', 'not a workbook');
    await page.waitForTimeout(500);
    if ((await page.$$('.tab-bar .tab')).length > 0) {
      fail('a dropped .rsf file opened a tab');
    }
  }

  await drop(page, 'people.csv', CSV);
  try {
    await page.waitForSelector('.vgrid-rows .vcell[data-row="1"][data-col="1"]', { timeout: 10_000 });
  } catch {
    fail('the dropped CSV never rendered in the grid');
    await page.close();
    return null;
  }
  await appendTo(page, 1, 1, 'by');
  await appendTo(page, 3, 2, ' text');
  try {
    await deleteRow(page, 2);
  } catch (error) {
    fail(`Delete Rows did not run: ${error.message.split('\n')[0]}`);
  }
  const download = page.waitForEvent('download', { timeout: 10_000 });
  await page.keyboard.press('Control+S');
  let saved = null;
  try {
    saved = new Uint8Array(readFileSync(await (await download).path()));
  } catch {
    fail('Ctrl+S never saved the file');
  }
  await page.close();
  return saved;
}

const browser = await chromium.launch();
const saved = [];
try {
  for (const edition of EDITIONS) {
    saved.push(await editAndSave(browser, edition));
  }
} finally {
  await browser.close();
}

const [regular, minimal] = saved;
if (regular && minimal) {
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(regular);
  if (text !== EXPECTED) {
    errors.push(
      `the regular edition did not save the edits and the deleted row as expected: ${JSON.stringify(text)}`,
    );
  }
  if (regular.length !== minimal.length || regular.some((byte, i) => byte !== minimal[i])) {
    errors.push(
      `the two editions saved different bytes:\n    regular ${JSON.stringify(text)}\n    minimal ${JSON.stringify(new TextDecoder('utf-8', { ignoreBOM: true }).decode(minimal))}`,
    );
  }
}

if (errors.length > 0) {
  console.error(`ui-check-minimal: FAIL: ${errors.length} issue(s):`);
  for (const error of errors) {
    console.error(`  - ${error}`);
  }
  process.exit(1);
}
console.warn(
  'ui-check-minimal: ok: both editions show their menus and saved the same edits and deleted row, and the minimal edition is CSV-only',
);
