// SPDX-License-Identifier: MIT
// Capture the landing page's marketing screenshots straight from the real app.
//
// Drives the built distribution (dist/index.html) in headless Chromium —
// same loading path as scripts/ui-check/index.mjs — to the real UI states the
// landing page shows:
//   - site/partials/csv.html (and the SoftwareApplication screenshot in
//     scripts/build/landing.mjs): a Shift_JIS sales ledger with one edited
//     cell, on a desktop window, in Japanese;
//   - site/partials/mobile.html: the same ledger on a phone with one edited
//     cell and the bottom action bar, and All Actions, once per language
//     (the page picks its own language's files: `{lang}` in their names);
//   - the clean-up block of site/partials/csv.html: a Shift_JIS member list
//     after two Data > Clean Up Values tools (Pad Numbers with Zeros, then
//     Full-width and Half-width), with its edited-cells list open, in
//     Japanese;
//   - site/partials/xlsx.html: the app's own sales sample (Help > Open a
//     Sample) exported as an .xlsx file and opened again, with data bars and
//     a chart added, once per language;
//   - site/partials/text.html: a small Python file open in the text editor
//     with one name selected in several places, once per language.
// It writes each shot into site/assets/ as a master-resolution .webp plus
// the smaller responsive srcset variants the partials already reference. Re-run this whenever the UI changes enough
// that the screenshot looks stale; it always overwrites the same file
// names, so no other file needs editing. The demos on the features
// stage are drawn, not captured (brand guidelines D-42, D-59) — compare it against a fresh capture of
// the same flow when either changes.
//
// With --readme it instead captures the moving image at the top of README.md
// (docs/readme/refrain-sheet-demo.gif): the same ledger in the English UI,
// opened protected, one cell edited, and that one cell highlighted. It is a
// GIF, not a WebP, because GitHub can pause an animated GIF and holds it
// still for a reader who asks for reduced motion.
//
//   npm run build                        # dist/ must already exist
//   npm run capture:landing-screenshots
//   npm run capture:readme-demo          # the README's moving image only
//
// Requires `sharp` (devDependency) to encode/resize into .webp and .gif —
// Playwright's own page.screenshot() only writes PNG/JPEG.

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';
import Encoding from 'encoding-japanese';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const indexHtml = join(root, 'dist', 'index.html');
const assetsDir = join(root, 'site', 'assets');
const readmeDemo = join(root, 'docs', 'readme', 'refrain-sheet-demo.gif');
const appLocale = (locale) =>
  JSON.parse(readFileSync(join(root, 'src', 'locales', `${locale}.json`), 'utf8'));

if (!existsSync(indexHtml)) {
  console.error(
    `capture-landing-screenshots: FAIL: ${indexHtml} does not exist — run \`npm run build\` first`,
  );
  process.exit(1);
}

/** Encode a JS string as Shift_JIS bytes, for a realistic Shift_JIS sample CSV. */
function toShiftJis(text) {
  const unicode = Encoding.stringToCode(text);
  return new Uint8Array(Encoding.convert(unicode, { to: 'SJIS', from: 'UNICODE' }));
}

// A realistic-looking sales ledger, long enough to fill the grid area at the
// capture viewport height without an awkward band of empty rows below it.
const SALES_LEDGER_ROWS = [
  ['B-2001', '抹茶 ラテベース', 20, 3200, ''],
  ['B-2002', '抹茶 セレモニアル', 12, 4800, ''],
  ['B-2003', 'ほうじ茶 パウダー', 30, 2100, ''],
  ['B-2004', '玄米茶 ティーバッグ', 45, 1800, ''],
  ['B-2005', '煎茶 一番摘み', 18, 5200, ''],
  ['B-2006', '和三盆 詰め合わせ', 8, 3600, ''],
  ['B-2007', '抹茶 お菓子セット', 15, 2900, ''],
  ['B-2008', 'ほうじ茶 ラテベース', 22, 3400, ''],
  ['B-2009', '玄米茶 大容量', 10, 4100, ''],
  ['B-2010', '煎茶 ティーバッグ', 36, 1600, ''],
  ['B-2011', '抹茶 石臼挽き', 6, 6800, ''],
  ['B-2012', 'ほうじ茶 焙煎茶葉', 14, 2400, ''],
  ['B-2013', '玄米茶 ギフト箱', 9, 3900, ''],
  ['B-2014', '煎茶 深蒸し', 28, 2200, ''],
  ['B-2015', '抹茶 スイーツ用', 17, 3100, ''],
];
const ledgerCsv = (header, rows) => header + '\r\n' + rows.map((row) => row.join(',')).join('\r\n') + '\r\n';
const SALES_LEDGER_CSV = ledgerCsv('商品コード,商品名,数量,単価,備考', SALES_LEDGER_ROWS);

