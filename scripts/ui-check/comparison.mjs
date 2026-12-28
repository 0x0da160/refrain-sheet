// SPDX-License-Identifier: MIT
// Comparing two files, run by scripts/ui-check/index.mjs in headless Chromium
// against the built app.
//
// jsdom lays nothing out, so only a real browser can show that the two sides
// stay at the same place: this check drops two CSV files on the place to
// compare them, scrolls down and sideways, and measures where the rows, the
// headings and the columns of both sides stand. It then goes to a change far
// to the right, which must come into view, and at a phone's width finds the
// cards of the changed rows inside the window.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, document, innerHeight, innerWidth, window */

const COLUMNS = 30;
const ROWS = 400;

/** A table with one value changed in its last column and one row more. */
function csv(changed) {
  const rows = [Array.from({ length: COLUMNS }, (_, c) => (c === 0 ? 'code' : `value ${c}`))];
  for (let r = 0; r < ROWS; r++) {
    if (r === 5 && !changed) continue;
    rows.push(
      Array.from({ length: COLUMNS }, (_, c) =>
        c === 0 ? `K${r}` : changed && r === 300 && c === COLUMNS - 1 ? 'other' : String(r * c),
      ),
    );
  }
  return rows.map((row) => row.join(',')).join('\n');
}

/** Drags two files over the window, and drops them on the place to compare them. */
async function dropTwo(page) {
  await page.evaluate(
    ([before, after]) => {
      const data = new DataTransfer();
      data.items.add(new File([after], 'stock-2.csv', { lastModified: 1 }));
      data.items.add(new File([before], 'stock-1.csv', { lastModified: 1 }));
      for (const type of ['dragenter', 'dragover', 'drop']) {
        const at = { clientX: innerWidth * 0.3, clientY: innerHeight * 0.4 };
        window.dispatchEvent(
          new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, ...at }),
        );
      }
    },
    [csv(false), csv(true)],
  );
}

/** Where the cells in view stand: each row's two sides, and the headings over them. */
const placesOf = (page) =>
  page.evaluate(() => {
    const view = document.querySelector('.compare-table').getBoundingClientRect();
    const boxes = (row) =>
      [...row.querySelectorAll('.compare-cells')].map((pane) => {
        const from = pane.getBoundingClientRect();
        return [...pane.querySelectorAll('.compare-cell:not(.pinned)')].map((cell) => ({
          text: cell.textContent,
          left: Math.round(cell.getBoundingClientRect().left - from.left),
        }));
      });
    const head = document.querySelector('.compare-row.head');
    const under = head.getBoundingClientRect().bottom;
    const rows = [...document.querySelectorAll('.compare-row:not(.head):not(.folded)')]
      .filter((row) => row.getBoundingClientRect().top >= under && row.querySelectorAll('.void').length === 0)
      .map(boxes);
    return { headAtTop: Math.abs(head.getBoundingClientRect().top - view.top) < 2, head: boxes(head), rows };
  });

/**
 * @param {import('playwright').Page} page
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkComparison(page) {
  const errors = [];
  await dropTwo(page);
  try {
    await page.waitForSelector('.compare-table .compare-row.added', { timeout: 10_000 });
  } catch {
    return ['comparison: two dropped files never showed the row that only one of them has'];
  }
  const names = await page.$$eval('.compare-file-name', (nodes) => nodes.map((node) => node.textContent));
  if (names.join() !== 'stock-1.csv,stock-2.csv') {
    errors.push(`comparison: the files stand as ${names.join()}, not the earlier one first`);
  }
  await page.locator('.compare-table').evaluate((view) => {
    view.scrollTop = 120;
    view.scrollLeft = 700;
  });
  await page.waitForTimeout(200);
  const { headAtTop, head, rows } = await placesOf(page);
  if (!headAtTop) errors.push('comparison: the headings left the top of the table when it was scrolled');
  if (rows.length === 0) errors.push('comparison: no row is drawn after scrolling');
  if (rows.some(([left, right]) => JSON.stringify(left) !== JSON.stringify(right))) {
    errors.push('comparison: the two sides of an unchanged row do not stand at the same place');
  }
  const lefts = (cells) => cells.map((cell) => cell.left).join();
  if (rows.some(([left]) => lefts(left) !== lefts(head[0]))) {
    errors.push('comparison: the values do not stand under their headings after scrolling sideways');
  }
  // The changed value is in the last of 30 columns.
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown');
  await page.waitForTimeout(200);
  const inView = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('.compare-row.at .compare-cell.different')];
    return cells.map((cell) => {
      const box = cell.getBoundingClientRect();
      const pane = cell.closest('.compare-cells').getBoundingClientRect();
      const seen = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return box.left >= pane.left - 1 && box.right <= pane.right + 1 && cell.contains(seen);
    });
  });
  if (inView.length !== 2 || inView.includes(false)) {
    errors.push('comparison: going to a change did not bring its value into view on both sides');
  }

  await page.setViewportSize({ width: 390, height: 800 });
  try {
    await page.waitForSelector('.compare-card', { timeout: 5_000 });
  } catch {
    return [...errors, 'comparison: at a phone’s width the changed rows are not shown as cards'];
  }
  const outside = await page.evaluate(() =>
    ['.compare-card', '.compare-phone-bar', '.compare-files'].filter((selector) => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return box.left < 0 || box.right > innerWidth + 1;
    }),
  );
  if (outside.length > 0) errors.push(`comparison: wider than a phone’s window: ${outside.join(', ')}`);
  return errors;
}
