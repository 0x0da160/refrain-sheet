// SPDX-License-Identifier: MIT
// Benchmark of a large CSV file in a browser: opening it, changing one cell
// and saving it, several times in a row.
//
//   npm run build
//   npm run bench:large-csv -- [--rows 1000000] [--saves 3] [--dist dist]
//   npm run bench:large-csv -- --file records.csv [--saves 10]
//
// Without `--file` it makes a file of its own (bench/data/, untracked) that is
// always the same for one number of rows: 105.2 MB for 1,000,000 rows and
// 420.7 MB for 4,000,000, with ten columns.
//
// It opens the built application from disk (file://) in Chromium, drives it
// with real key presses and clicks, and says for each step:
//
//   - Time: from the file being chosen, or Ctrl+S, to the first frame that
//     shows its cells, or that it was saved.
//   - Longest stop: the longest time the page could answer nothing (the
//     browser's own "long task" entries, tasks over 50 ms).
//   - Memory: the most the process of the page has taken until then (Linux
//     /proc; not told elsewhere).
//
// The app writes to a stand-in that only counts the bytes, so the time a disk
// takes is not in the numbers. For the file it made, the count is compared with
// what the save should have made of it; that every byte is right is for the
// tests to say (tests/core/csv/).

/* The page.evaluate() callbacks below run in the browser, not in Node. */
/* global document, performance, PerformanceObserver, requestAnimationFrame, window */

import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** How long a step may take before the run stops, in milliseconds. */
const STEP_TIMEOUT = 5 * 60_000;

function readArgs(argv) {
  const args = { rows: 1_000_000, saves: 3, dist: 'dist', file: null };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!(key in args)) throw new Error(`unknown option ${argv[i]}`);
    args[key] = key === 'rows' || key === 'saves' ? Number(argv[i + 1]) : argv[i + 1];
  }
  return args;
}

const STORES = ['東京本店', '大阪支店', '名古屋支店', '福岡支店', '札幌支店'];
const ITEMS = ['ノート A5', 'ボールペン 黒', '付箋 75mm', 'クリップ 小', '封筒 長3', 'ファイル A4'];
const pad = (n, width) => String(n).padStart(width, '0');

function recordAt(i) {
  return [
    pad(i + 1, 8),
    `2025-${pad((i % 12) + 1, 2)}-${pad((i % 28) + 1, 2)}`,
    STORES[i % 5],
    ITEMS[(i * 7) % 6],
    (i * 31) % 50,
    ((i * 7919) % 90_000) + 100,
    `0${(i % 9) + 1}-1234-${pad(i % 10_000, 4)}`,
    `"備考 ${i % 1000}, 確認済"`,
    `A${pad(i % 100_000, 5)}`,
    i % 3 ? '済' : '',
  ].join(',');
}

/** The path of the file with `rows` records under its headings, which is made when it is not there yet. */
async function csvOf(rows) {
  const path = join(root, 'bench', 'data', `large-${rows}.csv`);
  if (existsSync(path)) {
    return path;
  }
  mkdirSync(dirname(path), { recursive: true });
  const out = createWriteStream(`${path}.part`);
  out.write('伝票番号,日付,店舗,商品,数量,単価,電話,備考,コード,状態\r\n');
  let text = '';
  for (let i = 0; i < rows; i++) {
    text += `${recordAt(i)}\r\n`;
    if (text.length > 1 << 20) {
      if (!out.write(text)) await once(out, 'drain');
      text = '';
    }
  }
  out.end(text);
  await once(out, 'finish');
  // A run that was stopped while it wrote leaves no half file under the name.
  renameSync(`${path}.part`, path);
  return path;
}

/** Installed before the application's own scripts run. */
function pageInit() {
  const bench = { from: 0, stops: [], written: null };
  window.__bench = bench;
  new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) {
      bench.stops.push({ until: startTime + duration, ms: Math.round(duration) });
    }
  }).observe({ type: 'longtask', buffered: true });

  const input = document.createElement('input');
  input.type = 'file';
  input.id = 'bench-file';
  const handleOf = (chosen) => {
    let file = chosen; // after a write, only what the app asks of it then: its size and time
    const createWritable = async () => {
      let size = 0;
      return {
        write: async (part) => void (size += part.byteLength ?? part.size),
        close: async () => {
          bench.written = size;
          file = { name: chosen.name, size, lastModified: Date.now() };
        },
        abort: async () => {},
      };
    };
    return {
      kind: 'file',
      name: chosen.name,
      createWritable,
      getFile: async () => file,
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
      isSameEntry: async () => false,
    };
  };
  window.showOpenFilePicker = async () => {
    document.body.append(input);
    await new Promise((chosen) => input.addEventListener('change', chosen, { once: true }));
    bench.from = performance.now();
    input.remove();
    return [handleOf(input.files[0])];
  };
  // Before a file that takes much memory, the app asks.
  const answer = () => {
    document.querySelector('dialog[open] .dialog-buttons button.primary')?.click();
    requestAnimationFrame(answer);
  };
  requestAnimationFrame(answer);
}