// A phone shows fewer columns but more rows: ten more rows fill its screen
// down to the status bar.
const PHONE_LEDGER_MORE_ROWS = [
  ['B-2016', 'ほうじ茶 ティーバッグ', 40, 1500, ''],
  ['B-2017', '煎茶 ギフト箱', 7, 4500, ''],
  ['B-2018', '抹茶 ラテ缶', 24, 2600, ''],
  ['B-2019', '玄米茶 抹茶入り', 19, 2000, ''],
  ['B-2020', '和三盆 干菓子', 11, 3300, ''],
  ['B-2021', 'ほうじ茶 大容量', 13, 3800, ''],
  ['B-2022', '煎茶 新茶', 16, 5600, ''],
  ['B-2023', '抹茶 薄茶用', 21, 3500, ''],
  ['B-2024', '玄米茶 小袋', 8, 2700, ''],
  ['B-2025', 'ほうじ茶 クッキー', 26, 1900, ''],
];
// The English page's phone shots: the same ledger in English, as the
// landing page's English demo names its products.
const PHONE_LEDGER_EN_NAMES = [
  'Matcha latte base',
  'Ceremonial matcha',
  'Hojicha powder',
  'Genmaicha tea bags',
  'First-flush sencha',
  'Wasanbon assortment',
  'Matcha sweets set',
  'Hojicha latte base',
  'Large genmaicha',
  'Sencha tea bags',
  'Stone-ground matcha',
  'Roasted hojicha',
  'Genmaicha gift box',
  'Deep-steamed sencha',
  'Matcha for baking',
  'Hojicha tea bags',
  'Sencha gift box',
  'Canned matcha latte',
  'Genmaicha with matcha',
  'Wasanbon higashi',
  'Large hojicha',
  'New-crop sencha',
  'Usucha matcha',
  'Genmaicha sachets',
  'Hojicha cookies',
];
const PHONE_LEDGER_ROWS = [...SALES_LEDGER_ROWS, ...PHONE_LEDGER_MORE_ROWS];
const PHONE_LEDGER = {
  ja: {
    name: 'uriage.csv',
    bytes: toShiftJis(ledgerCsv('商品コード,商品名,数量,単価,備考', PHONE_LEDGER_ROWS)),
  },
  en: {
    name: 'sales.csv',
    bytes: Buffer.from(
      ledgerCsv(
        'Code,Product,Qty,Unit price,Note',
        PHONE_LEDGER_ROWS.map(([code, , qty, price, note], i) => [
          code,
          PHONE_LEDGER_EN_NAMES[i],
          qty,
          price,
          note,
        ]),
      ),
      'utf8',
    ),
  },
};

/** The responsive widths each shot's srcset expects (site/partials/csv.html, xlsx.html, mobile.html). */
const DESKTOP_WIDTHS = [400, 800];
const PHONE_WIDTHS = [400];

async function writeWebp(basename, buffer, widths) {
  const master = sharp(buffer);
  const meta = await master.metadata();
  await master
    .clone()
    .webp({ quality: 82 })
    .toFile(join(assetsDir, `refrain-sheet-${basename}.webp`));
  for (const width of widths) {
    await sharp(buffer)
      .resize({ width })
      .webp({ quality: 82 })
      .toFile(join(assetsDir, `refrain-sheet-${basename}-${width}w.webp`));
  }
  console.warn(
    `capture-landing-screenshots: wrote refrain-sheet-${basename}.webp (${meta.width}x${meta.height})`,
  );
  return meta;
}

