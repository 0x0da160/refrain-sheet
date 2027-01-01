// SPDX-License-Identifier: MIT
// The twelve representative tasks of the UI plan, and five of handing over a
// CSV file (docs/next-generation-concept.md), each done the way a person
// finds it today: through the home, the menus, the toolbar, the context menus
// and the panels, typing only data and the keys that commit it (Enter, Tab,
// Escape).
// Shortcuts are left out on purpose: a person who does not know them is the
// one the plan measures for. ./tasks.mjs counts the steps of `run`, times
// them, and runs `check` to prove the task really got done.
//
// When the UI changes, rewrite `run` to the new shortest way a person finds,
// never to a path the UI does not show. `setup` (not counted) only prepares
// the document; `check` reads the result from the screen or the saved file.

/* The evaluate() callbacks below run in the browser, not in Node. */
/* global Blob, DOMException, File, getComputedStyle, matchMedia, window */

import { LATER_CSV, SAMPLE_CSV, UNCAREFUL_CSV } from './catalog-states.mjs';

/**
 * @typedef {object} UiTask
 * @property {string} id
 * @property {string} title
 * @property {'home' | 'csv' | 'rsf'} doc
 * @property {'desktop' | 'laptop' | 'tablet' | 'phone'} [size]
 * @property {(app: unknown) => Promise<void>} [setup]
 * @property {(app: unknown) => Promise<void>} run
 * @property {(app: unknown, ctx: unknown) => Promise<string | null>} check
 */

/** A small price list whose subtotals straddle 1,000 (for the conditional format task). */
export const TASK_ROWS = [
  ['Item', 'Category', 'Price', 'Qty', 'Subtotal'],
  ['りんご', 'Fruit', '120', '12', '=C2*D2'],
  ['みかん', 'Fruit', '80', '10', '=C3*D3'],
  ['キャベツ', 'Vegetable', '198', '5', '=C4*D4'],
  ['にんじん', 'Vegetable', '60', '20', '=C5*D5'],
  ['牛乳', 'Dairy', '230', '4', '=C6*D6'],
  ['チーズ', 'Dairy', '480', '3', '=C7*D7'],
];
const SUBTOTALS = [1440, 800, 990, 1200, 920, 1440];
/** The sample CSV's amounts (column F), largest first. */
const AMOUNTS_DESC = SAMPLE_CSV.split('\r\n')
  .slice(1)
  .map((line) => Number(line.split(',')[5]))
  .sort((a, b) => b - a);

const csvFile = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const CSV_FILE = csvFile('sales.csv', SAMPLE_CSV);
/** The sample CSV with row 4's units (D4) changed to 15: what a faithful save writes. */
const withUnits = (units) =>
  SAMPLE_CSV.split('\r\n')
    .map((line, i) => (i === 3 ? line.split(',').with(3, units).join(',') : line))
    .join('\r\n');
const EDITED_CSV = withUnits('15');

/** Units are whole numbers: the rule another system sets for the file. */
const CHECK_FILE = {
  name: 'sales-check.json',
  mimeType: 'application/json',
  buffer: Buffer.from(
    JSON.stringify({
      type: 'refrain-sheet.csv-check',
      version: 1,
      name: 'Monthly import',
      headerRow: true,
      file: {},
      columns: [{ column: { heading: 'units' }, format: { kind: 'number', decimals: 0, negative: false } }],
    }),
  ),
};

/** The text of a cell as shown. */
const shown = async (app, row, col) => ((await app.cell(row, col).textContent()) ?? '').trim();

/**
 * The texts of a column's data cells as they appear from top to bottom (a
 * sort or a filter changes the order on screen, not the rows' numbers).
 */
const columnOnScreen = (app, col) =>
  app.page.locator(`.vgrid-rows .vcell[data-col="${col}"]:not([data-row="0"])`).evaluateAll((cells) =>
    cells
      .map((cell) => [cell.getBoundingClientRect().top, (cell.textContent ?? '').trim()])
      .sort((a, b) => a[0] - b[0])
      .map(([, text]) => text),
  );

