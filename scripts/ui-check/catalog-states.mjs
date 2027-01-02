// SPDX-License-Identifier: MIT
// The screen catalog's states: every screen, menu, dialog and panel that
// `npm run ui:catalog` captures, and how to reach each one from a fresh page.
//
// A state names the document it starts from (`doc`, opened by ./catalog.mjs)
// and an `act` that takes it the rest of the way through the app driver:
//
//   app.command(id)            run a command from the menus, wherever they put it
//   app.openMenu(key)          open a menu by its label key (menu.file, …); on a phone, All Actions at that menu
//   app.openSubmenu(key, …)    open a menu, then the submenus with those label keys
//   app.openAllActions()       the phone: open All Actions from the bottom action bar
//   app.select(r0, c0, r1, c1) select cells (rows and columns count from 0)
//   app.cell(r, c)             the locator of a cell
//   app.sourceText(doc)        the locator of a Markdown, JSON, YAML or text sheet's text
//   app.rightClick(target)     open a context menu on a selector or locator
//   app.click(target)          click a selector or locator
//   app.press(keys), app.type(text), app.paste(text)
//   app.toolbar(id)            click a toolbar button by its command id
//   app.page, app.size         the Playwright page and the size name
//
// `typing: true` marks a state in the middle of typing, where the on-screen
// keyboard of a phone is meant to be up (see `keyboard-up` in ./catalog.mjs).
//
// Commands are found by id (`data-command`), and menus by their label keys, so
// the states keep working when the menus are reorganized. Only made-up data is
// used. Keep ids kebab-case and stable: a before/after comparison pairs images
// by id.

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global DataTransfer, DOMException, DragEvent, File, URL */

import { zip } from '../lib/zip.mjs';

/** @typedef {import('./catalog-matrix.mjs').CatalogState} CatalogState */

/** The groups, in the order the gallery shows them. */
export const GROUPS = ['documents', 'menus', 'submenus', 'context-menus', 'toolbar', 'dialogs'];

/** The documents a state can start from; ./catalog.mjs opens them. */
export const DOCS = ['home', 'csv', 'rsf', 'markdown', 'json', 'yaml', 'text'];

/** The sample CSV: 30 rows of made-up sales records, with quoting and an empty cell. */
export const SAMPLE_CSV = [
  'date,region,product,units,unit_price,amount,note',
  ...Array.from({ length: 30 }, (_, i) => {
    const units = 5 + ((i * 7) % 23);
    const price = [120, 80, 198, 60, 230, 480][i % 6];
    const note = i % 5 === 0 ? '"returned, partly"' : i % 3 === 0 ? 'カタログ経由' : '';
    return [
      `2026-11-${String(1 + (i % 28)).padStart(2, '0')}`,
      ['East', 'West', 'North', 'South'][i % 4],
      ['りんご', 'みかん', 'キャベツ', 'にんじん', '牛乳', 'チーズ'][i % 6],
      units,
      price,
      units * price,
      note,
    ].join(',');
  }),
].join('\r\n');

/** The spreadsheet's rows: a small price list with formulas and a total. */
export const SAMPLE_ROWS = [
  ['Item', 'Category', 'Price', 'Qty', 'Subtotal', 'Arrived'],
  ['りんご', 'Fruit', '120', '30', '=C2*D2', '2026-11-01'],
  ['みかん', 'Fruit', '80', '45', '=C3*D3', '2026-11-03'],
  ['キャベツ', 'Vegetable', '198', '12', '=C4*D4', '2026-11-04'],
  ['にんじん', 'Vegetable', '60', '50', '=C5*D5', '2026-11-05'],
  ['牛乳', 'Dairy', '230', '20', '=C6*D6', '2026-11-06'],
  ['チーズ', 'Dairy', '480', '8', '=C7*D7', '2026-11-07'],
  ['Total', '', '', '', '=SUM(E2:E7)', ''],
];

/** What the new Markdown, JSON, YAML and text documents are filled with. */
export const SAMPLE_TEXT = {
  markdown: [
    '# Weekly report',
    '',
    '## Done',
    '',
    '- [x] Price list updated',
    '- [ ] Ask about the delivery date',
    '',
    '| Item | Qty |',
    '| --- | ---: |',
    '| りんご | 30 |',
    '| みかん | 45 |',
    '',
    'See the **notes** in the shared folder.',
    '',
  ].join('\n'),
  json: `${JSON.stringify(
    {
      store: 'East',
      open: true,
      items: [
        { name: 'りんご', qty: 30 },
        { name: 'みかん', qty: 45 },
      ],
    },
    null,
    2,
  )}\n`,
  yaml: [
    'store: East',
    'open: true',
    'items:',
    '  - name: りんご',
    '    qty: 30',
    '  - name: みかん',
    '    qty: 45',
    '',
  ].join('\n'),
  text: [
    'Delivery notes',
    '',
    'Monday: East store, 30 boxes.',
    'Tuesday: West store, call before arriving.',
    '',
  ].join('\n'),
};

/** Opens a menu bar submenu path, e.g. submenu('menu.view', 'menu.view.theme'). */
const submenu =
  (...keys) =>
  (app) =>
    app.openSubmenu(...keys);

/** Runs one command from the menus. */
const command = (id) => (app) => app.command(id);

/** Inserts a chart, with its settings open: a phone held upright opens them from the bar under it. */
async function insertChart(app) {
  await app.command('insert.chart');
  if (!(await app.page.locator('[data-focus-key="chart:type"]').isVisible())) {
    await app.click(app.page.locator('.sheet-object-bar').getByRole('button'), 'Settings');
  }
}

/** Adds a sheet of cells, accepting the suggested name. */
async function addSheet(app) {
  await app.command('worksheet.add');
  await app.press('Enter');
}

/** Exports the spreadsheet as an XLSX file, opens that file, and lets it be edited. */
async function openXlsxFile(app) {
  await app.page.evaluate(() => {
    // Without the browser's save dialog the file is downloaded, and passes by here.
    globalThis.showSaveFilePicker = undefined;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      globalThis.madeFile = blob;
      return create(blob);
    };
  });
  await app.command('sheet.exportXlsx');
  await app.click('dialog[open] .dialog-buttons button.primary');
  await app.page.waitForFunction(() => globalThis.madeFile);
  await editDropped(app, 'price-list.xlsx');
}

/** Changes the sample CSV and saves it, which downloads it, as it was opened with no place to be saved to. */
async function downloadCsv(app) {
  await app.command('file.toggleProtect');
  await app.select(2, 3, 2, 3);
  await app.paste('99');
  await app.press('Control+s');
  await app.page.locator('.tab-bar .unconfirmed-mark').waitFor();
}