// deviceScaleFactor 2 captures at retina pixel density, matching the
// resolution of the screenshots this replaces (their masters were already
// roughly 2x their CSS-pixel content) and giving the resized srcset
// variants real detail to downscale from instead of upscaling. The desktop
// width is kept just wide enough for the 5-column sales ledger fixture so the
// grid fills the frame instead of leaving a wide empty margin to its right.
// The phone is the "phone" size of the screen catalog
// (scripts/ui-check/catalog-matrix.mjs): touch, and below the 700 px phone layout.
const DESKTOP = { viewport: { width: 900, height: 760 }, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

async function newPage(browser, { locale, theme, device }) {
  const context = await browser.newContext(device);
  const page = await context.newPage();
  // Force the <input type="file"> fallback (see src/app/file-access.ts): the
  // File System Access API's showOpenFilePicker() has no headless UI to
  // automate, but Playwright can drive a real file input via 'filechooser'.
  // This callback is serialized and runs inside the browser page, not in
  // Node, so `window`/`localStorage` are genuinely defined there.
  /* eslint-disable no-undef */
  await page.addInitScript(
    ({ locale, theme }) => {
      Object.defineProperty(window, 'showOpenFilePicker', { value: undefined, configurable: true });
      localStorage.setItem('refrain-csv-html.locale', locale);
      localStorage.setItem('refrain-csv-html.theme', theme);
    },
    { locale, theme },
  );
  /* eslint-enable no-undef */
  await page.goto(pathToFileURL(indexHtml).href);
  await page.waitForSelector('.menu-bar', { state: 'attached' });
  await page.waitForSelector('#launch', { state: 'detached' });
  return page;
}

/** Opens a well-formed CSV through the welcome screen's Open button and waits for its grid. */
async function openCleanFile(page, name, bytes) {
  const buffer = Buffer.from(bytes);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('button.welcome-open.primary').click(),
  ]);
  // Playwright's setFiles() only accepts real paths or {name, mimeType,
  // buffer}, which is exactly what an in-memory generated fixture needs.
  await chooser.setFiles({ name, mimeType: 'text/csv', buffer });
  await page.waitForSelector('[data-row][data-col]');
}

// Column 4 ("備考"/remarks) of the B-2002 row (row index 2 — row 0 is the
// header) — empty in the fixture, so editing it demonstrates the landing
// page's "only the cells you edit change" claim: only this cell turns
// colored.
const REMARK_CELL = '[data-row="2"][data-col="4"]';
const REMARK = ['残り12点', '・要発注'];

/** Runs a menu command by the name it has in `locale`, through Search Actions (Alt+/). */
async function runAction(page, locale, labelKey) {
  await page.keyboard.press('Alt+/');
  await page.keyboard.type(appLocale(locale)[labelKey].replace('…', ''));
  await page.keyboard.press('Enter');
}

/** Closes the notices of what was just done, the last first: the others keep their places. */
async function closeNotices(page) {
  for (const close of (await page.locator('.toast-close').all()).reverse()) await close.click();
}

/** Widens the selected cell's column to its text. */
async function autoFitColumn(page, locale) {
  // Column widths are view state: the file and its edit count do not change.
  await runAction(page, locale, 'menu.sheet.autoFitCols');
  await page.waitForTimeout(300);
}

async function editRemarkCell(page) {
  // An existing file opens protected (design system D-55): start editing
  // with the button beside the toolbar, as the landing page's demo says.
  await page.locator('.start-editing').click();

  await page.locator(REMARK_CELL).dblclick();
  await page.keyboard.type(REMARK.join(''));
  await page.keyboard.press('Enter');
  await page.waitForSelector('.vcell.edited');

  // Widen the remarks column so the edited cell shows what was typed.
  await autoFitColumn(page, 'ja');
}

/**
 * The phone shots: one edited cell with the bottom action bar under the
 * table, then All Actions opened from that bar. Each step is a tap, as on a
 * phone.
 */