/**
 * Opens the sample CSV, edits D4, starts editing when the protection banner
 * asks (Enter a second time), and saves.
 */
async function openEditSave(app) {
  await app.chooseFile(() => app.command('file.open'), CSV_FILE);
  await app.select(3, 3);
  await typeUnits(app);
  await app.toolbar('file.save');
}

/** Types 15 into the chosen cell of a protected file, which takes Enter a second time. */
async function typeUnits(app) {
  await app.type('15');
  await app.press('Enter');
  await app.page.locator('.banner-attention').waitFor({ timeout: 5_000 });
  await app.press('Enter');
}

/** Opens the edited cells from the file's details. */
async function openEditedCells(app) {
  await app.click('.status-more:visible', 'details');
  const row = app.page.locator('.status-table tr', { hasText: /^(Edited cells|編集済みセル)/ });
  await app.click(row.locator('button'), 'edited cells');
}

/** Opens Check Import and picks the check sheet's file. */
async function checkImport(app) {
  await app.command('data.checkImport');
  const open = '.import-check-panel .import-check-actions button';
  await app.chooseFile(() => app.click(open, 'open check sheet file'), CHECK_FILE);
}

async function checkSaved(app, ctx) {
  const saved = await ctx.download();
  if (saved === null) return 'no file was saved';
  return saved === EDITED_CSV ? null : 'the saved file differs from the original beyond the edited cell';
}

/**
 * Opens the menu of a column from its heading, whose button shows once the
 * heading is pointed at, or on a touch screen once it is tapped.
 */
async function openHeadingMenu(app, col, name) {
  const heading = app.cell(0, col);
  if (await app.page.evaluate(() => matchMedia('(hover: hover)').matches)) await heading.hover();
  else await app.select(0, col);
  await app.click(heading.locator('.header-filter-button'), `menu of ${name}`);
}

/** Presses a job on the home, by its name in either language. */
const homeJob = (app, name) =>
  app.click(app.page.locator('.welcome-jobs').getByRole('button', { name }), 'a job on the home');

