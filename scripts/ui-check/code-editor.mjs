// SPDX-License-Identifier: MIT
// The text sheet's code editor, run by scripts/ui-check/index.mjs in headless
// Chromium against the built app.
//
// The editor (src/ui/source/code-editor.ts) lives in a shadow root and draws
// only the lines near the view, so what jsdom cannot show is checked here with
// a real layout, keyboard and Content-Security-Policy: a long file has a few
// lines on the page, its look and its colours are the app's, what is typed is
// in the sheet, the toolbar's Cut and Paste act on the selection, and Find
// marks a match far down and brings it into view. Its page needs clipboard
// access (see index.mjs).

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, document, getComputedStyle, localStorage, window */

const LINES = 50_000;
const LAST = 'far below';

/** Runs in the page: what the editor shows. */
function look() {
  const { shadowRoot: root } = document.querySelector('.code-editor');
  const content = root.querySelector('.cm-content');
  const { state } = content.cmTile.root.view;
  const probe = document.createElement('i');
  probe.style.color = 'var(--syntax-key)';
  root.host.after(probe);
  const keyColor = getComputedStyle(probe).color;
  probe.remove();
  const box = root.host.getBoundingClientRect();
  const mark = root.querySelector('mark.find-hit-current');
  return {
    drawn: root.querySelectorAll('.cm-line').length,
    lines: state.doc.lines,
    start: state.doc.sliceString(0, 40),
    hasKeyboard: document.activeElement === root.host,
    sameFont: getComputedStyle(content).fontFamily === getComputedStyle(root.host).fontFamily,
    keysColored: getComputedStyle(root.querySelector('.syn-key')).color === keyColor,
    marked:
      mark !== null &&
      mark.textContent === 'far below' &&
      mark.getBoundingClientRect().top > box.top &&
      mark.getBoundingClientRect().bottom < box.bottom,
  };
}

/**
 * @param {import('playwright').Page} page
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkCodeEditor(page) {
  const errors = [];
  const expect = (holds, what) => {
    if (!holds) errors.push(`code-editor: ${what}`);
  };
  await page.evaluate(() =>
    localStorage.setItem('refrain-csv-html.toolbarItems.text', JSON.stringify(['edit.cut', 'edit.paste'])),
  );
  await page.reload();
  await page.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
  await page.evaluate(
    ([lines, last]) => {
      const text = `${'select 1\n'.repeat(lines - 1)}-- ${last}`;
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], 'lines.sql'));
      window.dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }),
      );
    },
    [LINES, LAST],
  );
  const text = page.locator('.code-editor .cm-content');
  try {
    await text.waitFor({ timeout: 10_000 });
  } catch {
    return ['code-editor: the dropped SQL file never showed its editor'];
  }
  await text.click({ position: { x: 60, y: 14 } });
  await page.keyboard.press('Control+Home');
  let seen = await page.evaluate(look);
  expect(seen.lines === LINES, `the file has ${LINES} lines, the editor ${seen.lines}`);
  expect(seen.drawn > 10 && seen.drawn < 500, `${seen.drawn} lines are on the page`);
  expect(seen.sameFont && seen.keysColored, "the text does not have the app's font and colours");

  // An opened file starts protected: nothing typed gets in until editing is started.
  await page.keyboard.type('x');
  seen = await page.evaluate(look);
  expect(seen.start.startsWith('select 1\n'), 'a protected text took what was typed');
  await page.click('.start-editing');
  await text.click({ position: { x: 60, y: 14 } });
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('with ');
  await page.keyboard.press('Shift+End');
  await page.click('.app-toolbar-button[data-command="edit.cut"]');
  await page.keyboard.type('-- ');
  await page.click('.app-toolbar-button[data-command="edit.paste"]');
  await page.waitForTimeout(300);
  seen = await page.evaluate(look);
  expect(
    seen.start.startsWith('with -- select 1\n'),
    `typing, Cut and Paste left ${JSON.stringify(seen.start)}`,
  );
  expect(seen.hasKeyboard, 'the toolbar took the keyboard from the text');

  await page.keyboard.press('Control+f');
  await page.keyboard.type(LAST);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  seen = await page.evaluate(look);
  expect(seen.marked, 'Find did not show its match on the last line');
  return errors;
}