const MIB = 1024 ** 2;

/** The most memory a page's process has taken so far, in MiB, or null when the system does not tell it. */
async function peakMemory(session) {
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  try {
    const peaks = processInfo
      .filter(({ type }) => type === 'renderer')
      .map(({ id }) => Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${id}/status`, 'utf8'))[1]));
    return Math.round(Math.max(...peaks) / 1024);
  } catch {
    return null;
  }
}

/** Prints what the step that has just shown its result took. */
async function tell(name, page, session) {
  const ms = await page.evaluate(() => performance.now() - window.__bench.from);
  // The browser tells of a long task only after it.
  await page.waitForTimeout(200);
  const longest = await page.evaluate(() => {
    const { from, stops } = window.__bench;
    window.__bench.stops = [];
    return Math.max(0, ...stops.filter(({ until }) => until > from).map((stop) => stop.ms));
  });
  const memory = await peakMemory(session);
  const cells = [`${(ms / 1000).toFixed(2)} s`, `${(longest / 1000).toFixed(2)} s`, `${memory ?? '?'} MiB`];
  console.warn(`| ${name} | ${cells.join(' | ')} |`);
}

const FIRST_VALUE = '.vgrid-rows .vcell[data-row="1"][data-col="0"]';

/** Changes the first value below the headings to `value` and saves. */
async function changeAndSave(page, value) {
  await page.click(FIRST_VALUE);
  await page.keyboard.press('F2');
  await page.keyboard.press('Control+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    Object.assign(window.__bench, { stops: [], written: null });
    const start = () => (window.__bench.from = performance.now());
    window.addEventListener('keydown', start, { once: true, capture: true });
  });
  await page.keyboard.press('Control+s');
  // The tab goes on with the written file, which has all of its changes.
  await page.waitForFunction(
    () =>
      window.__bench.written !== null &&
      !document.querySelector('[data-tab-id].tab .dirty-mark')?.textContent.trim(),
    undefined,
    { polling: 'raf' },
  );
  return page.evaluate(() => window.__bench.written);
}

const args = readArgs(process.argv.slice(2));
const app = join(resolve(root, args.dist), 'index.html');
if (!existsSync(app)) {
  console.error(`large-csv: ${app} does not exist (build the app first)`);
  process.exit(1);
}
const file = args.file ? resolve(args.file) : await csvOf(args.rows);
const browser = await chromium.launch();
try {
  const session = await browser.newBrowserCDPSession();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(STEP_TIMEOUT);
  page.on('crash', () => {
    console.error('large-csv: the browser ended the page');
    process.exit(1);
  });
  await page.addInitScript(pageInit);
  await page.goto(pathToFileURL(app).href);
  await page.waitForSelector('.menu-bar');
  await page.keyboard.press('Control+o');
  await page.setInputFiles('#bench-file', file);
  await page.waitForFunction((value) => document.querySelector(value)?.textContent, FIRST_VALUE, {
    polling: 'raf',
  });
  console.warn(`${file}: ${(statSync(file).size / MIB).toFixed(1)} MiB\n`);
  console.warn('| Step | Time | Longest stop | Most memory so far |\n| --- | ---: | ---: | ---: |');
  await tell('Open', page, session);

  // A file opens protected.
  await page.click('.status-protect-on');
  await page.waitForSelector('.status-protect-edit');
  let size = statSync(file).size;
  let value = await page.textContent(FIRST_VALUE);
  for (let i = 1; i <= args.saves; i++) {
    const next = `X${i}`;
    size += next.length - Buffer.byteLength(value);
    value = next;
    const written = await changeAndSave(page, next);
    await tell(`Save ${i}`, page, session);
    if (!args.file && written !== size) {
      throw new Error(`the save wrote ${written} bytes, not ${size}`);
    }
  }
} finally {
  await browser.close();
}