/** @type {UiTask[]} */
export const TASKS = [
  {
    id: 'open-edit-save',
    title: 'Open a CSV, fix one cell and save it in the same format',
    doc: 'home',
    run: openEditSave,
    check: checkSaved,
  },
  {
    id: 'sort-descending',
    title: 'Sort a column in descending order',
    doc: 'csv',
    async run(app) {
      await openHeadingMenu(app, 5, 'amount');
      await app.click(app.page.locator('.column-menu-sort').last(), 'descending');
    },
    async check(app) {
      const values = (await columnOnScreen(app, 5)).slice(0, 5).map(Number);
      const top = AMOUNTS_DESC.slice(0, 5);
      return values.every((v, i) => v === top[i]) ? null : `amount shows ${values.join(', ')} at the top`;
    },
  },
  {
    id: 'filter-by-value',
    title: 'Filter rows by a value',
    doc: 'csv',
    async run(app) {
      await openHeadingMenu(app, 1, 'region');
      await app.click(app.page.locator('.column-menu-all'), 'all values');
      // The label ends with how many rows hold the value.
      await app.click(app.page.locator('.column-menu .check-row', { hasText: /^East\d*$/ }), 'East');
      await app.click(
        app.page.locator('.column-menu .primary, [class*="column-menu"] button.primary').first(),
        'apply',
      );
    },
    async check(app) {
      const regions = (await columnOnScreen(app, 1)).filter(Boolean);
      const ok = regions.length > 0 && regions.every((r) => r === 'East');
      return ok ? null : `region shows ${regions.slice(0, 8).join(', ')}`;
    },
  },
  {
    id: 'sum-row',
    title: 'Add a total row with SUM',
    doc: 'rsf',
    async run(app) {
      await app.select(7, 4);
      await app.type('=SUM(E2:E7)');
      await app.press('Enter');
    },
    async check(app) {
      const total = await shown(app, 7, 4);
      return total === String(SUBTOTALS.reduce((a, b) => a + b)) ? null : `the total shows "${total}"`;
    },
  },
  {
    id: 'long-formula',
    title: 'Type a long formula and check it',
    doc: 'rsf',
    async run(app) {
      await app.select(1, 5);
      await app.type('=IF(E2>=1000,ROUND(E2*1.1,0),E2-100)');
      await app.press('Enter');
      await app.select(1, 5);
    },
    async check(app) {
      const value = await shown(app, 1, 5);
      const bar = await app.page.locator('.formula-bar textarea').first().inputValue();
      if (value !== '1584') return `the cell shows "${value}"`;
      return bar.startsWith('=IF(') ? null : `the formula bar shows "${bar}"`;
    },
  },
  {
    id: 'color-and-borders',
    title: 'Give a range a fill colour and borders',
    doc: 'rsf',
    async run(app) {
      await app.select(0, 0, 6, 4);
      await app.toolbar('format.backgroundColor');
      await app.click(app.page.locator('.color-picker-swatches .color-swatch').nth(12), 'a colour');
      await app.toolbar('format.borders');
      await app.click('#format-borders-preset-all', 'all borders');
    },
    async check(app) {
      const fill = await app.cell(3, 2).evaluate((el) => getComputedStyle(el).backgroundColor);
      return /rgba?\(255, 255, 255|transparent|rgba\(0, 0, 0, 0\)/.test(fill) ? `the fill is ${fill}` : null;
    },
  },
  {
    id: 'thousands-separator',
    title: 'Show numbers with a thousands separator',
    doc: 'rsf',
    async run(app) {
      await app.select(1, 4, 6, 4);
      await app.command('format.presetNumber');
    },
    async check(app) {
      const value = await shown(app, 1, 4);
      return value.startsWith('1,440') ? null : `the subtotal shows "${value}"`;
    },
  },
  {
    id: 'conditional-format',
    title: 'Colour subtotals of 1,000 or more red',
    doc: 'rsf',
    async run(app) {
      await app.select(1, 4, 6, 4);
      await app.command('format.conditionalFormatting');
      // The rule offers "greater than" but not "at least": 1,000 or more is "greater than 999".
      await app.click('#cf-value1', 'value');
      await app.type('999');
      await app.click(app.page.locator('.side-panel button.primary').last(), 'apply rule');
    },
    async check(app) {
      const colors = [];
      for (let row = 1; row <= 6; row++) {
        colors.push(await app.cell(row, 4).evaluate((el) => getComputedStyle(el).backgroundColor));
      }
      const marked = colors.map((c, i) => [c !== colors[1], SUBTOTALS[i] >= 1000]);
      // Row 2 (800) stays plain; every 1,000-or-more row differs from it.
      return marked.every(([differs, big]) => differs === big) ? null : `fills: ${colors.join(', ')}`;
    },
  },
  {
    id: 'chart-with-title',
    title: 'Make a chart and give it a title',
    doc: 'rsf',
    async run(app) {
      await app.select(0, 0, 6, 4);
      await app.command('insert.chart');
      // A phone held upright does not open the settings by themselves: the bar under the chart does.
      if (app.size === 'phone') {
        await app.click(app.page.locator('.sheet-object-bar').getByRole('button'), 'Settings');
      }
      await app.click(app.page.getByLabel(/^(Title|タイトル)$/), 'title');
      await app.type('Sales');
      await app.press('Enter');
    },
    async check(app) {
      const titles = await app.page.locator('.sheet-object svg text').allTextContents();
      return titles.includes('Sales') ? null : 'the chart shows no title "Sales"';
    },
  },
  {
    id: 'markdown-heading-table',
    title: 'Write a heading and a table in Markdown',
    doc: 'home',
    // In the formatted view, with the toolbar's Paragraph Type and Table: no
    // Markdown to know. The caret starts in the new table's first header
    // cell, and Tab moves from cell to cell (the third column stays empty).
    async run(app) {
      await app.command('file.newMarkdown');
      await app.click('.markdown-visual p', 'the text');
      await app.type('Report');
      await app.click('.app-toolbar [data-command="markdown.blockKind"]', 'Paragraph Type');
      await app.click('.markdown-kind-h1', 'Heading 1');
      await app.click('.app-toolbar [data-command="markdown.table"]', 'Table');
      await app.type('Item');
      await app.press('Tab');
      await app.type('Qty');
      await app.press('Tab');
      await app.press('Tab');
      await app.type('Apple');
      await app.press('Tab');
      await app.type('12');
    },
    async check(app) {
      const pane = app.page.locator('.markdown-visual-pane');
      const headings = await pane.locator('h1').allTextContents();
      const cells = await pane.locator('table th, table td').allTextContents();
      const filled = ['Item', 'Qty', 'Apple', '12'].every((text) => cells.includes(text));
      return headings.join() === 'Report' && filled
        ? null
        : `the page shows heading(s) ${JSON.stringify(headings)} and cells ${JSON.stringify(cells)}`;
    },
  },
  {
    id: 'print-one-page',
    title: 'Print on one page',
    doc: 'rsf',
    async run(app) {
      await app.command('file.print');
      await app.click(app.page.locator('.side-panel button.primary').last(), 'print');
    },
    async check(app) {
      const printed = await app.page.evaluate(() => window.__uiTasksPrinted ?? 0);
      if (printed === 0) return 'the browser was never asked to print';
      // The panel's preview counts the pages, so "one page" is read back from the app.
      const count = await app.page.locator('.print-preview-count').textContent();
      return /^(1 page|1 ?ページ)$/.test(count?.trim() ?? '') ? null : `the preview counts "${count}"`;
    },
  },
  {
    id: 'phone-edit-save',
    title: 'On a phone, fix one cell and save',
    doc: 'home',
    size: 'phone',
    run: openEditSave,
    check: checkSaved,
  },
  {
    id: 'check-fix-save',
    title: 'Open a CSV, check it against a check sheet, fix what breaks a rule and save',
    doc: 'home',
    async run(app) {
      const broken = { ...CSV_FILE, buffer: Buffer.from(withUnits('15個')) };
      await app.chooseFile(() => app.command('file.open'), broken);
      await checkImport(app);
      await app.click('.import-check-panel .result-row', 'the value that breaks the rule');
      await typeUnits(app);
      await app.toolbar('file.save');
    },
    check: checkSaved,
  },
  {
    id: 'review-hand-over',
    title: 'See what was changed and that the file keeps the rules, and hand it over with a change record',
    doc: 'csv',
    // Checked and changed since, with the panel closed to see the whole table.
    async setup(app) {
      await checkImport(app);
      await app.click('.import-check-panel .side-panel-close-btn');
      await app.select(3, 3);
      await typeUnits(app);
    },
    async run(app) {
      // It lists the changes, and says what Check Import finds in the file as it is now.
      await openEditedCells(app);
      const record = /^(Save and Make Change Record…|保存して変更票を作る…)$/;
      await app.click(app.page.getByRole('button', { name: record }), 'save and make change record');
      await app.click('dialog[open] .dialog-buttons button.primary', 'save and make');
      await app.click('dialog[open] .dialog-buttons button.primary', 'save the record');
    },
    async check(app, ctx) {
      const record = await ctx.download();
      if (!record?.startsWith('<!doctype html>')) return 'no change record was saved';
      return record.includes('Monthly import') ? null : 'the record does not say what the check found';
    },
  },
  {
    id: 'check-before-sending',
    title: 'See what is worth a look in a CSV file before sending it',
    doc: 'home',
    async run(app) {
      const file = csvFile('members.csv', UNCAREFUL_CSV);
      await app.chooseFile(() => homeJob(app, /^(Check Before Sending|渡す前に確かめる)/), file);
    },
    // Two characters of one platform, sixteen values other software changes and a row that is there twice.
    async check(app) {
      const counts = await app.page.locator('.check-panel .finding-row-amount').allTextContents();
      return counts.join() === '2,16,1' ? null : `the panel counts ${counts.join(', ') || 'nothing'}`;
    },
  },
  {
    id: 'compare-hand-over',
    title: 'See what differs between two CSV files, and hand it over with a change record',
    doc: 'home',
    async run(app) {
      await homeJob(app, /^(Compare Two Files|2つのファイルを比較)/);
      const pick = app.page.getByRole('button', {
        name: /^(Choose the file for Before|前のファイルを選ぶ)$/,
      });
      await app.chooseFile(
        () => app.click(pick, 'choose the files'),
        { ...csvFile('sales-2026-11.csv', SAMPLE_CSV) },
        { ...csvFile('sales-2026-12.csv', LATER_CSV) },
      );
      await app.click('dialog[open] .dialog-buttons button.primary', 'compare');
      const record = app.page.getByRole('button', { name: /^(Make Change Record…|変更票を作る…)$/ });
      // A phone keeps what is under the first line of the result folded.
      if (!(await record.isVisible())) await app.click('.compare-findings-toggle', 'the whole result');
      await app.click(record, 'make change record');
      await app.click('dialog[open] .dialog-buttons button.primary', 'make the record');
      await app.click('dialog[open] .dialog-buttons button.primary', 'save the record');
    },
    async check(app, ctx) {
      const record = await ctx.download();
      if (!record?.startsWith('<!doctype html>')) return 'no change record was saved';
      return record.includes('sales-2026-12.csv') ? null : 'the record does not name the second file';
    },
  },
  {
    id: 'save-elsewhere',
    title: 'Save to another place after the file could not be overwritten',
    doc: 'home',
    // The run stands in for the browser's own Open and Save dialogs, so they are not counted.
    async setup(app) {
      await app.page.evaluate((csv) => {
        const file = (name, content, write) => ({
          kind: 'file',
          name,
          isSameEntry: async (other) => other.name === name,
          queryPermission: async () => 'granted',
          requestPermission: async () => 'granted',
          getFile: async () => new File([content()], name, { lastModified: 0 }),
          createWritable: write,
        });
        const written = [];
        const full = async () => {
          throw new DOMException('The disk is full.', 'QuotaExceededError');
        };
        const copy = async () => ({
          write: async (part) => void written.push(part.slice()),
          close: async () => {
            window.__uiTasksSaved = await new Blob(written).text();
          },
        });
        window.showOpenFilePicker = async () => [file('sales.csv', () => csv, full)];
        window.showSaveFilePicker = async () => file('sales-2.csv', () => new Blob(written), copy);
      }, SAMPLE_CSV);
      await app.command('file.open');
      await app.select(3, 3);
      await typeUnits(app);
    },
    async run(app) {
      await app.toolbar('file.save');
      const saveAs = app.page.getByRole('button', { name: /^(Save As…|名前を付けて保存…)$/ });
      await app.click(saveAs, 'save as');
    },
    async check(app) {
      const saved = await app.page.evaluate(() => window.__uiTasksSaved ?? null);
      if (saved === null) return 'nothing was saved elsewhere';
      if (saved !== EDITED_CSV) return 'the saved file differs from the original beyond the edited cell';
      const name = await app.page.locator('.tab-bar').textContent();
      return name?.includes('sales-2.csv') ? null : `the tab shows "${name}"`;
    },
  },
];
