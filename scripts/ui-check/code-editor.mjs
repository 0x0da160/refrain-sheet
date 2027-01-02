// SPDX-License-Identifier: MIT
// The code editor of the text, JSON, YAML and Markdown sheets, run by
// scripts/ui-check/index.mjs in headless Chromium against the built app.
//
// The editor (src/ui/source/code-editor.ts) lives in a shadow root and draws
// only the lines near the view, so what jsdom cannot show is checked here with
// a real layout, keyboard and Content-Security-Policy: a long file has a few
// lines on the page, its look and its colours are the app's, what is typed is
// in the sheet, the toolbar's Cut and Paste act on the selection, Ctrl+/ makes
// a line a comment instead of opening Keyboard Shortcuts, and Find marks a
// match far down and brings it into view. In a long JSON file Go to
// Error brings the marked error into view, the mark goes with the error, and
// Enter between two brackets opens them. Ctrl+G brings a line far down into
// view, in a Markdown text of long wrapped lines too, and the preview beside
// it follows. Show Invisible Characters draws its marks over the blanks without
// moving the text or getting into what is copied. Its page needs clipboard access (see index.mjs).

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, document, getComputedStyle, localStorage, navigator, window */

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
  const caretLine = root.querySelector('.cm-activeLineGutter');
  return {
    drawn: root.querySelectorAll('.cm-line').length,
    lines: state.doc.lines,
    start: state.doc.sliceString(0, 40),
    hasKeyboard: document.activeElement === root.host,
    caretLine:
      caretLine?.getBoundingClientRect().top > box.top &&
      caretLine.getBoundingClientRect().bottom < box.bottom
        ? caretLine.textContent
        : null,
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

/** Runs in the page: where the Markdown text's caret is, whether it shows, and how far the preview has scrolled. */
function lookAtMarkdown() {
  const { shadowRoot: root } = document.querySelector('#markdown-sheet-source');
  const box = root.host.getBoundingClientRect();
  const { state } = root.querySelector('.cm-content').cmTile.root.view;
  const line = root.querySelector('.cm-activeLine');
  const { top, bottom, height } = line.getBoundingClientRect();
  const preview = document.querySelector(
    '.side-panel:not([hidden]) .markdown-editor-preview:not(.markdown-visual)',
  );
  return {
    drawn: root.querySelectorAll('.cm-line').length,
    line: state.doc.lineAt(state.selection.main.head).number,
    inView: top > box.top && bottom < box.bottom,
    wrapped: height > 1.5 * parseFloat(getComputedStyle(line).lineHeight),
    hasKeyboard: document.activeElement === root.host,
    previewAt: preview.scrollTop / (preview.scrollHeight - preview.clientHeight),
  };
}

/** Runs in the page: the marks over the first line's blanks, where its text ends, and the line as copied. */
function lookAtBlanks() {
  const { shadowRoot: root } = document.querySelector('#text-sheet-source');
  const line = root.querySelector('.cm-line');
  const range = document.createRange();
  range.selectNodeContents(line);
  const drawn = (mark) =>
    ['::before', '::after'].some((part) => parseFloat(getComputedStyle(mark, part).width) > 1);
  return {
    marks: [...line.querySelectorAll('.blank-mark')]
      .filter(drawn)
      .map((mark) => mark.className.split('is-')[1]),
    names: [...line.querySelectorAll('.invisible-name')].map((name) => name.textContent),
    right: range.getBoundingClientRect().right,
  };
}

/** Runs in the page: the lines of a short text. */
function lineTexts() {
  const { shadowRoot: root } = document.querySelector('#text-sheet-source');
  return [...root.querySelectorAll('.cm-line')].map((line) => line.textContent).join();
}

/** Goes to a line as a person would: Ctrl+G, its number, Enter. */
async function goToLine(page, line) {
  await page.keyboard.press('Control+g');
  await page.locator('#go-to-line-input').waitFor({ timeout: 5_000 });
  await page.keyboard.type(String(line));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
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
    localStorage.setItem(
      'refrain-csv-html.toolbarItems.text',
      JSON.stringify(['edit.cut', 'edit.paste', 'view.invisibles', 'lines.sortAscending']),
    ),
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

  // An opened file starts protected: typing asks first, and what was typed gets in once editing is started.
  await page.keyboard.type('x');
  seen = await page.evaluate(look);
  expect(seen.start.startsWith('select 1\n'), 'a protected text took what was typed');
  await page.click('.protection-banner button.primary');
  seen = await page.evaluate(look);
  expect(seen.start.startsWith('xselect 1\n'), 'what was typed was lost when editing started');
  await text.click({ position: { x: 60, y: 14 } });
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Delete');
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
  await page.keyboard.press('Control+/');
  seen = await page.evaluate(look);
  expect(
    seen.start.startsWith('-- with -- select 1\n') && seen.hasKeyboard,
    `Ctrl+/ on the first line of a SQL file left ${JSON.stringify(seen.start)}`,
  );

  await goToLine(page, LINES / 2);
  seen = await page.evaluate(look);
  expect(
    seen.caretLine === String(LINES / 2) && seen.hasKeyboard,
    `Ctrl+G to line ${LINES / 2} shows line ${seen.caretLine}`,
  );

  await page.keyboard.press('Control+f');
  await page.keyboard.type(LAST);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  seen = await page.evaluate(look);
  expect(seen.marked, 'Find did not show its match on the last line');

  const blanks = '氏名　山田\t営業  ';
  await drop(page, 'blanks.txt', `${blanks}\n`);
  await page.waitForTimeout(500);
  const before = await page.evaluate(lookAtBlanks);
  await page.click('.app-toolbar-button[data-command="view.invisibles"]');
  await page.waitForTimeout(300);
  seen = await page.evaluate(lookAtBlanks);
  expect(
    before.marks.length === 0 && seen.marks.join() === 'fullwidth,tab,trailing,trailing',
    `Show Invisible Characters marked ${JSON.stringify(seen.marks)}`,
  );
  expect(seen.right === before.right, 'the marks of invisible characters moved the text');
  await text.click({ position: { x: 60, y: 14 } });
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Control+c');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied === blanks, `with its marks shown, a line was copied as ${JSON.stringify(copied)}`);

  await drop(page, 'mixed.txt', 'one\r\ntwo\nthree\r\n');
  await page.waitForTimeout(500);
  const endings = await page.evaluate(() => {
    const { shadowRoot: root } = document.querySelector('#text-sheet-source');
    const shown = [...root.querySelectorAll('.line-ending')].filter((ending) =>
      ending.checkVisibility({ visibilityProperty: true }),
    );
    return shown.map((ending) => ending.textContent).join();
  });
  expect(endings === 'CRLF,LF,CRLF', `a file with mixed line endings shows ${JSON.stringify(endings)}`);

  await page.click('.start-editing');
  await text.click({ position: { x: 60, y: 14 } });
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Alt+ArrowDown');
  const moved = await page.evaluate(lineTexts);
  await page.click('.app-toolbar-button[data-command="lines.sortAscending"]');
  await page.waitForTimeout(300);
  const sorted = await page.evaluate(lineTexts);
  expect(moved === 'two,one,three,', `Alt+Down on the first line left ${JSON.stringify(moved)}`);
  expect(sorted === 'one,three,two,', `Sort Lines Ascending left ${JSON.stringify(sorted)}`);
  const keyboardAt = await page.evaluate(() => document.activeElement?.id);
  expect(keyboardAt === 'text-sheet-source', 'Sort Lines Ascending took the keyboard from the text');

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

  await drop(page, 'notes.md', Array(2_000).fill('word '.repeat(100)).join('\n'));
  await page.click('.app-toolbar-button[data-command="markdown.source"]');
  await goToLine(page, 1_500);
  seen = await page.evaluate(lookAtMarkdown);
  expect(
    seen.line === 1_500 && seen.inView && seen.wrapped && seen.hasKeyboard && seen.drawn < 500,
    `Ctrl+G to line 1500 of a Markdown text: ${JSON.stringify(seen)}`,
  );
  expect(
    seen.previewAt > 0.7 && seen.previewAt < 0.8,
    `the preview is at ${seen.previewAt} of a Markdown text that shows line 1500 of 2000`,
  );
  return errors;
}
