// SPDX-License-Identifier: MIT
// The tables of the formatted Markdown view, run by scripts/ui-check/index.mjs
// in headless Chromium against the built app.
//
// The widths of a table's columns are worked out from what the browser measures
// (src/ui/markdown/table-layout.ts), and dragging the edge of the text, scrolling
// a table inside its frame and putting HTML on the clipboard need a browser too.
// The check opens one document at the width of a desktop window, a tablet and a
// phone: no column may be so narrow that its text stands on end, and the document
// itself may not scroll sideways. On the desktop it then drags the edge of the
// text, opens a table in a window, and copies one.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DragEvent, File, document, getComputedStyle, navigator, window */

const LONG =
  '週末にすべてのデータをまとめて新しい環境へ移し、月曜の朝から切り替えます。準備の手順は少なく、並行運用の期間もいりません。';

const DOCUMENT = [
  '# Tables',
  '',
  '| 方式 | 担当 | 概要 | 主なリスク |',
  '| --- | --- | --- | --- |',
  `| 一括移行 | 田中 | ${LONG} | 戻す手順を先に確かめます。 |`,
  `| 段階移行 | 佐藤 | ${LONG}${LONG} | 期間が長くなります。 |`,
  '',
  `| ${Array.from({ length: 14 }, (_, i) => `見出し${i}`).join(' | ')} |`,
  `|${' --- |'.repeat(14)}`,
  `| ${Array.from({ length: 14 }, () => 'まとまった長さの文章').join(' | ')} |`,
  '',
  '| Code | Name |',
  '| --- | --- |',
  '| 007 | りんご<br>（箱入り） |',
  '',
].join('\n');

/** The widths of a page: a desktop window, a tablet held upright and a phone. */
const SCREENS = [
  { name: 'desktop', width: 1280, height: 900, hasTouch: false },
  { name: 'tablet', width: 820, height: 1180, hasTouch: true },
  { name: 'phone', width: 390, height: 844, hasTouch: true },
];

/** Fewer characters than this on a line, in a cell with more text than that, is text standing on end. */
const FEWEST_CHARACTERS = 4;

/**
 * Runs in the page: how each table is laid out, and whether the document scrolls
 * sideways. A column is measured in the characters of its own text: without a
 * Japanese font, as in CI, one is drawn narrower than the size of the font.
 */
function readTables() {
  const view = document.querySelector('.markdown-visual');
  const pen = document.createElement('canvas').getContext('2d');
  return {
    scrollsSideways: view.scrollWidth > view.clientWidth,
    text: Math.round(view.querySelector('h1').getBoundingClientRect().width),
    tables: [...view.querySelectorAll('.md-table')].map((frame) => ({
      wider: frame.scrollWidth - frame.clientWidth,
      columns: [...frame.querySelectorAll('tbody tr:first-child td')].map((cell) => {
        const style = getComputedStyle(cell);
        const width = cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const { length } = cell.textContent;
        pen.font = style.font;
        return { characters: (width * length) / pen.measureText(cell.textContent).width, length };
      }),
    })),
  };
}

async function openDocument(context, url, errors, name) {
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
  await page.goto(url);
  await page.waitForSelector('.menu-bar', { state: 'attached', timeout: 10_000 });
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'tables.md', { type: 'text/markdown' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, DOCUMENT);
  try {
    await page.waitForSelector('.markdown-visual .is-fitted', { timeout: 10_000 });
    return page;
  } catch {
    errors.push(`markdown-tables: ${name}: the dropped document never showed a fitted table`);
    return null;
  }
}

/** Drags the edge of the text, opens a table in a window and copies one. */
async function checkActions(page, errors) {
  const before = await page.evaluate(readTables);
  const grip = await page.locator('.md-width-edge.is-right .md-width-grip').boundingBox();
  const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y);
  await page.mouse.move(x + 100, y);
  await page.mouse.up();
  await page.waitForTimeout(200);
  const after = await page.evaluate(readTables);
  // The text stays centred, so both sides move by what one was dragged.
  if (Math.abs(after.text - before.text - 200) > 16) {
    errors.push(
      `markdown-tables: dragging the edge by 100px took the text from ${before.text} to ${after.text}`,
    );
  }

  const row = page.locator('.markdown-visual-row', { has: page.locator('.md-table') }).nth(2);
  await row.locator('.md-table').hover();
  await row.locator('.markdown-block-copy').click();
  await page.locator('.markdown-copy-popover .item').first().click();
  await page.waitForTimeout(200);
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const read = async (type) => (item.types.includes(type) ? (await item.getType(type)).text() : '');
    return { text: await read('text/plain'), html: await read('text/html') };
  });
  if (copied.text !== 'Code\tName\n007\t"りんご\n（箱入り）"') {
    errors.push(`markdown-tables: the copied text is ${JSON.stringify(copied.text)}`);
  }
  if (!/<table>.*mso-number-format.*007.*<\/table>/s.test(copied.html)) {
    errors.push(`markdown-tables: the copied HTML is ${JSON.stringify(copied.html)}`);
  }

  await row.locator('.md-table').hover();
  await row.locator('.markdown-block-view').click();
  await page.locator('.markdown-table-view-popover .item').last().click();
  try {
    await page.waitForSelector('dialog[open] .md-table-window td', { timeout: 5_000 });
    await page.keyboard.press('Escape');
  } catch {
    errors.push('markdown-tables: the table never opened in a window');
  }
}

/**
 * @param {import('playwright').Browser} browser
 * @param {string} url
 * @returns {Promise<string[]>} problems found (empty when the check passes)
 */
export async function checkMarkdownTables(browser, url) {
  const errors = [];
  await Promise.all(
    SCREENS.map(async ({ name, width, height, hasTouch }) => {
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch,
        isMobile: hasTouch,
        permissions: ['clipboard-read', 'clipboard-write'],
      });
      const page = await openDocument(context, url, errors, name);
      if (page) {
        const { scrollsSideways, tables } = await page.evaluate(readTables);
        if (scrollsSideways) {
          errors.push(`markdown-tables: ${name}: the document scrolls sideways`);
        }
        tables.forEach(({ columns }, i) => {
          for (const { characters, length } of columns) {
            if (characters < Math.min(FEWEST_CHARACTERS, length) - 0.5) {
              errors.push(
                `markdown-tables: ${name}: table ${i + 1} has a column ${characters.toFixed(1)} characters wide for a text of ${length}`,
              );
            }
          }
        });
        if (tables[1].wider <= 0) {
          errors.push(`markdown-tables: ${name}: a table of 14 columns does not scroll in its frame`);
        }
        if (name === 'desktop') {
          await checkActions(page, errors);
        }
      }
      await context.close();
    }),
  );
  return errors;
}
