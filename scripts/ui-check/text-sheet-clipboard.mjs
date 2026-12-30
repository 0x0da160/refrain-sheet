// SPDX-License-Identifier: MIT
// Toolbar Cut and Paste on a Markdown sheet, run by scripts/ui-check/index.mjs
// in headless Chromium against the built app.
//
// A Markdown sheet keeps its whole text in one cell, and the toolbar's Cut
// used to run the grid's cut on that cell: one click emptied the document.
// Cut, Copy and Paste now act on the sheet's text editor, like Ctrl+X/C/V.
// jsdom has neither a caret nor the browser's editing commands, so only a
// real browser can show this. The check selects one word, cuts it with the
// toolbar, pastes it back at the start, and confirms the rest of the text
// is still there. Its page needs clipboard access (see index.mjs). A Markdown
// sheet's toolbar starts without Cut, Copy and Paste (design system D-52),
// so the check first arranges it with them, as a person can, keeping Bold
// and the Markdown Text button.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global document, localStorage */

/** Runs in the page: selects from one offset of the Markdown text to another, when given, and returns the text. */
function markdownText(selection) {
  const { shadowRoot } = document.querySelector('#markdown-sheet-source');
  const { view } = shadowRoot.querySelector('.cm-content').cmTile.root;
  if (selection) {
    view.dispatch({ selection: { anchor: selection[0], head: selection[1] } });
  }
  return view.state.doc.toString();
}

/**
 * @param {import('playwright').Page} page
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkTextSheetClipboard(page) {
  await page.evaluate(() =>
    localStorage.setItem(
      'refrain-csv-html.toolbarItems.markdown',
      JSON.stringify(['format.bold', 'edit.cut', 'edit.copy', 'edit.paste', 'markdown.source']),
    ),
  );
  // The welcome screen's first new-file card is "New RSF Spreadsheet".
  await page.locator('.welcome-action').first().click();
  await page.waitForSelector('.sheet-add', { timeout: 10_000 });
  await page.click('.sheet-add');
  await page.waitForSelector('.sheet-kind-picker', { timeout: 5_000 });
  await page.click('.sheet-kind-picker label:has(input[value="markdown"])');
  await page.locator('dialog[open] button.primary').click();
  // A new Markdown sheet opens in its formatted view, and the text box is hidden
  // there, so the check confirms that default and then picks the Markdown mode.
  try {
    await page.waitForSelector('.markdown-visual-pane .markdown-visual', {
      state: 'visible',
      timeout: 5_000,
    });
  } catch {
    return ['text-sheet-clipboard: a new Markdown sheet does not open in its formatted view'];
  }
  await page.click('.app-toolbar-button[data-command="markdown.source"]');
  const editor = page.locator('#markdown-sheet-source .cm-content');
  try {
    await editor.waitFor({ timeout: 5_000 });
  } catch {
    return ['text-sheet-clipboard: the new Markdown sheet shows no text editor'];
  }
  await editor.click();
  await page.keyboard.type('# Title\n\nkeep this word');
  const at = '# Title\n\nkeep this '.length;
  await page.evaluate(markdownText, [at, at + 4]);
  const errors = [];
  const bold = await page.getAttribute('.app-toolbar-button[data-command="format.bold"]', 'aria-disabled');
  if (bold !== 'true') {
    errors.push("text-sheet-clipboard: Bold is not turned off in a Markdown sheet's text");
  }
  await page.click('.app-toolbar-button[data-command="edit.cut"]');
  await page.waitForTimeout(300);
  const afterCut = await page.evaluate(markdownText);
  if (afterCut !== '# Title\n\nkeep this ') {
    errors.push(
      `text-sheet-clipboard: toolbar Cut left ${JSON.stringify(afterCut)}, expected only "word" cut`,
    );
  }
  await page.evaluate(markdownText, [0, 0]);
  await page.click('.app-toolbar-button[data-command="edit.paste"]');
  await page.waitForTimeout(300);
  const afterPaste = await page.evaluate(markdownText);
  if (afterPaste !== 'word# Title\n\nkeep this ') {
    errors.push(`text-sheet-clipboard: toolbar Paste left ${JSON.stringify(afterPaste)}`);
  }
  return errors;
}