async function capturePhone(browser, locale) {
  const page = await newPage(browser, { locale, theme: 'light', device: PHONE });
  const ledger = PHONE_LEDGER[locale];
  await openCleanFile(page, ledger.name, ledger.bytes);
  await page.locator('.start-editing').tap();
  // The quantity of the B-2002 row: a column a phone shows, so the one
  // coloured cell is on screen.
  await page.locator('[data-row="2"][data-col="2"]').tap();
  // Type starts typing at the end of the cell's text: select it to replace it.
  await page.locator('.action-bar [data-action="type"]').tap();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('15');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.vcell.edited');
  await page.waitForTimeout(300);
  await writeWebp(`phone-csv-editor-${locale}`, await page.screenshot(), PHONE_WIDTHS);

  await page.locator('.action-bar [data-action="all"]').tap();
  await page.waitForSelector('.all-actions-search-input');
  await page.waitForTimeout(300);
  await writeWebp(`phone-all-actions-${locale}`, await page.screenshot(), PHONE_WIDTHS);
  await page.context().close();
}

// A member list as another system exported it: member numbers that lost
// their leading zeros, and readings typed in half-width katakana. Two Clean
// Up Values tools fix both columns, and the edited-cells list shows every
// changed cell before and after.
const MEMBER_LIST_ROWS = [
  ['104522', '山田 太郎', 'ﾔﾏﾀﾞ ﾀﾛｳ', '150-0001', 'ゴールド'],
  ['812', '佐藤 花子', 'サトウ ハナコ', '530-0012', 'シルバー'],
  ['230017', '鈴木 一郎', 'ｽｽﾞｷ ｲﾁﾛｳ', '460-0008', 'シルバー'],
  ['4401', '高橋 美咲', 'タカハシ ミサキ', '810-0001', 'ゴールド'],
  ['57', '田中 健', 'ﾀﾅｶ ｹﾝ', '060-0005', 'ブロンズ'],
  ['310264', '伊藤 さくら', 'イトウ サクラ', '980-0021', 'シルバー'],
  ['2290', '渡辺 翔', 'ﾜﾀﾅﾍﾞ ｼｮｳ', '730-0011', 'ブロンズ'],
  ['150003', '中村 優子', 'ナカムラ ユウコ', '900-0015', 'ゴールド'],
  ['88016', '小林 大輔', 'ｺﾊﾞﾔｼ ﾀﾞｲｽｹ', '220-0011', 'シルバー'],
];
const MEMBER_LIST_CSV = ledgerCsv('会員番号,氏名,フリガナ,郵便番号,ランク', MEMBER_LIST_ROWS);

/** Runs one Clean Up Values tool on the column of `cell`, by name through Search Actions, with its defaults. */
async function cleanUpColumn(page, cell, labelKey) {
  await page.locator(cell).click();
  await runAction(page, 'ja', labelKey);
  // The dialog counts the cells it will change before its button can be pressed.
  const apply = page.locator('dialog[open] button.primary');
  await apply.filter({ hasText: /\d/ }).waitFor();
  await apply.click();
  await page.waitForSelector('dialog[open]', { state: 'detached' });
}

/**
 * The clean-up block's shot: two Clean Up Values tools on a Shift_JIS member
 * list, then the edited-cells list opened from the status bar's details,
 * as a user would before saving.
 */
async function captureChangesList(browser) {
  const page = await newPage(browser, { locale: 'ja', theme: 'light', device: DESKTOP });
  await openCleanFile(page, 'kaiin.csv', toShiftJis(MEMBER_LIST_CSV));
  await page.locator('.start-editing').click();
  await cleanUpColumn(page, '[data-row="1"][data-col="0"]', 'menu.data.zeroPad');
  await cleanUpColumn(page, '[data-row="1"][data-col="2"]', 'menu.data.convertWidth');
  // The "Changed N cells" notices would show through the dialog's backdrop.
  await closeNotices(page);
  await page.locator('.status-more:visible').click();
  await page
    .locator('.status-details-popover tr', { hasText: appLocale('ja')['csvChanges.title'] })
    .locator('.status-table-action')
    .click();
  await page.waitForSelector('dialog[open] .csv-changes-list');
  await page.waitForTimeout(300);
  await writeWebp('csv-changes-list', await page.screenshot(), DESKTOP_WIDTHS);
  await page.context().close();
}

