// SPDX-License-Identifier: MIT
// The code editor of the text, JSON and YAML sheets, run by
// scripts/ui-check/index.mjs in headless Chromium against the built app.
//
// The editor (src/ui/source/code-editor.ts) lives in a shadow root and draws
// only the lines near the view, so what jsdom cannot show is checked here with
// a real layout, keyboard and Content-Security-Policy: a long file has a few
// lines on the page, its look and its colours are the app's, what is typed is
// in the sheet, the toolbar's Cut and Paste act on the selection, and Find
// marks a match far down and brings it into view. In a long JSON file Go to
// Error brings the marked error into view, the mark goes with the error, and
// Enter between two brackets opens them. Its page needs clipboard access (see
// index.mjs).

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, document, getComputedStyle, localStorage, window */

const LINES = 50_000;
const LAST = 'far below';

/** Runs in the page: what the editor shows. */
function look() {
  const { shadowRoot: root } = document.querySelector('#text-sheet-source');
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

const ITEMS = 5_000;

/** A JSON file of a line for each item, whose last item lacks the comma after its id. */
function brokenJson() {
  const items = Array.from({ length: ITEMS }, (_, id) => `  { "id": ${id}, "name": "商品 ${id}" }`);
  items.push(`  { "id": ${ITEMS} "name": "last" }`);
  return `[\n${items.join(',\n')}\n]\n`;
}

/** Runs in the page: what the JSON sheet's editor marks. */
function lookAtJson() {
  const { shadowRoot: root } = document.querySelector('#json-sheet-source');
  const box = root.host.getBoundingClientRect();
  const { state } = root.querySelector('.cm-content').cmTile.root.view;
  const inView = (element) => {
    const { top, bottom } = element?.getBoundingClientRect() ?? {};
    return top > box.top && bottom < box.bottom;
  };
  return {
    drawn: root.querySelectorAll('.cm-line').length,
    errorInView: inView(root.querySelector('.code-problem')),
    errorLine: root.querySelector('.cm-gutterElement.has-problem')?.textContent ?? null,
    caretLine: state.doc.lineAt(state.selection.main.head).number,
    brackets: [...root.querySelectorAll('.code-bracket')].map((mark) => mark.textContent).join(''),
    start: state.doc.sliceString(0, 12),
  };
}

/** Opens a file as if it were dropped on the page. */
async function drop(page, name, text) {
  await page.evaluate(
    ([name, text]) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], name));
      window.dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }),
      );
    },
    [name, text],
  );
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
  await drop(page, 'lines.sql', `${'select 1\n'.repeat(LINES - 1)}-- ${LAST}`);
  const text = page.locator('#text-sheet-source .cm-content');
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

  await drop(page, 'items.json', brokenJson());
  const goToError = page.locator('.json-sheet-view .source-problem-goto');
  try {
    await goToError.waitFor({ timeout: 10_000 });
  } catch {
    return [...errors, 'code-editor: the dropped JSON file never showed its error'];
  }
  await page.click('.start-editing');
  await goToError.click();
  await page.waitForTimeout(300);
  seen = await page.evaluate(lookAtJson);
  const line = ITEMS + 2;
  expect(seen.drawn > 10 && seen.drawn < 500, `${seen.drawn} lines of the JSON file are on the page`);
  expect(
    seen.errorInView && seen.errorLine === String(line) && seen.caretLine === line,
    `the error on line ${line} is not shown after Go to Error: ${JSON.stringify(seen)}`,
  );
  await page.keyboard.type(',');
  await goToError.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
  seen = await page.evaluate(lookAtJson);
  expect(seen.errorLine === null, 'the mark of the error stayed after it was corrected');

  await page.keyboard.press('Control+Home');
  await page.keyboard.type('[], ');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowRight');
  seen = await page.evaluate(lookAtJson);
  expect(seen.brackets === '[]', `beside a bracket, ${JSON.stringify(seen.brackets)} is marked`);
  await page.keyboard.press('Enter');
  seen = await page.evaluate(lookAtJson);
  expect(seen.start.startsWith('[\n  \n], '), `Enter between brackets left ${JSON.stringify(seen.start)}`);
  return errors;
}