/** Opens the file made in the page (`madeFile`) under this name, and lets it be edited. */
async function editDropped(app, fileName) {
  await app.page.evaluate((name) => {
    const data = new DataTransfer();
    data.items.add(new File([globalThis.madeFile], name));
    globalThis.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, fileName);
  await app.page.locator('.tab-bar', { hasText: fileName }).waitFor();
  await app.command('file.toggleProtect');
  await app.select(1, 0, 1, 0);
}

/** The sample CSV a month later: a changed amount and note, a row less and two rows more. */
export const LATER_CSV = [
  ...SAMPLE_CSV.replace(
    '2026-11-04,South,にんじん,26,60,1560,',
    '2026-11-04,South,にんじん,40,60,2400,urgent',
  )
    .split('\r\n')
    .filter((line) => !line.startsWith('2026-11-09')),
  '2026-11-29,East,いちご,12,300,3600,',
  '2026-11-30,West,ぶどう,8,450,3600,new',
].join('\r\n');

/** Has the app get `files`, pairs of a name and the text in it, whenever it asks for files. */
async function answerPicker(app, files) {
  await app.page.evaluate((given) => {
    globalThis.showOpenFilePicker = async () =>
      given.map(([name, text]) => ({ kind: 'file', name, getFile: async () => new File([text], name) }));
  }, files);
}

/** Runs the command `id`, which asks for files, and gives it `files`. */
async function commandWithFiles(app, id, files) {
  await answerPicker(app, files);
  await app.command(id);
}

/** Presses a job on the home, by its name in either language, and gives it `files`. */
async function jobWithFiles(app, name, files) {
  await answerPicker(app, files);
  await app.click(app.page.locator('.welcome-open-group').getByRole('button', { name }), 'the job');
}

/** Starts editing the sample CSV, which was opened protected, and chooses its column `col`. */
async function editCsvColumn(app, col) {
  await app.command('file.toggleProtect');
  await app.select(1, col);
}

/** Who sells what is in the sample CSV: one product is there twice, and some are not. */
const SUPPLIERS_CSV = [
  'product,supplier,code',
  'りんご,青森青果,0012',
  'みかん,"愛媛, 本店",0034',
  'みかん,和歌山農園,0035',
  '牛乳,North Dairy,0101',
].join('\r\n');

/** A CSV file with a row that has a value less than the others. */
const SHORT_ROW_CSV = ['id,name,area', '1,Sato,East', '2,Suzuki', '3,Tanaka,North'].join('\r\n');

/** Drags the sample CSV and a later one over the window; `drop` lets go on the place to compare them. */
async function compareFiles(app, drop = true) {
  await app.page.evaluate(
    ({ files, types }) => {
      const data = new DataTransfer();
      for (const [name, text] of files) data.items.add(new File([text], name));
      for (const type of types) {
        const at = { clientX: globalThis.innerWidth * 0.3, clientY: globalThis.innerHeight * 0.4 };
        globalThis.dispatchEvent(
          new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, ...at }),
        );
      }
    },
    {
      files: [
        ['sales-2026-11.csv', SAMPLE_CSV],
        ['sales-2026-12.csv', LATER_CSV],
      ],
      types: drop ? ['dragenter', 'dragover', 'drop'] : ['dragenter', 'dragover'],
    },
  );
  if (drop) {
    await app.page.locator('.compare-table, .compare-cards').waitFor();
    await app.press('Alt+ArrowDown');
  }
}

/** A CSV file with something for each part of the check before sending, as no careful file has. */
export const UNCAREFUL_CSV = [
  'code,name,area,phone,note',
  '0012,佐藤,East,09012345678,',
  '0034,鈴木,West,0312345678,1-2',
  '0034,鈴木,West,0312345678,1-2',
  '0101,髙橋,North,0451234567,\u3000',
  '0102,田中,South,0661234567,=A1',
  '0103,中村①,East,0921234567,123456789012345',
].join('\r\n');

/** Opens a ZIP file with a folder of CSV files and a file this app does not open. */
async function openZip(app) {
  const bytes = zip({
    'orders/2026-10.csv': SAMPLE_CSV,
    'orders/2026-11.csv': LATER_CSV,
    'suppliers.csv': SUPPLIERS_CSV,
    'photo.heic': 'not a table',
  });
  await app.page.evaluate(
    (data) => {
      const files = new DataTransfer();
      files.items.add(new File([new Uint8Array(data)], 'orders-2026.zip'));
      globalThis.dispatchEvent(
        new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }),
      );
    },
    [...bytes],
  );
  await app.page.locator('dialog[open]', { hasText: 'orders-2026.zip' }).waitFor();
}