/** The sales sample every visitor can open from the home screen, exported as an .xlsx file. */
async function salesSampleXlsx(browser, locale) {
  const page = await newPage(browser, { locale, theme: 'light', device: DESKTOP });
  await page.locator('button.welcome-sample', { hasText: appLocale(locale)['welcome.sampleSales'] }).click();
  await page.waitForSelector('[data-row][data-col]');
  // Without the browser's save dialog, which a script cannot answer, the file is downloaded.
  await page.evaluate(() => {
    globalThis.showSaveFilePicker = undefined;
  });
  await runAction(page, locale, 'menu.sheet.exportXlsx');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('dialog[open] .dialog-buttons button.primary').click(),
  ]);
  const bytes = readFileSync(await download.path());
  await page.context().close();
  return { name: `${appLocale(locale)['sample.sales.name']}.xlsx`, bytes };
}

/**
 * The XLSX chapter's shot: the sales sample as an .xlsx file, after data bars
 * on its sales and a chart under them, each set in its own panel as a user would.
 */
async function captureXlsx(browser, locale) {
  const { name, bytes } = await salesSampleXlsx(browser, locale);
  const page = await newPage(browser, { locale, theme: 'light', device: DESKTOP });
  const text = appLocale(locale);
  await openCleanFile(page, name, bytes);
  await page.locator('.start-editing').click();
  const cell = (row, col) => page.locator(`[data-row="${row}"][data-col="${col}"]`);

  // The sample has its sales in E2:E7, and the names they belong to in column A.
  await cell(1, 4).click();
  await cell(6, 4).click({ modifiers: ['Shift'] });
  await runAction(page, locale, 'menu.format.conditionalFormatting');
  await page.locator('#cf-kind').selectOption('dataBar');
  await page.getByRole('button', { name: text['dialog.conditionalFormat.apply'], exact: true }).click();

  await cell(0, 0).click();
  await runAction(page, locale, 'menu.insert.chart');
  const field = (key) => page.locator(`[data-focus-key="${key}"]`);
  for (const [key, value] of [
    ['chart:range', 'A1:A7,E1:E7'],
    ['chart:title', await cell(0, 4).innerText()],
    ['x', '24'],
    ['y', '264'],
    ['width', '800'],
    ['height', '280'],
  ]) {
    // The panel draws itself again after each setting it takes.
    await page.waitForTimeout(300);
    await field(key).fill(value);
    await field(key).press('Tab');
  }
  await field('chart:legend').selectOption('none');
  while (await page.locator('.side-panel-close-btn:visible').count())
    await page.locator('.side-panel-close-btn:visible').first().click();
  await closeNotices(page);
  await cell(1, 4).click();
  await page.waitForTimeout(300);
  await writeWebp(`xlsx-editor-${locale}`, await page.screenshot(), DESKTOP_WIDTHS);
  await page.context().close();
}

// A small script around the same kind of ledger: its colours, indentation and
// line numbers all show, and one name stands in three places, so several
// cursors have work to do. The window is narrower than the tables' ones, so
// the code reads at the size the page shows it.
const TEXT = { viewport: { width: 760, height: 640 }, deviceScaleFactor: 2 };
const SCRIPT_TEXT = {
  ja: { load: '受注CSVを読み込む', low: '在庫が基準以下の行だけを返す', report: '在庫が{LEVEL}点以下の商品' },
  en: {
    load: 'Read the order CSV',
    low: 'Return the rows at or below the level',
    report: 'Stock at or below {LEVEL}',
  },
};
const scriptText = ({ load, low, report }) =>
  [
    'import csv',
    'from pathlib import Path',
    '',
    'SOURCE = Path("orders.csv")',
    'ENCODING = "cp932"',
    'LEVEL = 12',
    '',
    '',
    'def load_orders(path):',
    `    """${load}"""`,
    '    with path.open(encoding=ENCODING, newline="") as file:',
    '        return list(csv.DictReader(file))',
    '',
    '',
    'def low_stock(orders):',
    `    """${low}"""`,
    '    return [',
    '        row for row in orders',
    '        if int(row["qty"]) <= LEVEL',
    '    ]',
    '',
    '',
    'if __name__ == "__main__":',
    `    print(f"${report}")`,
    '    for row in low_stock(load_orders(SOURCE)):',
    '        print(row["code"], row["name"], row["qty"])',
    '',
  ].join('\n');

/**
 * The text chapter's shot: a Python file, one name selected in all three
 * places it stands, ready to be typed over once.
 */
