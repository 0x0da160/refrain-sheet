// SPDX-License-Identifier: MIT
// The lines of a long JSON document, run by scripts/ui-check/index.mjs in
// headless Chromium against the built app.
//
// The code editor is a transparent textarea over the drawn lines, and lays
// out only the blocks of lines near the view (src/ui/source/line-blocks.ts).
// The caret and the selection are the textarea's, so a block out of view must
// be exactly as tall as the textarea's own lines there: a fraction of a pixel
// for each line puts the caret on another line far down the document. Only a
// real layout can show that. The check opens a document with short lines and
// with lines that wrap, and compares the two heights at several window widths
// and at another zoom.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, document, window */

const ITEMS = 1200;

/** Runs of lines that never wrap, runs that do, and one of ever longer lines, to be cut off at the right width. */
function longJson() {
  const items = Array.from({ length: ITEMS }, (_, i) => {
    let note = 'short';
    if (i >= ITEMS - 400) {
      note = 'word '.repeat((i - ITEMS + 400) / 8);
    } else if (i % 400 > 340) {
      note = '折り返す長い行 with some words and 😀 '.repeat(1 + (i % 9));
    }
    return { id: i, name: `商品 ${i}`, note };
  });
  return JSON.stringify(items, null, 2);
}

/**
 * @param {import('playwright').Page} page
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkCodeLines(page) {
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'lines.json', { type: 'application/json' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, longJson());
  try {
    await page.waitForSelector('.source-code-block', { timeout: 10_000 });
  } catch {
    return ['code-lines: the dropped JSON never showed its lines'];
  }
  const errors = [];
  const check = async (at) => {
    await page.waitForTimeout(200);
    const seen = await page.evaluate(() => {
      const layer = document.querySelector('.source-code-layer');
      const input = layer.parentElement.querySelector('textarea');
      // A copy with no height of its own says how tall its text is.
      const copy = input.cloneNode();
      copy.value = input.value;
      copy.style.height = '0';
      input.after(copy);
      const typed = copy.scrollHeight;
      copy.remove();
      const line = parseFloat(window.getComputedStyle(layer).lineHeight);
      const lines = [...layer.querySelectorAll('.source-code-line')];
      return {
        typed,
        // The layer has room for one more line than the text.
        drawn: layer.getBoundingClientRect().height - line,
        leftOut: lines.filter((el) => !el.checkVisibility({ contentVisibilityAuto: true })).length,
        lines: lines.length,
      };
    });
    if (Math.abs(seen.drawn - seen.typed) > 1) {
      errors.push(
        `code-lines: ${at}: the drawn lines are ${seen.drawn}px tall, the typed ones ${seen.typed}px`,
      );
    }
    if (seen.leftOut < seen.lines / 3) {
      errors.push(
        `code-lines: ${at}: only ${seen.leftOut} of ${seen.lines} lines are left out of the layout`,
      );
    }
  };
  for (const width of [1400, 1130, 900]) {
    await page.setViewportSize({ width, height: 800 });
    await check(`window ${width}px wide`);
  }
  await page.hover('.source-code-scroller');
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await check('zoomed in');
  return errors;
}