/** Opens an XLSX file with an array formula, which the app itself does not write. */
async function openArrayFile(app) {
  const rels = (type, target) =>
    `<Relationships><Relationship Id="r1" Type="x/${type}" Target="${target}"/></Relationships>`;
  const cell = (at, value, formula = '') => `<c r="${at}">${formula}<v>${value}</v></c>`;
  const bytes = zip({
    '_rels/.rels': rels('officeDocument', 'xl/workbook.xml'),
    'xl/workbook.xml': '<workbook><sheets><sheet name="Totals" sheetId="1" r:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': rels('worksheet', 'worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml':
      `<worksheet><sheetData><row r="1">${cell('A1', 5)}${cell('B1', 2, '<f t="array" ref="B1:B3">SORT(A1:A3)</f>')}</row>` +
      `<row r="2">${cell('A2', 2)}${cell('B2', 3)}</row><row r="3">${cell('A3', 3)}${cell('B3', 5)}</row></sheetData></worksheet>`,
  });
  await app.page.evaluate(
    (data) => {
      globalThis.madeFile = new Uint8Array(data);
    },
    [...bytes],
  );
  await editDropped(app, 'totals.xlsx');
}

/** Save the document, then save a change to a disk that has become full, which asks what to do next. */
async function saveToFullDisk(app) {
  // In place of the browser's Save dialog, which a script cannot answer: a file that takes one save only.
  await app.page.evaluate(() => {
    const name = 'price-list.rsf';
    let saved = null;
    const handle = {
      kind: 'file',
      name,
      isSameEntry: async () => false,
      getFile: async () => new File(saved ? [saved] : [], name, { lastModified: 0 }),
      createWritable: async () => {
        if (saved) throw new DOMException('The disk is full.', 'QuotaExceededError');
        return {
          write: async (bytes) => {
            saved = bytes;
          },
          close: async () => {},
        };
      },
    };
    globalThis.showSaveFilePicker = async () => handle;
  });
  await app.press('Control+s');
  await app.click('dialog[open] .dialog-buttons button.primary');
  await app.page.locator('.tab-bar', { hasText: 'price-list.rsf' }).waitFor();
  await app.select(1, 2, 1, 2);
  await app.paste('130');
  await app.press('Control+s');
  await app.page.locator('dialog[open]', { hasText: 'price-list.rsf' }).waitFor();
}

/** Two folders of sheets: one of two sheets, closed, and an open one with the sheet shown. */
async function sheetFolders(app) {
  const newFolder = async () => {
    await app.command('worksheet.newFolder');
    await app.press('Enter');
  };
  await addSheet(app);
  await newFolder();
  await addSheet(app);
  await app.click(app.page.locator('.sheet-tab').first(), 'the first sheet');
  await newFolder();
  await app.click(app.page.locator('.sheet-folder-header').last(), 'the second folder');
  // The last message stays, so the picture has one toast in it.
  const closes = app.page.locator('.toast .toast-close');
  while ((await closes.count()) > 1) await app.click(closes.first(), 'a message’s ×');
}

const menuState = (key, id, title) => ({
  id,
  group: 'menus',
  title,
  doc: 'rsf',
  act: (app) => app.openMenu(key),
});

const dialog = (id, title, commandId, doc = 'rsf') => ({
  id,
  group: 'dialogs',
  title,
  doc,
  act: command(commandId),
});

/** @type {CatalogState[]} */
export const STATES = [
  // Documents and the grid.
  { id: 'home', group: 'documents', title: 'Home screen, nothing open', doc: 'home' },
  {
    id: 'xlsx',
    group: 'documents',
    title: 'An XLSX file, just opened',
    doc: 'rsf',
    act: openXlsxFile,
  },
  ...[
    ['sample-sales', 'sales', 'help.sampleSales'],
    ['sample-regulars', 'regulars (CSV)', 'help.sampleRegulars'],
    ['sample-notes', 'meeting notes (Markdown)', 'help.sampleNotes'],
  ].map(
    /** @returns {CatalogState} */
    ([id, name, commandId]) => ({
      id,
      group: 'documents',
      title: `The sample ${name}, opened from Home`,
      doc: 'home',
      act: command(commandId),
    }),
  ),
  { id: 'csv-open', group: 'documents', title: 'CSV just opened (protected)', doc: 'csv' },
  {
    id: 'csv-unlock-prompt',
    group: 'documents',
    title: 'Typing into a protected CSV: the banner asks to start editing',
    doc: 'csv',
    act: async (app) => {
      await app.select(2, 1);
      await app.type('x');
      await app.press('Enter');
    },
  },
  {
    id: 'csv-downloaded',
    group: 'documents',
    title: 'A CSV that was only downloaded: a ring on its tab',
    doc: 'csv',
    act: downloadCsv,
  },
  {
    id: 'csv-downloaded-closed',
    group: 'documents',
    title: 'Closing a CSV that was only downloaded: a message offers to open it again',
    doc: 'csv',
    act: async (app) => {
      await downloadCsv(app);
      await app.command('file.closeTab');
      await app.page.locator('.toast-action').waitFor();
    },
  },
  {
    id: 'csv-selection',
    group: 'documents',
    title: 'Numbers selected: the status bar sums them',
    doc: 'csv',
    act: (app) => app.select(1, 3, 12, 5),
  },
  {
    id: 'csv-editing',
    group: 'documents',
    title: 'Editing a cell with long text',
    doc: 'csv',
    typing: true,
    act: async (app) => {
      await app.command('file.toggleProtect');
      await app.select(3, 6);
      await app.press('F2');
      await app.type(' — delivered to the back door, call before arriving');
    },
  },
  // The phone's input bar above the on-screen keyboard (design system D-56).
  {
    id: 'phone-input-bar',
    group: 'documents',
    title: 'Typing into a cell with the keyboard up: the input bar',
    doc: 'csv',
    typing: true,
    sizes: ['phone'],
    act: async (app) => {
      await app.command('file.toggleProtect');
      await app.select(3, 6);
      await app.press('F2');
      await app.type(' — delivered to the back door');
      await app.keyboardUp();
    },
  },
  {
    id: 'rsf-sheet',
    group: 'documents',
    title: 'Spreadsheet with formulas',
    doc: 'rsf',
    act: (app) => app.select(7, 4),
  },
  {
    id: 'rsf-type-colors',
    group: 'documents',
    title: 'Cells and column headers coloured by type',
    doc: 'rsf',
    act: async (app) => {
      await app.select(7, 4);
      await app.command('view.typeColors');
      await app.page.waitForSelector('.head-type');
    },
  },
  {
    id: 'rsf-value-type',
    group: 'documents',
    title: 'The type of the selected value',
    doc: 'rsf',
    act: async (app) => {
      await app.select(7, 4);
      await app.page.locator('.cell-hint').click();
      await app.page.waitForSelector('.cell-hint-popover');
    },
  },
  {
    id: 'rsf-frozen-panes',
    group: 'documents',
    title: 'Frozen rows and columns, scrolled both ways',
    doc: 'rsf',
    act: async (app) => {
      await app.select(1, 1);
      await app.command('view.freezeAtSelection');
      await app.page.locator('.grid-container').evaluate((grid) => {
        grid.scrollTo(150, 72);
      });
    },
  },
  {
    id: 'rsf-groups',
    group: 'documents',
    title: 'Groups of rows, one inside another and one folded, and of columns',
    doc: 'rsf',
    act: async (app) => {
      await app.select(1, 0, 4, 0);
      await app.command('sheet.groupRows');
      await app.select(2, 0, 3, 0);
      await app.command('sheet.groupRows');
      await app.select(6, 0, 7, 0);
      await app.command('sheet.groupRows');
      await app.command('sheet.toggleGroup');
      await app.select(0, 1, 0, 2);
      await app.command('sheet.groupCols');
    },
  },
  {
    id: 'rsf-formula-edit',
    group: 'documents',
    title: 'Editing a formula: references are coloured',
    doc: 'rsf',
    typing: true,
    act: async (app) => {
      await app.select(7, 4);
      await app.press('F2');
    },
  },
  {
    id: 'rsf-formula-suggest',
    group: 'documents',
    title: 'Typing a function name: suggestions',
    doc: 'rsf',
    typing: true,
    act: async (app) => {
      await app.select(9, 4);
      await app.type('=SU');
    },
  },
  {
    id: 'rsf-year-choice',
    group: 'documents',
    title: 'Typing a date without a year: the years on offer',
    doc: 'rsf',
    typing: true,
    act: async (app) => {
      await app.select(9, 1);
      await app.type('1/5');
    },
  },
  {
    id: 'rsf-formula-argument',
    group: 'documents',
    title: 'Typing a function argument: the signature with the current one',
    doc: 'rsf',
    typing: true,
    act: async (app) => {
      await app.select(9, 4);
      await app.type('=VLOOKUP(A2, A2:E7, ');
    },
  },
  {
    id: 'rsf-sheet-folders',
    group: 'documents',
    title: 'Sheet folders, one closed and one open',
    doc: 'rsf',
    act: sheetFolders,
  },
  {
    id: 'rsf-sheet-folders-vertical',
    group: 'documents',
    title: 'Sheet folders in the vertical list',
    doc: 'rsf',
    act: async (app) => {
      await sheetFolders(app);
      await app.command('view.sheetTabsVertical');
      // The folder of the sheet in front, closed: its header stands for the sheet.
      await app.click(app.page.locator('.sheet-folder-header').first(), 'the first folder');
    },
  },
  {
    id: 'panels-stacked',
    group: 'dialogs',
    title: 'Three side panels docked together, two folded to their title bars',
    doc: 'rsf',
    act: async (app) => {
      await app.command('sheet.filter');
      await app.command('insert.chart');
      await app.command('view.commentsPanel');
    },
  },
  {
    id: 'rsf-sheet-tabs-vertical',
    group: 'documents',
    title: 'Sheet tabs in a vertical list',
    doc: 'rsf',
    act: command('view.sheetTabsVertical'),
  },
  { id: 'markdown', group: 'documents', title: 'New Markdown document', doc: 'markdown' },
  {
    id: 'markdown-source',
    group: 'documents',
    title: 'Markdown text with its preview',
    doc: 'markdown',
    typing: true,
    act: (app) => app.click('.app-toolbar [data-command="markdown.source"]', 'Markdown Text'),
  },
  {
    id: 'markdown-block-kind',
    group: 'dialogs',
    title: 'Markdown: Paragraph Type… under its button',
    doc: 'markdown',
    act: async (app) => {
      await app.click('.markdown-visual h2', 'a heading');
      await app.click('.app-toolbar [data-command="markdown.blockKind"]', 'Paragraph Type');
    },
  },
  {
    id: 'markdown-link',
    group: 'dialogs',
    title: 'Markdown: Link… under its button',
    doc: 'markdown',
    act: async (app) => {
      await app.click('.markdown-visual h2', 'a heading');
      await app.click('.app-toolbar [data-command="markdown.link"]', 'Link');
    },
  },
  {
    id: 'markdown-line-spacing',
    group: 'dialogs',
    title: 'Markdown: Line Spacing… under its button',
    doc: 'markdown',
    act: (app) => app.click('.app-toolbar [data-command="markdown.lineSpacing"]', 'Line Spacing'),
  },
  {
    id: 'markdown-text-width',
    group: 'dialogs',
    title: 'Markdown: Text Width… under its button',
    doc: 'markdown',
    sizes: ['desktop', 'laptop', 'tablet'],
    act: (app) => app.click('.app-toolbar [data-command="markdown.textWidth"]', 'Text Width'),
  },
  {
    id: 'markdown-table-view',
    group: 'dialogs',
    title: 'Markdown: Table View… under its button, for the table with the caret',
    doc: 'markdown',
    act: async (app) => {
      await app.click('.markdown-visual td', 'a cell');
      await app.click('.app-toolbar [data-command="markdown.tableView"]', 'Table View');
    },
  },
  {
    id: 'markdown-table-window',
    group: 'dialogs',
    title: 'Markdown: a table in a window of its own',
    doc: 'markdown',
    act: async (app) => {
      await app.click('.markdown-visual td', 'a cell');
      await app.click('.markdown-visual-row:focus-within .markdown-block-view', 'Table View');
      await app.click('.markdown-table-view-popover [role="menuitem"]', 'Enlarge');
    },
  },
  {
    id: 'markdown-copy-as',
    group: 'dialogs',
    title: 'Markdown: Copy Table… under the tool of a table',
    doc: 'markdown',
    act: async (app) => {
      await app.click('.markdown-visual td', 'a cell');
      await app.click('.markdown-visual-row:focus-within .markdown-block-copy', 'Copy Table');
    },
  },
  {
    id: 'markdown-find',
    group: 'documents',
    title: 'Markdown: Find marks its matches in the formatted view',
    doc: 'markdown',
    typing: true,
    act: async (app) => {
      await app.command('search.find');
      // A phone does not put the keyboard in the field, so the text goes to it by name.
      await app.page.locator('.find-strip-input').fill('the');
      await app.page.waitForTimeout(300);
    },
  },
  { id: 'json', group: 'documents', title: 'New JSON document', doc: 'json', typing: true },
  {
    id: 'json-syntax-error',
    group: 'documents',
    title: 'JSON: Check Syntax finds an error',
    doc: 'json',
    typing: true,
    act: async (app) => {
      await app.sourceText('json').fill('{\n  "region": "North",\n  "units" 12\n}\n');
      await app.toolbar('source.checkSyntax');
    },
  },
  { id: 'yaml', group: 'documents', title: 'New YAML document', doc: 'yaml', typing: true },
  { id: 'text', group: 'documents', title: 'New text document', doc: 'text', typing: true },
  {
    id: 'file-tabs-many',
    group: 'documents',
    title: 'Five files open: the file tabs',
    doc: 'csv',
    act: async (app) => {
      for (const id of ['file.new', 'file.newMarkdown', 'file.newJson', 'file.newText']) {
        await app.command(id);
      }
    },
  },

  // Comparing two files.
  {
    id: 'comparison-drop',
    group: 'documents',
    title: 'Two files dragged over the window',
    doc: 'home',
    act: (app) => compareFiles(app, false),
  },
  {
    id: 'comparison',
    group: 'documents',
    title: 'Two files compared, at the first change',
    doc: 'home',
    act: (app) => compareFiles(app),
  },
  ...[
    ['one', 'as one table'],
    ['list', 'as a list of the changes'],
    ['flip', 'one over the other'],
  ].map(([layout, how]) => ({
    id: `comparison-${layout}`,
    group: 'documents',
    title: `Two files compared ${how}`,
    doc: 'home',
    sizes: ['desktop', 'laptop', 'tablet'],
    act: async (app) => {
      await compareFiles(app);
      await app.click(`.compare-bar label:has(input[value="${layout}"])`);
    },
  })),
  {
    id: 'comparison-text',
    group: 'documents',
    title: 'Two CSV files compared as text',
    doc: 'home',
    sizes: ['desktop', 'laptop', 'tablet'],
    act: async (app) => {
      await compareFiles(app);
      await app.click('.compare-bar label:has(input[value="text"])');
      await app.page.locator('.compare-text').waitFor();
    },
  },
  {
    id: 'comparison-settings',
    group: 'documents',
    title: 'The settings of a comparison',
    doc: 'home',
    act: async (app) => {
      await compareFiles(app);
      await app.click(app.size === 'phone' ? '#compare-phone-settings' : '#compare-settings');
    },
  },
  {
    id: 'comparison-files',
    group: 'dialogs',
    title: 'Data > Compare Two Files…: choosing the files',
    doc: 'csv',
    act: (app) => app.command('data.compareDiff'),
  },

  // What is done to the columns and the rows of a CSV file without making it a spreadsheet.
  {
    id: 'csv-split-column',
    group: 'dialogs',
    title: 'Data > Clean Up Values > Split Column…, for the dates',
    doc: 'csv',
    act: async (app) => {
      await editCsvColumn(app, 0);
      await app.command('data.splitColumn');
    },
  },
  {
    id: 'csv-add-columns',
    group: 'dialogs',
    title: 'File > Import > Add Columns from Another CSV…, with rows that are not found',
    doc: 'csv',
    act: async (app) => {
      await editCsvColumn(app, 2);
      await commandWithFiles(app, 'data.addColumnsFromFile', [['suppliers.csv', SUPPLIERS_CSV]]);
    },
  },
  {
    id: 'csv-unsound-rows',
    group: 'dialogs',
    title: 'Inserting a column when a row has a value less: the rows are listed',
    doc: 'csv',
    act: async (app) => {
      await commandWithFiles(app, 'file.open', [['members.csv', SHORT_ROW_CSV]]);
      await app.click('dialog[open] .dialog-buttons button.primary');
      await app.page.locator('.tab-bar', { hasText: 'members.csv' }).waitFor();
      await editCsvColumn(app, 1);
      await app.command('sheet.insertColLeft');
    },
  },
  {
    id: 'csv-split-file',
    group: 'dialogs',
    title: 'File > Export > Split CSV File…, by the values of a column',
    doc: 'csv',
    act: async (app) => {
      await app.select(1, 1);
      await app.command('file.splitCsv');
      await app.choose('#split-file-by', 'column');
    },
  },
  {
    id: 'csv-join-files',
    group: 'dialogs',
    title: 'Join CSV Files…, one of which has another heading',
    doc: 'csv',
    act: (app) =>
      commandWithFiles(app, 'file.joinCsv', [
        ['sales-10.csv', SAMPLE_CSV],
        ['sales-11.csv', LATER_CSV],
        ['sales-9.csv', SAMPLE_CSV.replace('unit_price', 'price')],
      ]),
  },
  {
    id: 'csv-value-changes',
    group: 'dialogs',
    title: 'The panel Check Values Other Software Changes…',
    doc: 'csv',
    act: (app) => app.command('data.checkValueChanges'),
  },

  // What the home and the status bar lead to: the checks, the columns and the look of the table.
  {
    id: 'check-csv',
    group: 'dialogs',
    title: 'Check File…, for a CSV file with something to look at',
    doc: 'home',
    act: (app) => jobWithFiles(app, /^(Check File|ファイルを検証)/, [['members.csv', UNCAREFUL_CSV]]),
  },
  {
    id: 'check-csv-clean',
    group: 'dialogs',
    title: 'Check File…, for the sample CSV',
    doc: 'csv',
    act: command('file.check'),
  },
  dialog('check-rsf', 'Check File…, for a spreadsheet', 'file.check'),
  dialog('columns-csv', 'Column List… of the sample CSV', 'data.columns', 'csv'),
  dialog('columns-rsf', 'Column List… of a spreadsheet', 'data.columns'),
  {
    id: 'view-options',
    group: 'dialogs',
    title: 'Table View, from the status bar',
    doc: 'csv',
    // A phone has the same switches in All Actions.
    sizes: ['desktop', 'laptop', 'tablet'],
    act: (app) => app.click('.status-view-options', 'Table View'),
  },
  {
    id: 'zip-files',
    group: 'dialogs',
    title: 'A ZIP file dropped, with more than one file in it',
    doc: 'home',
    act: openZip,
  },

  // The menu bar.
  // The phone's bottom action bar and All Actions (design system D-56).
  {
    id: 'all-actions',
    group: 'menus',
    title: 'All Actions from the phone action bar',
    doc: 'rsf',
    sizes: ['phone'],
    act: (app) => app.openAllActions(),
  },
  {
    id: 'all-actions-format',
    group: 'menus',
    title: 'Format from the phone action bar',
    doc: 'rsf',
    sizes: ['phone'],
    act: (app) => app.click('.action-bar [data-action="format"]', 'format'),
  },
  {
    id: 'all-actions-submenu',
    group: 'menus',
    title: 'A submenu as a page of All Actions (Format > Numbers)',
    doc: 'rsf',
    sizes: ['phone'],
    act: (app) => app.openSubmenu('menu.format', 'menu.format.numbers'),
  },
  {
    id: 'all-actions-search',
    group: 'menus',
    title: 'Searching All Actions',
    doc: 'csv',
    typing: true,
    sizes: ['phone'],
    act: async (app) => {
      await app.openAllActions();
      await app.click('.all-actions-search-input', 'search');
      await app.type('bold');
    },
  },
  menuState('menu.file', 'menu-file', 'File menu'),
  menuState('menu.edit', 'menu-edit', 'Edit menu'),
  menuState('menu.view', 'menu-view', 'View menu'),
  menuState('menu.insert', 'menu-insert', 'Insert menu'),
  menuState('menu.format', 'menu-format', 'Format menu'),
  menuState('menu.data', 'menu-data', 'Data menu'),
  menuState('menu.sheet', 'menu-sheet', 'Sheet menu'),
  menuState('menu.help', 'menu-help', 'Help menu'),
  // The action search after the menu names (Alt+/; on the phone, the search at the top of All Actions).
  {
    id: 'action-search',
    group: 'menus',
    title: 'Action search: matches for "sort"',
    doc: 'rsf',
    typing: true,
    act: async (app) => {
      await app.command('app.findAction');
      await app.type('sort');
    },
  },
  {
    id: 'action-search-disabled',
    group: 'menus',
    title: 'Action search: a greyed match says why',
    doc: 'csv',
    typing: true,
    act: async (app) => {
      await app.command('app.findAction');
      await app.type('bold');
    },
  },
  {
    id: 'action-search-recent',
    group: 'menus',
    title: 'Action search: recently used, with the field empty',
    doc: 'rsf',
    typing: true,
    act: async (app) => {
      await app.command('view.wrap');
      await app.command('edit.selectAll');
      await app.command('app.findAction');
    },
  },

  // Submenus.
  ...[
    ['submenu-file-new', 'File > New', 'menu.file', 'menu.file.newFile'],
    ['submenu-file-import', 'File > Import', 'menu.file', 'menu.file.import'],
    ['submenu-file-export', 'File > Export', 'menu.file', 'menu.file.export'],
    ['submenu-file-document', 'File > This file', 'menu.file', 'menu.file.document'],
    ['submenu-edit-copy-as', 'Edit > Copy as', 'menu.edit', 'menu.edit.copyAs'],
    ['submenu-edit-paste-special', 'Edit > Paste special', 'menu.edit', 'menu.edit.pasteSpecial'],
    ['submenu-edit-fill', 'Edit > Fill and move', 'menu.edit', 'menu.edit.fillAndMove'],
    ['submenu-edit-find-replace', 'Edit > Find and replace', 'menu.edit', 'menu.edit.findReplace'],
    ['submenu-view-zoom', 'View > Zoom', 'menu.view', 'menu.view.zoom'],
    [
      'submenu-view-hidden-lines',
      'View > Hide and group rows and columns',
      'menu.view',
      'menu.view.hiddenLines',
    ],
    ['submenu-view-grid-look', 'View > Grid look', 'menu.view', 'menu.view.gridLook'],
    ['submenu-view-bars', 'View > Bars and panels', 'menu.view', 'menu.view.bars'],
    ['submenu-insert-rows-columns', 'Insert > Rows and columns', 'menu.insert', 'menu.sheet.rowsAndColumns'],
    ['submenu-insert-shape', 'Insert > Shape', 'menu.insert', 'menu.insert.shape'],
    ['submenu-format-colors', 'Format > Colour and borders', 'menu.format', 'menu.format.colorAndBorders'],
    ['submenu-format-numbers', 'Format > Numbers', 'menu.format', 'menu.format.numbers'],
    ['submenu-sheet-new', 'Sheet > New sheet', 'menu.sheet', 'menu.sheet.newSheet'],
    ['submenu-sheet-convert', 'Sheet > Convert to another format', 'menu.sheet', 'menu.sheet.convertTo'],
    ['submenu-sheet-move', 'Sheet > Move sheet', 'menu.sheet', 'menu.sheet.moveSheet'],
    ['submenu-help-samples', 'Help > Open a sample', 'menu.help', 'menu.help.samples'],
  ].map(([id, title, ...keys]) => ({ id, group: 'submenus', title, doc: 'rsf', act: submenu(...keys) })),
  // Submenus for one kind of document, opened on that document.
  ...[
    ['submenu-view-markdown', 'View > Markdown', 'markdown', 'menu.view', 'menu.markdown'],
    ['submenu-format-markdown', 'Format > Markdown', 'markdown', 'menu.format', 'menu.markdown'],
    ['submenu-format-source', 'Format > JSON and YAML', 'json', 'menu.format', 'menu.source'],
  ].map(([id, title, doc, ...keys]) => ({ id, group: 'submenus', title, doc, act: submenu(...keys) })),

  // Context menus.
  {
    id: 'ctx-cell',
    group: 'context-menus',
    title: 'Right-click on a cell',
    doc: 'rsf',
    act: (app) => app.rightClick(app.cell(2, 2)),
  },
  {
    id: 'ctx-column-header',
    group: 'context-menus',
    title: 'Right-click on a column header',
    doc: 'rsf',
    act: (app) => app.rightClick('[data-colhead="2"]'),
  },
  {
    id: 'ctx-row-header',
    group: 'context-menus',
    title: 'Right-click on a row header',
    doc: 'rsf',
    act: (app) => app.rightClick('[data-rowhead="3"]'),
  },
  {
    id: 'ctx-submenu',
    group: 'context-menus',
    title: 'A submenu of a right-click menu (Paste Special): in place on a touch screen',
    doc: 'rsf',
    act: async (app) => {
      await app.rightClick('[data-rowhead="3"]');
      await app.click(app.page.locator('.context-menu .menu-item.has-submenu').last(), 'Paste Special');
    },
  },
  {
    id: 'ctx-groups',
    group: 'context-menus',
    title: 'Groups in the right-click menu of a row header',
    doc: 'rsf',
    act: async (app) => {
      await app.rightClick('[data-rowhead="3"]');
      await app.click(app.page.locator('.context-menu .menu-item.has-submenu').first(), 'Groups');
    },
  },
  {
    id: 'ctx-sheet-tab',
    group: 'context-menus',
    title: 'Right-click on a sheet tab',
    doc: 'rsf',
    act: (app) => app.rightClick('.sheet-tab.active'),
  },
  {
    id: 'ctx-file-tab',
    group: 'context-menus',
    title: 'Right-click on a file tab',
    doc: 'rsf',
    act: (app) => app.rightClick('.tab-bar .tab[aria-selected="true"]'),
  },

  // The toolbar and its popovers.
  {
    id: 'toolbar-text-color',
    group: 'toolbar',
    title: 'Toolbar: text colour',
    doc: 'rsf',
    act: (app) => app.toolbar('format.textColor'),
  },
  {
    id: 'toolbar-fill-color',
    group: 'toolbar',
    title: 'Toolbar: fill colour',
    doc: 'rsf',
    act: (app) => app.toolbar('format.backgroundColor'),
  },
  {
    id: 'toolbar-fill-color-vivid',
    group: 'toolbar',
    title: 'Toolbar: fill colour, the vivid palette',
    doc: 'rsf',
    act: async (app) => {
      await app.toolbar('format.backgroundColor');
      await app.page.locator('.color-popover .segment').nth(1).click();
    },
  },
  {
    id: 'toolbar-borders',
    group: 'toolbar',
    title: 'Toolbar: borders',
    doc: 'rsf',
    act: (app) => app.toolbar('format.borders'),
  },
  {
    id: 'toolbar-customize',
    group: 'toolbar',
    title: 'Toolbar: customize',
    doc: 'rsf',
    act: (app) => app.click('.app-toolbar-customize'),
  },
  {
    id: 'header-filter',
    group: 'toolbar',
    title: 'Header filter popover',
    doc: 'csv',
    act: async (app) => {
      await app.command('sheet.headerFilter');
      await app.click(app.page.locator('.header-filter-button').nth(1));
    },
  },
  {
    id: 'status-details',
    group: 'toolbar',
    title: 'Status bar: the file details',
    doc: 'rsf',
    act: (app) => app.click('.status-more:visible'),
  },
  {
    id: 'status-csv-details',
    group: 'toolbar',
    title: "Status bar: a CSV file's details",
    doc: 'csv',
    act: (app) => app.click('.status-more:visible'),
  },
  {
    id: 'status-last-save',
    group: 'toolbar',
    title: 'Status bar: the details after a save that could not write the file',
    doc: 'rsf',
    act: async (app) => {
      await saveToFullDisk(app);
      await app.press('Escape');
      await app.click('.status-more:visible');
    },
  },
  {
    id: 'status-figures',
    group: 'toolbar',
    title: 'Status bar: every figure for the selection (right-click on the figure)',
    doc: 'csv',
    act: async (app) => {
      await app.select(1, 3, 12, 5);
      await app.rightClick('.status-figure');
    },
  },

  // Dialogs and panels, each opened from its menu command.
  dialog('settings', 'Settings', 'app.settings'),
  {
    id: 'settings-display',
    group: 'dialogs',
    title: 'Settings, Display (this browser, this file, this sheet)',
    doc: 'rsf',
    act: async (app) => {
      await app.command('app.settings');
      await app.click('#settings-tab-display');
    },
  },
  {
    id: 'settings-search',
    group: 'dialogs',
    title: 'Settings, searching every category ("Ctrl")',
    doc: 'csv',
    typing: true,
    act: async (app) => {
      await app.command('app.settings');
      await app.click('#settings-search');
      await app.type('Ctrl');
    },
  },
  dialog('customize-status-bar', 'Customize status bar', 'view.customizeStatusBar'),
  dialog('save-options', 'Save options', 'file.saveOptions', 'csv'),
  dialog('print', 'Print, with the preview of its pages', 'file.print'),
  {
    id: 'print-csv',
    group: 'dialogs',
    title: 'Print a CSV file of several pages (preview at 200%)',
    doc: 'csv',
    typing: true,
    act: async (app) => {
      await app.command('file.print');
      // At 200% in place of a page's width the sheet runs over several pages.
      const panel = app.page.locator('.side-panel:visible');
      await panel.locator('select:has(option[value="percent"])').selectOption('percent');
      await panel.locator('input[type="number"]:visible').first().fill('200');
      await app.page.waitForTimeout(400);
    },
  },
  {
    id: 'find',
    group: 'dialogs',
    title: 'Find (the small bar above the table, one of several matches)',
    doc: 'rsf',
    act: async (app) => {
      await app.command('search.find');
      await app.type('Fruit');
      await app.page.waitForTimeout(300);
    },
  },
  dialog('replace', 'Find and replace', 'search.replace'),
  {
    id: 'find-ended-early',
    group: 'dialogs',
    title: 'Find and replace, ended at a cell that takes the regular expression too long',
    doc: 'csv',
    typing: true,
    act: async (app) => {
      await app.page.evaluate(() => {
        globalThis.madeFile = `code,note\r\nab,first\r\naab,second\r\n${'a'.repeat(3000)},third\r\nab,last\r\n`;
      });
      await editDropped(app, 'codes.csv');
      await app.command('search.replace');
      const panel = app.page.locator('.find-panel');
      await panel.locator('input[type="checkbox"]').nth(1).check();
      await panel.locator('.find-input').fill('(a+)+\\1?b');
      await panel.locator('.find-error', { hasText: /./ }).waitFor();
    },
  },
  dialog('go-to-cell', 'Go to cell', 'search.goToCell'),
  dialog('go-to-line', 'Go to line of a text sheet', 'search.goToLine', 'json'),
  dialog('filter', 'Filter', 'sheet.filter', 'csv'),
  dialog('sort', 'Sort', 'sheet.sort', 'csv'),
  dialog('timezone', 'Time zone', 'sheet.timezone'),
  dialog('display-language', 'Display language of the sheet', 'sheet.displayLanguage'),
  dialog('version-history', 'Version history', 'sheet.versionHistory'),
  dialog('chart', 'Chart inserted', 'insert.chart'),
  {
    id: 'sparklines',
    group: 'dialogs',
    title: 'Panel of sparklines, bars with the highest value in its own color, and what it made',
    doc: 'rsf',
    act: async (app) => {
      await app.command('insert.sparklines');
      const field = (name) => app.page.locator(`#sparklines-${name}`);
      await field('source').fill('D2:E7');
      await field('cells').fill('G2:G7');
      await field('kind').selectOption('bars');
      await field('high-enable').check();
      await app.click('.side-panel .dialog-buttons button.primary:visible');
      if (app.size === 'phone') {
        // Held sideways, the panel leaves two columns of the sheet in sight: the new one is further on.
        await app.page.locator('.grid-container').evaluate((grid) => grid.scrollTo(600, 0));
      }
      await app.page.locator('.cell-sparkline').first().waitFor({ state: 'attached' });
    },
  },
  {
    id: 'defined-names',
    group: 'dialogs',
    title: 'Panel of the defined names: one being changed, and three in the list',
    doc: 'rsf',
    act: async (app) => {
      await app.command('insert.names');
      const field = (name) => app.page.locator(`#defined-name${name}`);
      const submit = '.side-panel .dialog-buttons button.primary:visible';
      for (const [name, meaning, comment] of [
        ['Price', '=$D$2:$D$7', 'Yen, before tax'],
        ['Tax_rate', '10%', ''],
        ['Row_total', '=C2*D2', ''],
      ]) {
        await field('').fill(name);
        await field('-meaning').fill(meaning);
        await field('-comment').fill(comment);
        await app.click(submit);
        await app.page.locator('.side-panel .choice-name', { hasText: name }).waitFor();
      }
      await app.page
        .locator('.side-panel .choice', { hasText: 'Row_total' })
        .locator('button')
        .first()
        .click();
    },
  },
  {
    id: 'chart-arranged',
    group: 'dialogs',
    title: 'Chart of bars that lie in stacks, each a share of its row, with the legend at the top',
    doc: 'rsf',
    act: async (app) => {
      await insertChart(app);
      for (const [key, value] of [
        ['type', 'horizontalBar'],
        ['stacked', 'percent'],
        ['legend', 'top'],
      ]) {
        await app.page.locator(`[data-focus-key="chart:${key}"]`).selectOption(value);
      }
    },
  },
  {
    id: 'chart-mixed',
    group: 'dialogs',
    title: 'Chart of two ranges, with a line by an axis of its own at the right',
    doc: 'rsf',
    act: async (app) => {
      await insertChart(app);
      const field = (key) => app.page.locator(`[data-focus-key="chart:${key}"]`);
      await field('range').fill('A1:A7,D1:E7');
      await field('range').press('Tab');
      await field('type:1').selectOption('line');
      await field('axis:1').selectOption('right');
      await field(app.size === 'phone' ? 'axis:1' : 'range').scrollIntoViewIfNeeded();
    },
  },
  {
    id: 'chart-lines',
    group: 'dialogs',
    title: 'Looks of the lines of a chart that leaves out hidden cells',
    doc: 'rsf',
    act: async (app) => {
      await insertChart(app);
      const field = (key) => app.page.locator(`[data-focus-key="chart:${key}"]`);
      await field('range').fill('A1:A7,D1:E7');
      await field('range').press('Tab');
      await field('shownOnly').check();
      await field('type:0').selectOption('line');
      await field('type:1').selectOption('line');
      await field('line:0:marker').selectOption('diamond');
      await field('line:0:smooth').check();
      await field('line:1:dash').selectOption('dash');
      await field('line:1:marker').selectOption('none');
      // Wider than a line can be: it stays in the field, with what is wrong.
      await field('line:1:width').fill('40');
      await field('line:1:width').press('Tab');
      await field('line:0:marker').scrollIntoViewIfNeeded();
    },
  },
  {
    id: 'chart-scatter',
    group: 'dialogs',
    title: 'A scatter chart, with limits for both of its axes',
    doc: 'rsf',
    act: async (app) => {
      await insertChart(app);
      const field = (key) => app.page.locator(`[data-focus-key="chart:${key}"]`);
      await field('type').selectOption('scatter');
      await field('range').fill('D1:D7,E1:E7,D1:D7');
      await field('range').press('Tab');
      await field('line:0:dash').selectOption('solid');
      await field('line:1:marker').selectOption('diamond');
      await field('xAxis:min').fill('2');
      await field('xAxis:min').press('Tab');
      // Below the lower limit: it stays in the field, with what is wrong.
      await field('xAxis:max').fill('1');
      await field('xAxis:max').press('Tab');
      await field('xAxis:min').scrollIntoViewIfNeeded();
    },
  },
  {
    id: 'chart-axes',
    group: 'dialogs',
    title: 'Limits and numbers of the axes of a chart, and its labels',
    doc: 'rsf',
    act: async (app) => {
      await insertChart(app);
      const field = (key) => app.page.locator(`[data-focus-key="chart:${key}"]`);
      await field('range').fill('A1:A7,D1:E7');
      await field('range').press('Tab');
      await field('axis:1').selectOption('right');
      await field('yAxis:max').fill('40');
      await field('yAxis:max').press('Tab');
      await field('dataLabels').check();
      await field('labels:series:1').uncheck();
      await field('labels:parts:category').check();
      // A limit that cannot be: it stays in the field, with what is wrong.
      await field('yAxis:min').fill('50');
      await field('yAxis:min').press('Tab');
      await field(app.size === 'phone' ? 'yAxis:step' : 'labels:format').scrollIntoViewIfNeeded();
    },
  },
  dialog('object-list', 'Object list', 'insert.objectList'),
  dialog('shape', 'Rectangle inserted', 'insert.rectangle'),
  {
    id: 'shape-link',
    group: 'dialogs',
    title: 'Bar under a shape that leads to a cell, with the popover to change that',
    doc: 'rsf',
    act: async (app) => {
      await app.command('insert.rectangle');
      const bar = app.page.locator('.sheet-object-bar');
      await app.command('insert.link');
      const popover = app.page.locator('.link-popover');
      await app.click(popover.locator('.segment').nth(1));
      await popover.locator('input[type="text"]:visible').first().fill('B5');
      await app.click(popover.locator('button.primary'));
      await app.click(bar.locator('.cell-link-goal + button'));
      await popover.waitFor();
    },
  },
  dialog('text-box', 'Text box inserted', 'insert.textBox'),
  dialog('font', 'Font (a popover under the active cell)', 'format.font'),
  dialog('text-layout', 'Text wrapping and direction (a popover under the active cell)', 'format.textLayout'),
  dialog('row-height', 'Row height (a popover under the active cell)', 'format.rowHeight'),
  dialog('text-color', 'Text colour from the menu (a popover under the active cell)', 'format.textColor'),
  dialog(
    'fill-color',
    'Fill colour from the menu (a popover under the active cell)',
    'format.backgroundColor',
  ),
  dialog('borders', 'Borders from the menu (a popover under the active cell)', 'format.borders'),
  dialog('number-format', 'Number format (a popover under the active cell)', 'format.numberFormat'),
  {
    id: 'number-format-code',
    group: 'dialogs',
    title: 'Number format with a format code, previewed above 0, below 0 and at 0',
    doc: 'rsf',
    typing: true,
    act: async (app) => {
      await app.command('format.numberFormat');
      await app.page.locator('#format-number-kind').selectOption('code');
      await app.page.locator('#format-number-code').fill('#,##0"円";[Red]-#,##0"円"');
    },
  },
  dialog('table', 'Table (a popover under the active cell)', 'insert.table'),
  dialog('conditional-format', 'Conditional formatting', 'format.conditionalFormatting'),
  {
    id: 'conditional-format-rules',
    group: 'dialogs',
    title: 'Conditional formatting after applying a rule: the list of rules on the sheet',
    doc: 'rsf',
    act: async (app) => {
      await app.command('format.conditionalFormatting');
      await app.page.locator('#cf-value1').fill('3000');
      await app.click('.side-panel .dialog-buttons button.primary:visible');
    },
  },
  dialog('sql', 'SQL query', 'data.runSqlQuery', 'csv'),
  dialog('pivot', 'Pivot table', 'data.pivotTable'),
  dialog('validation', 'Data validation', 'data.validation'),
  dialog('check-validation', 'Check the data', 'data.checkValidation'),
  dialog('comment', 'Cell comment', 'data.comment'),
  dialog('comments-panel', 'Comments panel', 'view.commentsPanel'),
  {
    id: 'panel-position',
    group: 'dialogs',
    title: "A panel's position menu (dock side and maximize)",
    sizes: ['desktop', 'laptop', 'tablet'],
    doc: 'rsf',
    act: async (app) => {
      await app.command('format.conditionalFormatting');
      await app.click('.side-panel-placement-btn:visible');
    },
  },
  dialog('getting-started', 'Getting started', 'help.gettingStarted'),
  dialog('formula-help', 'Formula help', 'help.formula'),
  dialog('json-table-help', 'JSON that opens as a table', 'help.jsonTable'),
  dialog('terms-help', 'Terms and how it works', 'help.terms'),
  dialog('shortcuts', 'Keyboard shortcuts', 'help.shortcuts'),
  dialog('release-notes', 'Release notes', 'help.releaseNotes'),
  dialog('about', 'About', 'help.about'),
  dialog('add-sheet', 'Add a sheet', 'worksheet.add'),
  dialog('rename-sheet', 'Rename the sheet', 'worksheet.rename'),
  dialog('tab-color', 'Sheet tab colour', 'worksheet.tabColor'),
  dialog('convert', 'Convert the file', 'sheet.convert', 'csv'),
  dialog('export-xlsx', 'Export an XLSX file', 'sheet.exportXlsx'),
  dialog('export-xlsx-csv', 'Export a CSV file as an XLSX file', 'sheet.exportXlsx', 'csv'),
  {
    id: 'loss-report',
    group: 'dialogs',
    title: 'What an exported XLSX file could not hold',
    doc: 'rsf',
    act: async (app) => {
      await app.select(1, 6, 1, 6);
      await app.paste('=COUNTIF(SORT(A2:A6),"りんご")');
      // Without the browser's save dialog, the file is downloaded.
      await app.page.evaluate(() => Object.assign(globalThis, { showSaveFilePicker: undefined }));
      await app.command('sheet.exportXlsx');
      await app.click('dialog[open] .dialog-buttons button.primary');
      await app.page.waitForSelector('.loss-report-table');
    },
  },
  {
    id: 'xlsx-save',
    group: 'dialogs',
    title: 'Saving an XLSX file with a change it cannot be given',
    doc: 'rsf',
    act: async (app) => {
      await openXlsxFile(app);
      await app.command('worksheet.addMarkdown');
      await app.press('Enter');
      await app.press('Control+s');
      await app.page.waitForSelector('.loss-report-table');
    },
  },
  {
    id: 'xlsx-save-moved',
    group: 'dialogs',
    title: 'Saving an XLSX file after a row was inserted inside an array formula',
    doc: 'rsf',
    act: async (app) => {
      await openArrayFile(app);
      await app.command('sheet.insertRowAbove');
      await app.press('Control+s');
      await app.page.waitForSelector('.loss-report-table');
    },
  },
  {
    id: 'reopen-as',
    group: 'dialogs',
    title: 'Reopen with another encoding',
    doc: 'csv',
    act: async (app) => {
      await app.command('file.toggleProtect');
      await app.command('file.reopenAs');
    },
  },
  dialog('close-unsaved', 'Closing a file with unsaved changes', 'file.closeTab'),
  {
    id: 'close-unconfirmed',
    group: 'dialogs',
    title: 'Closing a large CSV that was only downloaded',
    doc: 'csv',
    act: async (app) => {
      // More than the 32 MiB that stay in memory once a file is closed.
      await app.page.evaluate(() => {
        globalThis.madeFile = `id,note\r\n${`1,${'a'.repeat(1000)}\r\n`.repeat(33_600)}`;
      });
      await editDropped(app, 'large.csv');
      await app.press('Control+s');
      await app.page.locator('.tab-bar .unconfirmed-mark').waitFor();
      await app.command('file.closeTab');
      await app.page.locator('dialog[open]', { hasText: 'large.csv' }).waitFor();
    },
  },
  {
    id: 'save-failed',
    group: 'dialogs',
    title: 'Saving to a disk that has become full',
    doc: 'rsf',
    act: saveToFullDisk,
  },
  {
    id: 'export-failed',
    group: 'dialogs',
    title: 'Exporting when the browser does not open its Save dialog',
    doc: 'rsf',
    act: async (app) => {
      // What a browser answers when the click is too long ago, as after a slow export.
      await app.page.evaluate(() => {
        globalThis.showSaveFilePicker = async () => {
          throw new DOMException('Must be handling a user gesture.', 'SecurityError');
        };
      });
      await app.command('sheet.exportCsv');
      await app.click('dialog[open] .dialog-buttons button.primary');
      await app.page.locator('dialog[open] .dialog-title', { hasText: '.csv' }).waitFor();
    },
  },
  {
    id: 'delete-sheet',
    group: 'dialogs',
    title: 'Delete a sheet',
    doc: 'rsf',
    act: async (app) => {
      await addSheet(app);
      await app.command('worksheet.delete');
    },
  },
];