async function captureText(browser, locale) {
  const page = await newPage(browser, { locale, theme: 'light', device: TEXT });
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('button.welcome-open.primary').click(),
  ]);
  await chooser.setFiles({
    name: 'low_stock.py',
    mimeType: 'text/x-python',
    buffer: Buffer.from(scriptText(SCRIPT_TEXT[locale]), 'utf8'),
  });
  await page.locator('.start-editing').click();
  // Inside the text: the editor is a layer over it, not a field of its own.
  await page.mouse.click(300, 300);
  // To the start of line 6, then its first word.
  await page.keyboard.press('Control+Home');
  for (let line = 1; line < 6; line++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Control+Shift+ArrowRight');
  await page.waitForTimeout(200);
  await page.keyboard.press('Control+Shift+L');
  await page.waitForTimeout(300);
  await writeWebp(`text-editor-${locale}`, await page.screenshot(), DESKTOP_WIDTHS);
  await page.context().close();
}

// The README's moving image: GitHub shows README images at most about 880
// CSS pixels wide, so this desktop window is narrower than the landing
// page's, and captured at 2x so the text stays sharp on a high-density screen.
const README = { viewport: { width: 760, height: 460 }, deviceScaleFactor: 2 };

/**
 * The README's moving image, one frame per step of the landing page's CSV
 * demo (site/i18n.js demo.csv.step1–3): the Shift_JIS ledger opens
 * protected, Start Editing, one cell typed and committed, and only that cell
 * highlighted. Each frame is a real screenshot; `ms` is how long it stays.
 */
async function captureReadmeDemo(browser) {
  const page = await newPage(browser, { locale: 'en', theme: 'light', device: README });
  await openCleanFile(page, 'sales.csv', toShiftJis(SALES_LEDGER_CSV));
  const frames = [];
  const frame = async (ms) => frames.push({ png: await page.screenshot(), ms });

  await frame(1800);
  const start = page.locator('.start-editing');
  await start.hover();
  await frame(600);
  await start.click();
  const cell = page.locator(REMARK_CELL);
  await cell.click();
  await frame(800);
  await cell.dblclick();
  await page.keyboard.type(REMARK[0]);
  await frame(500);
  await page.keyboard.type(REMARK[1]);
  await frame(900);
  await page.keyboard.press('Enter');
  await page.waitForSelector('.vcell.edited');
  await autoFitColumn(page, 'en');
  await frame(2600);
  await page.context().close();

  mkdirSync(dirname(readmeDemo), { recursive: true });
  await sharp(
    frames.map((f) => f.png),
    { join: { animated: true } },
  )
    // A palette per frame: with one shared palette, the edited cell's colour,
    // which only the last frame has, turns gray.
    .gif({ delay: frames.map((f) => f.ms), loop: 0, effort: 10, reuse: false, interPaletteMaxError: 0 })
    .toFile(readmeDemo);
  const meta = await sharp(readmeDemo, { animated: true }).metadata();
  console.warn(
    `capture-landing-screenshots: wrote docs/readme/refrain-sheet-demo.gif (${meta.width}x${meta.pageHeight}, ${meta.pages} frames)`,
  );
}

async function main() {
  const browser = await chromium.launch();
  try {
    if (process.argv.includes('--readme')) {
      await captureReadmeDemo(browser);
      return;
    }
    mkdirSync(assetsDir, { recursive: true });
    const page = await newPage(browser, { locale: 'ja', theme: 'light', device: DESKTOP });
    await openCleanFile(page, 'sales.csv', toShiftJis(SALES_LEDGER_CSV));
    await editRemarkCell(page);
    await writeWebp('shift-jis-csv-editor', await page.screenshot(), DESKTOP_WIDTHS);
    await page.context().close();
    for (const locale of ['ja', 'en']) await capturePhone(browser, locale);
    for (const locale of ['ja', 'en']) await captureXlsx(browser, locale);
    await captureChangesList(browser);
    for (const locale of ['ja', 'en']) await captureText(browser, locale);
  } finally {
    await browser.close();
  }
  console.warn(
    'capture-landing-screenshots: done — review the new files under site/assets/ before committing',
  );
}

await main();
